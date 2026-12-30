import { describe, it, expect, vi, beforeAll, afterEach, afterAll, type Mock, type MockInstance } from 'vitest'
import * as net from 'node:net'
import type * as CompanionBase from '@companion-module/base'
import { InstanceStatus } from '@companion-module/base'
import type { TCPConnection } from 'aes70'
import { decodeMessage } from 'aes70/src/OCP1/decode_message.js'
import ModuleInstance from '../main.js'
import { FakeOcaDeviceRouter, OcaStatus, registerGetProduct, registerMinimalRoleMap } from './fakeOcaDevice.js'

/**
 * Drives ModuleInstance over TCP, the default transport, against a local fake device: main.spec.ts covers
 * the connection lifecycle over WebSocket. InstanceBase is swapped for a stub, as there.
 */

vi.mock('@companion-module/base', async (importOriginal) => {
	const actual = await importOriginal<typeof CompanionBase>()
	class FakeInstanceBase {
		readonly id = 'test'
		readonly label = 'test'
		log = vi.fn()
		updateStatus = vi.fn()
		setActionDefinitions = vi.fn()
		setFeedbackDefinitions = vi.fn()
		setPresetDefinitions = vi.fn()
		setCompositeElementDefinitions = vi.fn()
		setVariableDefinitions = vi.fn()
		setVariableValues = vi.fn()
		subscribeActions = vi.fn()
		checkAllFeedbacks = vi.fn()
		checkFeedbacksById = vi.fn()
	}
	return { ...actual, InstanceBase: FakeInstanceBase }
})

/** Node's native socket, where TCP_NODELAY is set. The connect option never goes through Socket.setNoDelay. */
interface TcpHandle {
	setNoDelay(enable: boolean): number
}

function handleOf(socket: net.Socket): TcpHandle {
	return (socket as unknown as { _handle: TcpHandle })._handle
}

class FakeTcpDevice {
	readonly #sockets = new Set<net.Socket>()
	readonly #router = new FakeOcaDeviceRouter({ unhandledStatus: OcaStatus.NotImplemented })
	readonly #server = net.createServer((socket) => this.#accept(socket))

	constructor() {
		registerGetProduct(this.#router, {
			Name: 'Fake Device',
			ModelID: 'FAKE-1',
			RevisionLevel: '1.0',
			BrandName: 'Test Brand',
			UUID: 'urn:uuid:fake-tcp-device',
			Description: 'Fake TCP device for local tests',
		})
		registerMinimalRoleMap(this.#router, [])
	}

	async listen(): Promise<number> {
		await new Promise<void>((resolve) => this.#server.listen(0, '127.0.0.1', resolve))
		return (this.#server.address() as net.AddressInfo).port
	}

	async close(): Promise<void> {
		for (const socket of this.#sockets) socket.destroy()
		await new Promise<void>((resolve) => this.#server.close(() => resolve()))
	}

	#accept(socket: net.Socket): void {
		this.#sockets.add(socket)
		socket.on('close', () => this.#sockets.delete(socket))
		socket.on('error', () => undefined)
		// TCP is a stream, so a read can hold several messages, or part of one
		let pending = new Uint8Array(0)
		socket.on('data', (data) => {
			pending = Uint8Array.from([...pending, ...(data as Buffer)])
			while (pending.byteLength > 0) {
				const end = decodeMessage(new DataView(pending.buffer), 0, [])
				if (end === -1) return
				for (const reply of this.#router.handle(pending.buffer.slice(0, end))) socket.write(Buffer.from(reply))
				pending = pending.slice(end)
			}
		})
	}
}

describe('TCP connection (fake local device)', () => {
	/** Calls through to the real thing. */
	let setNoDelay: MockInstance<TcpHandle['setNoDelay']> | undefined
	let device: FakeTcpDevice | undefined
	let instance: ModuleInstance | undefined

	// The handle's class isn't exported, so it is reached through a connected socket
	beforeAll(async () => {
		const probeDevice = new FakeTcpDevice()
		const probe = net.connect(await probeDevice.listen(), '127.0.0.1')
		await new Promise<void>((resolve) => probe.once('connect', resolve))
		const prototype = Object.getPrototypeOf(handleOf(probe)) as TcpHandle
		probe.destroy()
		await probeDevice.close()

		setNoDelay = vi.spyOn(prototype, 'setNoDelay')
	})

	afterEach(async () => {
		await instance?.destroy()
		await device?.close()
		instance = undefined
		device = undefined
		setNoDelay?.mockClear()
	})

	afterAll(() => setNoDelay?.mockRestore())

	// Without it the system can hold a small command back until the device acknowledges the one before
	it.each([
		{ batching: 'on', batchCommands: true },
		{ batching: 'off', batchCommands: false },
	])(
		'connects and loads the role map with no delay on the socket, with batching $batching',
		async ({ batchCommands }) => {
			device = new FakeTcpDevice()
			const port = await device.listen()
			instance = new ModuleInstance({})
			await instance.init({ host: '127.0.0.1', port, protocol: 'tcp', batchCommands })

			const { updateStatus } = instance as unknown as { updateStatus: Mock<ModuleInstance['updateStatus']> }
			await vi.waitFor(() => expect(updateStatus).toHaveBeenLastCalledWith(InstanceStatus.Ok), {
				timeout: 5000,
				interval: 20,
			})

			const { connection } = instance as unknown as { connection: TCPConnection & { socket: net.Socket } }
			const call = setNoDelay?.mock.contexts.indexOf(handleOf(connection.socket)) ?? -1
			expect(setNoDelay?.mock.calls[call]).toEqual([true])
			// The system's error code, 0 for none
			expect(setNoDelay?.mock.results[call]).toEqual({ type: 'return', value: 0 })
		},
		10000,
	)
})
