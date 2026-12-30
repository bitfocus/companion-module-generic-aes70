import type { CompanionBonjourService, CompanionStaticConfigFields } from '@companion-module/base'
import type { OcaModuleTypes } from './types.js'

export const DEFAULT_PORT = 65000

export type ModuleConfig = {
	bonjourHost?: CompanionBonjourService | null
	host: string
	port: number
	protocol: 'tcp' | 'udp' | 'ws'
	batchCommands?: boolean
}

export const ConfigFields: CompanionStaticConfigFields<OcaModuleTypes> = [
	{
		type: 'bonjour-device',
		id: 'bonjourHost',
		label: 'Device',
		valueFormat: 'service',
		// A device can announce both TCP and UDP on the same port, which the default label can't tell apart
		labelExpression:
			'`${$(service:name)} (${$(service:protocol) === "udp" ? "UDP" : "TCP"} ${$(service:host)}:${$(service:port)})`',
	},
	{
		type: 'textinput',
		id: 'host',
		label: 'Host',
		minLength: 1,
		isVisibleExpression: `!$(options:bonjourHost)`,
	},
	{
		type: 'number',
		id: 'port',
		label: 'Port',
		min: 1,
		max: 65535,
		default: DEFAULT_PORT,
		isVisibleExpression: `!$(options:bonjourHost)`,
	},
	{
		type: 'dropdown',
		id: 'protocol',
		label: 'Protocol',
		choices: [
			{ id: 'tcp', label: 'TCP' },
			{ id: 'udp', label: 'UDP' },
			{ id: 'ws', label: 'WebSocket' },
		],
		default: 'tcp',
		isVisibleExpression: `!$(options:bonjourHost)`,
	},
	{
		type: 'checkbox',
		id: 'batchCommands',
		label: 'Batch commands',
		tooltip:
			'Combine multiple commands into a single OCP.1 message (spec-legal and faster, especially while enumerating the device). Some devices only accept one command per message and will desync and drop the connection — if the device logs invalid message length errors, or the connection drops shortly after connecting, turn this off.',
		default: true,
	},
]
