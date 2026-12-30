import { describe, it, expect, beforeEach } from 'vitest'
import {
	booleanActuator,
	identification,
	makeHarness,
	mute,
	polarity,
	resolveExpression,
	type PresetEntry,
	type PresetHarness,
	type RoleMap,
} from './helpers.js'
import { makeNamFilterParametric } from '../fakeControlObjects.js'

/** The variable saying what a press does, with the words the property uses for on and off. */
const pressAction = (on: string, off: string): unknown => ({
	variableType: 'simple',
	variableName: 'press_action',
	startupValue: 'toggle',
	input: {
		type: 'dropdown',
		label: 'When pressed',
		choices: [
			{ id: 'toggle', label: 'Toggle' },
			{ id: 'on', label: on },
			{ id: 'off', label: off },
		],
	},
})

describe('toggle presets', () => {
	let ctx: PresetHarness

	beforeEach(() => {
		ctx = makeHarness()
	})

	const define = async (roleMap: RoleMap): ReturnType<PresetHarness['define']> => ctx.define(roleMap)

	it('labels a mute button with its object, toggles it with an expression, and turns it red when muted', async () => {
		const { presets } = await define([['AMP/CH0/MUTE', mute(1)]])

		expect(presets['toggle_OcaMute_AMP/CH0/MUTE']).toEqual({
			type: 'layered',
			name: 'Mute - AMP/CH0/MUTE',
			elements: [
				{ type: 'box', id: 'background', name: 'Background', color: 0x000000 },
				{ type: 'text', id: 'label', name: 'Label', text: 'AMP/CH0/MUTE', fontsize: 22, color: 0xffffff },
			],
			steps: [
				{
					down: [
						{
							actionId: 'set_property_OcaMute',
							options: {
								objectId: 'AMP/CH0/MUTE',
								property: 'State',
								// Muted (1) becomes Unmuted (2); anything else, including not yet known, becomes Muted
								value_State: {
									isExpression: true,
									value:
										"$(local:press_action) == 'on' ? 1 : $(local:press_action) == 'off' ? 2 : $(local:mute) == 1 ? 2 : 1",
								},
							},
						},
					],
					up: [],
				},
			],
			feedbacks: [
				{
					feedbackId: 'internal:checkExpression',
					options: { expression: '$(local:mute) == 1' },
					styleOverrides: [
						{ elementId: 'background', elementProperty: 'color', override: { isExpression: false, value: 0xff0000 } },
					],
				},
			],
			localVariables: [
				pressAction('Mute', 'Unmute'),
				{
					variableType: 'feedback',
					variableName: 'mute',
					feedbackId: 'get_property_OcaMute',
					options: { objectId: 'AMP/CH0/MUTE', property: 'State', sync: true, enum_State: false },
				},
			],
		})
	})

	it('toggles polarity back to normal unless it is known to be normal, and turns amber when inverted', async () => {
		const { presets } = await define([['AMP/CH0/POLARITY', polarity(1)]])
		const preset = presets['toggle_OcaPolarity_AMP/CH0/POLARITY']
		if (preset?.type !== 'layered') throw new Error('No layered polarity preset')

		// NonInverted (1) becomes Inverted (2); anything else, including not yet known, becomes NonInverted
		expect(preset.steps[0]?.down).toEqual([
			{
				actionId: 'set_property_OcaPolarity',
				options: {
					objectId: 'AMP/CH0/POLARITY',
					property: 'State',
					value_State: {
						isExpression: true,
						value:
							"$(local:press_action) == 'on' ? 2 : $(local:press_action) == 'off' ? 1 : $(local:polarity) == 1 ? 2 : 1",
					},
				},
			},
		])
		expect(preset.feedbacks).toEqual([
			{
				feedbackId: 'internal:checkExpression',
				options: { expression: '$(local:polarity) == 2' },
				styleOverrides: [
					{ elementId: 'background', elementProperty: 'color', override: { isExpression: false, value: 0xffbf00 } },
					{ elementId: 'label', elementProperty: 'color', override: { isExpression: false, value: 0x000000 } },
				],
			},
		])
		expect(preset.localVariables).toEqual([
			pressAction('Invert', 'Set to normal'),
			{
				variableType: 'feedback',
				variableName: 'polarity',
				feedbackId: 'get_property_OcaPolarity',
				options: { objectId: 'AMP/CH0/POLARITY', property: 'State', sync: true, enum_State: false },
			},
		])
	})

	it('toggles a boolean actuator off unless it is known to be off, and turns green when on', async () => {
		const { presets } = await define([['MIC/PH', booleanActuator(1)]])
		const preset = presets['toggle_OcaBooleanActuator_MIC/PH']
		if (preset?.type !== 'layered') throw new Error('No layered boolean actuator preset')

		expect(preset.elements).toEqual([
			{ type: 'box', id: 'background', name: 'Background', color: 0x000000 },
			{ type: 'text', id: 'label', name: 'Label', text: 'MIC/PH', fontsize: 22, color: 0xffffff },
		])
		// False becomes true; anything else, including not yet known, becomes false
		expect(preset.steps[0]?.down).toEqual([
			{
				actionId: 'set_property_OcaBooleanActuator',
				options: {
					objectId: 'MIC/PH',
					property: 'Setting',
					value_Setting: {
						isExpression: true,
						value:
							"$(local:press_action) == 'on' ? true : $(local:press_action) == 'off' ? false : $(local:setting) == false ? true : false",
					},
				},
			},
		])
		expect(preset.feedbacks).toEqual([
			{
				feedbackId: 'internal:checkExpression',
				options: { expression: '$(local:setting) == true' },
				styleOverrides: [
					{ elementId: 'background', elementProperty: 'color', override: { isExpression: false, value: 0x009900 } },
				],
			},
		])
		// A boolean property's feedback has no Enum option
		expect(preset.localVariables).toEqual([
			pressAction('Turn on', 'Turn off'),
			{
				variableType: 'feedback',
				variableName: 'setting',
				feedbackId: 'get_property_OcaBooleanActuator',
				options: { objectId: 'MIC/PH', property: 'Setting', sync: true },
			},
		])
	})

	it('toggles identification off unless it is known to be off, and turns blue while identifying', async () => {
		const { presets } = await define([['IDENTIFY', identification(1)]])
		const preset = presets['toggle_OcaIdentificationActuator_IDENTIFY']
		if (preset?.type !== 'layered') throw new Error('No layered identification actuator preset')

		expect(preset.steps[0]?.down).toEqual([
			{
				actionId: 'set_property_OcaIdentificationActuator',
				options: {
					objectId: 'IDENTIFY',
					property: 'Active',
					value_Active: {
						isExpression: true,
						value:
							"$(local:press_action) == 'on' ? true : $(local:press_action) == 'off' ? false : $(local:identify) == false ? true : false",
					},
				},
			},
		])
		expect(preset.feedbacks).toEqual([
			{
				feedbackId: 'internal:checkExpression',
				options: { expression: '$(local:identify) == true' },
				styleOverrides: [
					{ elementId: 'background', elementProperty: 'color', override: { isExpression: false, value: 0x0000ff } },
				],
			},
		])
		expect(preset.localVariables).toEqual([
			pressAction('Turn on', 'Turn off'),
			{
				variableType: 'feedback',
				variableName: 'identify',
				feedbackId: 'get_property_OcaIdentificationActuator',
				options: { objectId: 'IDENTIFY', property: 'Active', sync: true },
			},
		])
	})

	// On is the value that lights the button: muted, inverted, on, identifying or in circuit
	it.each([
		{ id: 'toggle_OcaMute_MUTE', variable: 'mute', on: 1, off: 2, safe: 1 },
		{ id: 'toggle_OcaPolarity_POLARITY', variable: 'polarity', on: 2, off: 1, safe: 1 },
		{ id: 'toggle_OcaBooleanActuator_PH', variable: 'setting', on: true, off: false, safe: false },
		{ id: 'toggle_OcaIdentificationActuator_IDENTIFY', variable: 'identify', on: true, off: false, safe: false },
		{ id: 'eq_OcaFilterParametric_BQ0_Enabled', variable: 'value', on: true, off: false, safe: false },
	])('sets what press_action says on $id, or toggles', async ({ id, variable, on, off, safe }) => {
		const { presets } = await define([
			['MUTE', mute(1)],
			['POLARITY', polarity(2)],
			['PH', booleanActuator(3)],
			['IDENTIFY', identification(4)],
			['BQ0', makeNamFilterParametric(5)],
		])
		const preset = presets[id]
		if (preset?.type !== 'layered') throw new Error(`No layered ${id} preset`)
		const { options } = preset.steps[0]?.down[0] as PresetEntry
		const set = options[`value_${String(options.property)}`] as { value: string }
		const press = (action: unknown, current: unknown): unknown =>
			resolveExpression(set.value, { 'local:press_action': action, [`local:${variable}`]: current })
		const lit = (current: unknown): unknown => {
			const { expression } = (preset.feedbacks[0] as PresetEntry).options as { expression: string }
			return resolveExpression(expression, { [`local:${variable}`]: current })
		}

		for (const current of [on, off, undefined]) {
			expect(press('on', current)).toBe(on)
			expect(press('off', current)).toBe(off)
		}
		// Anything else toggles, as a button does before its variable is touched, and picks the safer value
		// while the current one isn't known
		for (const action of ['toggle', undefined, 'other']) {
			expect(press(action, on)).toBe(off)
			expect(press(action, off)).toBe(on)
			expect(press(action, undefined)).toBe(safe)
		}
		expect([lit(on), lit(off)]).toEqual([true, false])
	})
})
