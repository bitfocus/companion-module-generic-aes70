import { describe, it, expect } from 'vitest'
import type {
	CompanionBonjourService,
	CompanionStaticUpgradeProps,
	CompanionUpgradeContext,
} from '@companion-module/base'
import { UpgradeScripts } from '../upgrades.js'
import type { ModuleConfig } from '../config.js'

function runUpgrades(config: ModuleConfig | null): ModuleConfig | null {
	let current = config
	for (const script of UpgradeScripts) {
		const context = { currentConfig: current } as CompanionUpgradeContext<ModuleConfig>
		const props: CompanionStaticUpgradeProps<ModuleConfig, undefined> = {
			config: current,
			secrets: null,
			actions: [],
			feedbacks: [],
		}
		const result = script(context, props)
		if (result.updatedConfig) current = result.updatedConfig
	}
	return current
}

const baseConfig: ModuleConfig = { host: '192.168.1.10', port: 65000, protocol: 'tcp' }

describe('upgrade scripts', () => {
	// true preserves the behaviour existing connections already had: it maps to
	// the library's own per-transport batch defaults, so adding the option
	// changes nothing until someone deliberately turns it off.
	it('backfills batchCommands to true when an existing config has no value for it', () => {
		const upgraded = runUpgrades({ ...baseConfig })

		expect(upgraded?.batchCommands).toBe(true)
	})

	it('preserves an explicit batchCommands: true rather than overwriting it', () => {
		const upgraded = runUpgrades({ ...baseConfig, batchCommands: true })

		expect(upgraded?.batchCommands).toBe(true)
	})

	it('leaves an explicit batchCommands: false alone', () => {
		const upgraded = runUpgrades({ ...baseConfig, batchCommands: false })

		expect(upgraded?.batchCommands).toBe(false)
	})

	it('leaves every other config field untouched', () => {
		const upgraded = runUpgrades({ ...baseConfig })

		expect(upgraded).toEqual({ ...baseConfig, batchCommands: true })
	})

	describe('bonjourHost', () => {
		/** A config as saved before the field returned a service, when it held a `host:port` string. */
		function savedWith(bonjourHost: string): ModuleConfig {
			return { ...baseConfig, bonjourHost } as unknown as ModuleConfig
		}

		// The query only covered TCP when these were saved
		it('converts a saved host:port string to a TCP service', () => {
			const upgraded = runUpgrades(savedWith('192.168.1.20:65001'))

			expect(upgraded).toEqual({
				...baseConfig,
				batchCommands: true,
				bonjourHost: {
					name: '192.168.1.20:65001',
					fqdn: null,
					hostname: null,
					type: 'oca',
					protocol: 'tcp',
					host: '192.168.1.20',
					port: 65001,
					txt: {},
				},
			})
		})

		it.each(['', '192.168.1.20', '192.168.1.20:abc'])(
			'converts the unusable value "%s" to null, for Manual',
			(saved) => {
				expect(runUpgrades(savedWith(saved))).toEqual({ ...baseConfig, batchCommands: true, bonjourHost: null })
			},
		)

		it('leaves a value which is already a service alone', () => {
			const bonjourHost: CompanionBonjourService = {
				name: 'Amp',
				fqdn: 'Amp._oca._udp.local',
				hostname: 'amp.local',
				type: 'oca',
				protocol: 'udp',
				host: '192.168.1.20',
				port: 65001,
				txt: { txtvers: '1' },
			}

			expect(runUpgrades({ ...baseConfig, bonjourHost })?.bonjourHost).toEqual(bonjourHost)
		})
	})

	it('does not throw on a null config', () => {
		expect(() => runUpgrades(null)).not.toThrow()
		expect(runUpgrades(null)).toBeNull()
	})
})
