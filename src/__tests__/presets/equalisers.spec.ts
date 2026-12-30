import { describe, it, expect, beforeEach } from 'vitest'
import { OcaFilterParametric, type OcaRoot } from 'aes70/src/controller/ControlClasses.js'
import { UpdatePresets } from '../../presets.js'
import { makeNamFilterParametric } from '../fakeControlObjects.js'
import { labelOf, makeHarness, makeObject, type PresetEntry, type PresetHarness, type RoleMap } from './helpers.js'

/**
 * A band that returns nothing for Enabled or Shape, as a Sonance DSP's
 * Slot2/DSP/Zones/1/Equalizer/Band2 did on 2026-09-21 while its siblings implemented both.
 */
const partialFilter = (ono: number): OcaRoot =>
	makeObject(OcaFilterParametric, ono, [
		['Frequency', 1000],
		['WidthParameter', 1],
		['InBandGain', 0],
	])

describe('equaliser presets', () => {
	let ctx: PresetHarness

	beforeEach(() => {
		ctx = makeHarness()
	})

	const define = async (roleMap: RoleMap): ReturnType<PresetHarness['define']> => ctx.define(roleMap)

	it('gives a filter object its own group, named after it, with a button per settable property', async () => {
		const { structure, presets } = await define([
			['MIC/BQ0', makeNamFilterParametric(1)],
			['MIC/BQ1', makeNamFilterParametric(2)],
		])

		// A group per object rather than per class, since one filter object is one band
		expect(structure.find((section) => section.id === 'equalisers')?.definitions).toEqual([
			{
				id: 'eq_OcaFilterParametric_MIC/BQ0',
				type: 'simple',
				name: 'MIC/BQ0',
				// ShapeParameter is absent: the NAM's filters don't report it, so no button is built for it
				presets: [
					'eq_OcaFilterParametric_MIC/BQ0_Enabled',
					'eq_OcaFilterParametric_MIC/BQ0_Frequency',
					'eq_OcaFilterParametric_MIC/BQ0_Shape',
					'eq_OcaFilterParametric_MIC/BQ0_WidthParameter',
					'eq_OcaFilterParametric_MIC/BQ0_InBandGain',
				],
			},
			expect.objectContaining({ id: 'eq_OcaFilterParametric_MIC/BQ1', name: 'MIC/BQ1' }),
		])
		// Each button names only its property: the whole group belongs to one object
		const enabled = presets['eq_OcaFilterParametric_MIC/BQ0_Enabled']
		if (enabled?.type !== 'layered') throw new Error('No layered Enabled preset')
		expect(labelOf(enabled)).toMatchObject({ text: { isExpression: true, value: '`Enabled`' } })
		// Green while the filter is in circuit, and a press turns it off first when the state isn't known
		expect(enabled.feedbacks).toEqual([
			{
				feedbackId: 'internal:checkExpression',
				options: { expression: '$(local:value) == true' },
				styleOverrides: [
					{ elementId: 'background', elementProperty: 'color', override: { isExpression: false, value: 0x009900 } },
				],
			},
		])
		expect((enabled.steps[0]?.down?.[0] as PresetEntry | undefined)?.options.value_Enabled).toEqual({
			isExpression: true,
			value:
				"$(local:press_action) == 'on' ? true : $(local:press_action) == 'off' ? false : $(local:value) == false ? true : false",
		})
	})

	// A property name and its value need more room than the toggles and rotaries, which keep 22
	it('sets a smaller text size on every property button', async () => {
		const { presets } = await define([['MIC/BQ0', makeNamFilterParametric(1)]])

		for (const [id, preset] of Object.entries(presets)) {
			if (preset?.type !== 'layered') throw new Error(`No layered preset for ${id}`)
			expect(labelOf(preset), id).toMatchObject({ fontsize: 18 })
		}
	})

	it('steps a filter shape through its enum, showing the name and how far along it is', async () => {
		const { presets } = await define([['MIC/BQ0', makeNamFilterParametric(1)]])
		const preset = presets['eq_OcaFilterParametric_MIC/BQ0_Shape']
		if (preset?.type !== 'layered') throw new Error('No layered Shape preset')

		// The name, from the second variable, rather than the raw number the steps work on
		expect(labelOf(preset)).toMatchObject({
			text: { isExpression: true, value: '`Shape\\n${$(local:label)}`' },
		})
		// OcaParametricEQShape runs 0 to 12, and the getter returns no limits, so the top comes from the enum.
		// It is a local variable to lower on the button, since the NAM's filters stop at HighPass (5)
		expect(preset.localVariables).toEqual([
			expect.objectContaining({ variableType: 'simple', variableName: 'max_value', startupValue: 12 }),
			{
				variableType: 'feedback',
				variableName: 'value',
				feedbackId: 'get_property_OcaFilterParametric',
				options: { objectId: 'MIC/BQ0', property: 'Shape', sync: true, enum_Shape: false },
			},
			{
				variableType: 'feedback',
				variableName: 'label',
				feedbackId: 'get_property_OcaFilterParametric',
				options: { objectId: 'MIC/BQ0', property: 'Shape', sync: true, enum_Shape: true },
			},
		])
		// Both the step and the arc stop at that variable
		const turns = [preset.steps[0]?.rotate_left?.[0], preset.steps[0]?.rotate_right?.[0]] as PresetEntry[]
		expect(turns.map((action) => action.options.value_Shape)).toEqual([
			{ isExpression: true, value: 'max(0, $(local:value) - 1)' },
			{ isExpression: true, value: 'min($(local:max_value), $(local:value) + 1)' },
		])
		// A plain grey arc, only there to show where in the list the value sits
		const dial = preset.elements.find((element) => element.id === 'dial')
		if (dial?.type !== 'composite') throw new Error('No dial on the Shape preset')
		expect(dial.elementId).toBe('dial')
		expect(dial.options).toMatchObject({
			level: { isExpression: true, value: '$(local:value)' },
			min: { isExpression: true, value: '0' },
			max: { isExpression: true, value: '$(local:max_value)' },
			color: 0xb6b6b6,
		})
	})

	it('draws a filter’s cut-and-boost from zero and its width out from the middle', async () => {
		const { presets } = await define([['MIC/BQ0', makeNamFilterParametric(1)]])

		const dialOf = (property: string): { elementId: string; options: Record<string, unknown> } => {
			const preset = presets[`eq_OcaFilterParametric_MIC/BQ0_${property}`]
			if (preset?.type !== 'layered') throw new Error(`No layered ${property} preset`)
			const dial = preset.elements.find((element) => element.id === 'dial')
			if (dial?.type !== 'composite') throw new Error(`No dial on ${property}`)
			return dial
		}
		// Gain cuts and boosts either side of zero; width only ever opens out from the middle
		expect(dialOf('InBandGain').elementId).toBe('centred_dial')
		// Green, the same as the Gain rotaries, rather than the plain grey the other filter arcs get,
		// and grey below unity so a cut reads differently from a boost
		expect(dialOf('InBandGain').options.color).toBe(0x009900)
		expect(dialOf('InBandGain').options.colorBelow).toBe(0x990000)
		expect(dialOf('InBandGain').options.colorZero).toBe(0xcccc00)
		// Amber, distinct from the pan dial's yellow
		expect(dialOf('WidthParameter').options.color).toBe(0xcc9900)
		expect(dialOf('WidthParameter').elementId).toBe('width_dial')
		// Frequency is a plain level, filling from the bottom of the device's range
		expect(dialOf('Frequency').elementId).toBe('dial')
		// All three take the value and its limits from the one unsynced read
		expect(dialOf('InBandGain').options).toMatchObject({
			level: { isExpression: true, value: '$(local:value).values[0]' },
			min: { isExpression: true, value: '$(local:value).values[1]' },
			max: { isExpression: true, value: '$(local:value).values[2]' },
		})
	})

	it('labels a filter’s numbers with their unit and steps them within the device’s limits', async () => {
		const { presets } = await define([['MIC/BQ0', makeNamFilterParametric(1)]])
		const preset = presets['eq_OcaFilterParametric_MIC/BQ0_Frequency']
		if (preset?.type !== 'layered') throw new Error('No layered Frequency preset')

		// A tenth of a hertz below a hundred, whole hertz up to a thousand, kilohertz to two places above it,
		// so the label stays legible across the range and a fine detent still changes it
		expect(labelOf(preset)).toMatchObject({
			text: {
				isExpression: true,
				value:
					"`Frequency\\n${isNumber($(local:value).values[0]) ? ($(local:value).values[0] >= 1000 ? `${round($(local:value).values[0] / 1000 * 100) / 100} kHz` : ($(local:value).values[0] < 100 ? `${round($(local:value).values[0] * 10) / 10} Hz` : `${round($(local:value).values[0])} Hz`)) : ''}`",
			},
		})
		// A third of an octave per detent, a twenty-fourth while the dial is held, both tunable per button
		expect(preset.localVariables?.slice(0, 2)).toMatchObject([
			{ variableType: 'simple', variableName: 'step_divisions', startupValue: 3 },
			{ variableType: 'simple', variableName: 'step_divisions_fine', startupValue: 24 },
		])
		// Multiplied, not added, so a detent is the same interval at 30 Hz as at 16 kHz
		const turns = [preset.steps[0]?.rotate_left?.[0], preset.steps[0]?.rotate_right?.[0]] as PresetEntry[]
		expect(turns.map((action) => action.options.value_Frequency)).toEqual([
			{
				isExpression: true,
				value:
					'max($(local:value).values[1], ($(this:active) ? $(local:step_divisions_fine) : $(local:step_divisions)) > 0 ? ($(local:value).values[0] >= 0.001 ? $(local:value).values[0] / pow(2, 1 / ($(this:active) ? $(local:step_divisions_fine) : $(local:step_divisions))) : ($(local:value).values[0] <= -0.001 ? $(local:value).values[0] * pow(2, 1 / ($(this:active) ? $(local:step_divisions_fine) : $(local:step_divisions))) : -0.001)) : $(local:value).values[0])',
			},
			{
				isExpression: true,
				value:
					'min($(local:value).values[2], ($(this:active) ? $(local:step_divisions_fine) : $(local:step_divisions)) > 0 ? ($(local:value).values[0] >= 0.001 ? $(local:value).values[0] * pow(2, 1 / ($(this:active) ? $(local:step_divisions_fine) : $(local:step_divisions))) : ($(local:value).values[0] <= -0.001 ? $(local:value).values[0] / pow(2, 1 / ($(this:active) ? $(local:step_divisions_fine) : $(local:step_divisions))) : 0.001)) : $(local:value).values[0])',
			},
		])
	})

	// The buttons are small, and the group already says they belong to a filter
	it('heads the width and in-band gain buttons with their short names', async () => {
		const { presets } = await define([['MIC/BQ0', makeNamFilterParametric(1)]])
		const heading = (property: string): string => {
			const preset = presets[`eq_OcaFilterParametric_MIC/BQ0_${property}`]
			if (preset?.type !== 'layered') throw new Error(`No layered ${property} preset`)
			return (labelOf(preset) as { text: { value: string } }).text.value.split('\\n')[0] ?? ''
		}

		expect(heading('WidthParameter')).toBe('`Width')
		expect(heading('InBandGain')).toBe('`Gain')
		// Without a label of its own, a button is headed with the property as the dropdowns name it
		expect(heading('Frequency')).toBe('`Frequency')
		// The preset's name still spells the property out, as the Set Property action does
		expect(presets['eq_OcaFilterParametric_MIC/BQ0_WidthParameter']).toMatchObject({
			name: 'MIC/BQ0 - Width Parameter',
		})
	})

	// Width is Q on some devices and octaves on others, with limits to match, so a fixed step suits none of
	// them. The NAM on 2026-09-25 reported every parametric band's width as 1, within 0.1 to 16: a detent
	// there is 15.9 / 25, about 0.64, and 0.064 while held
	it('steps a filter width by a 25th of the range the device reports, a 250th while held', async () => {
		const { presets } = await define([['MIC/BQ0', makeNamFilterParametric(1)]])
		const preset = presets['eq_OcaFilterParametric_MIC/BQ0_WidthParameter']
		if (preset?.type !== 'layered') throw new Error('No layered WidthParameter preset')

		// Two places, then one from 10 up, where the second is finer than anyone reads a width
		expect(labelOf(preset)).toMatchObject({
			text: {
				isExpression: true,
				value:
					"`Width\\n${isNumber($(local:value).values[0]) ? ($(local:value).values[0] >= 10 ? round($(local:value).values[0] * 10) / 10 : round($(local:value).values[0] * 100) / 100) : ''}`",
			},
		})
		// The divisions, tunable per button
		expect(preset.localVariables?.[0]).toMatchObject({
			variableType: 'simple',
			variableName: 'range_divisions',
			startupValue: 25,
		})
		// Worked out from the limits read with the value on every turn, then clamped to them
		const turns = [preset.steps[0]?.rotate_left?.[0], preset.steps[0]?.rotate_right?.[0]] as PresetEntry[]
		expect(turns.map((action) => action.options.value_WidthParameter)).toEqual([
			{
				isExpression: true,
				value:
					'max($(local:value).values[1], $(local:range_divisions) > 0 ? $(local:value).values[0] - ($(local:value).values[2] - $(local:value).values[1]) / ($(this:active) ? $(local:range_divisions) * 10 : $(local:range_divisions)) : $(local:value).values[0])',
			},
			{
				isExpression: true,
				value:
					'min($(local:value).values[2], $(local:range_divisions) > 0 ? $(local:value).values[0] + ($(local:value).values[2] - $(local:value).values[1]) / ($(this:active) ? $(local:range_divisions) * 10 : $(local:range_divisions)) : $(local:value).values[0])',
			},
		])
	})

	// The device refuses a property its object doesn't implement, so a button for one is dead on arrival.
	// Objects of a class differ in what they implement, and the class's set is the union across them
	it('builds each band from its own properties, not from what its class implements between them', async () => {
		const { structure } = await define([
			['MIC/BQ0', makeNamFilterParametric(1)],
			['MIC/BQ1', partialFilter(2)],
		])
		const groups = structure.find((section) => section.id === 'equalisers')?.definitions
		const presetsOf = (name: string): string[] => {
			// A section holds either groups or bare preset ids
			const group = groups?.find((candidate) => typeof candidate !== 'string' && candidate.name === name)
			if (!group || typeof group === 'string' || group.type !== 'simple') throw new Error(`No group for ${name}`)
			return group.presets.map((id) => id.split('_').at(-1) ?? '')
		}

		expect(presetsOf('MIC/BQ0')).toEqual(['Enabled', 'Frequency', 'Shape', 'WidthParameter', 'InBandGain'])
		// No Enabled or Shape button, though its sibling has both
		expect(presetsOf('MIC/BQ1')).toEqual(['Frequency', 'WidthParameter', 'InBandGain'])
	})

	// The device serves Shape's value but refuses to set it, so nothing before the first press can tell.
	// Once it has refused, a rebuild drops the button rather than leaving one that always errors
	it('drops a button for a property the object has refused to set', async () => {
		const roleMap: RoleMap = [['MIC/BQ0', makeNamFilterParametric(1)]]
		const before = await define(roleMap)
		expect(Object.keys(before.presets)).toContain('eq_OcaFilterParametric_MIC/BQ0_Shape')

		ctx.helper.markWriteRefused('MIC/BQ0', 'Shape')
		await UpdatePresets(ctx.self)
		const [, presets] = ctx.setPresetDefinitions.mock.lastCall ?? []

		expect(Object.keys(presets ?? {})).not.toContain('eq_OcaFilterParametric_MIC/BQ0_Shape')
		// The rest of the band still works
		expect(Object.keys(presets ?? {})).toContain('eq_OcaFilterParametric_MIC/BQ0_Frequency')
	})

	// Linearly, the top octave of a 20 Hz - 20 kHz range would take half the arc and the bottom
	// octave under a tenth of a degree. Logged, every octave takes the same length of it
	it('draws the frequency arc logarithmically, in light blue', async () => {
		const { presets } = await define([['MIC/BQ0', makeNamFilterParametric(1)]])
		const preset = presets['eq_OcaFilterParametric_MIC/BQ0_Frequency']
		if (preset?.type !== 'layered') throw new Error('No layered Frequency preset')
		const dial = preset.elements.find((element) => element.id === 'dial')
		if (dial?.type !== 'composite') throw new Error('No dial on the Frequency preset')

		// The floor keeps the log finite if a device reports zero as its minimum
		expect(dial.options).toMatchObject({
			level: { isExpression: true, value: 'log(max(0.001, $(local:value).values[0]))' },
			min: { isExpression: true, value: 'log(max(0.001, $(local:value).values[1]))' },
			max: { isExpression: true, value: 'log(max(0.001, $(local:value).values[2]))' },
			color: 0x66b2ff,
		})
		// Only the arc is scaled; the text still reads in hertz
		expect(labelOf(preset)).toMatchObject({ text: { value: expect.stringContaining('} Hz`') } })
	})

	// A linear property keeps its plain value, so the scaling only follows octave stepping
	it('leaves a non-frequency arc unscaled', async () => {
		const { presets } = await define([['MIC/BQ0', makeNamFilterParametric(1)]])
		const preset = presets['eq_OcaFilterParametric_MIC/BQ0_InBandGain']
		if (preset?.type !== 'layered') throw new Error('No layered InBandGain preset')
		const dial = preset.elements.find((element) => element.id === 'dial')
		if (dial?.type !== 'composite') throw new Error('No dial on the InBandGain preset')

		expect(dial.options).toMatchObject({ level: { isExpression: true, value: '$(local:value).values[0]' } })
	})
})
