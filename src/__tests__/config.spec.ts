import { describe, it, expect } from 'vitest'
import ModuleInstance, * as entrypoint from '../main.js'
import { ConfigFields, DEFAULT_PORT } from '../config.js'

describe('config fields', () => {
	// Companion reads the export by name, and ignores getConfigFields when both are there
	it('are exported from the entrypoint, in place of getConfigFields', () => {
		expect(entrypoint).toHaveProperty('ConfigFields', ConfigFields)
		expect(ModuleInstance.prototype).not.toHaveProperty('getConfigFields')
	})

	it('offer every config value once, with the defaults a new connection starts from', () => {
		expect(ConfigFields.map((field) => [field.id, 'default' in field ? field.default : undefined])).toEqual([
			['bonjourHost', undefined],
			['host', undefined],
			['port', DEFAULT_PORT],
			['protocol', 'tcp'],
			['batchCommands', true],
		])
	})
})
