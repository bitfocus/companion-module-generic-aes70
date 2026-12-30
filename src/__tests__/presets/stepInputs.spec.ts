import { describe, it, expect } from 'vitest'
import { ParseExpression, ResolveExpression } from '@companion-app/expressions'
import type { CompanionPresetLocalVariableInputField, CompanionSimplePresetLocalVariable } from '@companion-module/base'
import {
	DEFAULT_STEPS,
	INTEGER_STEPS,
	OCTAVE_STEPS,
	RANGE_STEPS,
	RATIO_STEPS,
	steppedValue,
	stepVariables,
	type StepSettings,
} from '../../presets/consts.js'
import { DYNAMICS_CLASSES } from '../../presets/dynamics.js'
import { EQ_CLASSES } from '../../presets/equalisers.js'
import { ROTARY_CLASSES } from '../../presets/rotaries.js'
import { SIGNAL_GENERATOR_CLASSES } from '../../presets/signalGenerators.js'
import * as ControlClasses from 'aes70/src/controller/ControlClasses.js'
import { OcaClassicalFilterShape } from 'aes70/src/types/OcaClassicalFilterShape.js'
import { makeHarness, makeObject } from './helpers.js'

type SimpleValue = CompanionSimplePresetLocalVariable['startupValue']

/** Resolves `expression` with Companion's own engine, given the options Companion passes it. */
function resolve(expression: string, variables: Record<string, unknown>): unknown {
	return ResolveExpression(ParseExpression(expression), {
		getVariableValue: (label: string, name?: string) =>
			variables[name === undefined ? label : `${label}:${name}`] as SimpleValue,
		parseVariables: null,
		unknownVariableValue: '$NA',
		processTemplateEscapes: false,
		stringConcatenation: false,
	})
}

function simpleVariables(steps: StepSettings): CompanionSimplePresetLocalVariable[] {
	return stepVariables(steps).filter((variable) => variable.variableType === 'simple')
}

/** Turns a dial one detent, clamped as the presets clamp it, with its variables as they start or as `overrides` sets them. */
function turn(
	steps: StepSettings,
	direction: 'up' | 'down',
	[value, min, max]: [value: number, min: number, max: number],
	overrides: Record<string, unknown> = {},
	held = false,
): unknown {
	const [v, lowest, highest] = [0, 1, 2].map((index) => `$(local:range).values[${index}]`)
	const stepped = steppedValue(steps, v, direction, lowest, highest)
	return resolve(direction === 'up' ? `min(${highest}, ${stepped})` : `max(${lowest}, ${stepped})`, {
		'this:active': held,
		'local:range': { values: [value, min, max] },
		...Object.fromEntries(simpleVariables(steps).map((v) => [`local:${v.variableName}`, v.startupValue])),
		...Object.fromEntries(Object.entries(overrides).map(([name, override]) => [`local:${name}`, override])),
	})
}

/** The NAM's gains run -80 to 10 dB, its filter frequencies are heard over 20 Hz to 20 kHz and its amplifier delays run 0 to 2.5 s. */
const GAIN: [number, number, number] = [-10, -80, 10]
const FREQUENCY: [number, number, number] = [1000, 20, 20000]
const DELAY: [number, number, number] = [0.5, 0, 2.5]

describe('a dial turned with its step variables as they start', () => {
	it('steps by the amount, ratio or share of the range they say, and more finely while held', () => {
		expect(turn(DEFAULT_STEPS, 'up', GAIN)).toBe(-9)
		expect(turn(DEFAULT_STEPS, 'down', GAIN)).toBe(-11)
		expect(turn(DEFAULT_STEPS, 'up', GAIN, {}, true)).toBeCloseTo(-9.9)
		expect(turn(OCTAVE_STEPS, 'up', FREQUENCY)).toBeCloseTo(1259.92, 2)
		expect(turn(OCTAVE_STEPS, 'down', FREQUENCY)).toBeCloseTo(793.7, 2)
		expect(turn(OCTAVE_STEPS, 'up', FREQUENCY, {}, true)).toBeCloseTo(1000 * 2 ** (1 / 24), 2)
		expect(turn(RANGE_STEPS, 'up', DELAY)).toBeCloseTo(0.6)
		expect(turn(RANGE_STEPS, 'down', DELAY)).toBeCloseTo(0.4)
		expect(turn(RANGE_STEPS, 'up', DELAY, {}, true)).toBeCloseTo(0.51)
	})

	it('stops at the limits', () => {
		expect(turn(DEFAULT_STEPS, 'up', [9.5, -80, 10])).toBe(10)
		expect(turn(DEFAULT_STEPS, 'down', [-79.5, -80, 10])).toBe(-80)
		expect(turn(OCTAVE_STEPS, 'up', [19000, 20, 20000])).toBe(20000)
	})

	it('leaves zero on a ratio dial, which multiplying never would', () => {
		expect(turn(RATIO_STEPS, 'up', [0, -1, 1])).toBe(0.001)
		expect(turn(RATIO_STEPS, 'down', [0, -1, 1])).toBe(-0.001)
	})
})

// Unguarded, a division by zero took 1 kHz straight to 20 kHz, and a gain step of -200 asked for +190 dB of a
// gain that stops at 10
describe('a dial turned with a step that is not a positive number', () => {
	const cases: [name: string, steps: StepSettings, range: [number, number, number], variables: string[]][] = [
		['linear', DEFAULT_STEPS, GAIN, ['step_size']],
		['linear without fine steps', { stepSize: 1, fine: false }, GAIN, ['step_size']],
		['ratio', OCTAVE_STEPS, FREQUENCY, ['step_divisions', 'step_divisions_fine']],
		['ratio at zero', RATIO_STEPS, [0, -1, 1], ['step_divisions', 'step_divisions_fine']],
		['range', RANGE_STEPS, DELAY, ['range_divisions']],
	]
	it.each(cases)('stays where it is on a %s dial', (_name, steps, range, variables) => {
		for (const bad of [0, -3, -200, '', 'abc', null, undefined]) {
			const overrides = Object.fromEntries(variables.map((variable) => [variable, bad]))
			for (const direction of ['up', 'down'] as const) {
				for (const held of [false, true]) {
					expect(turn(steps, direction, range, overrides, held), `${bad} ${direction} held: ${held}`).toBe(range[0])
				}
			}
		}
	})
})

/** Whether `input` would accept `value` as it is. */
function accepts(input: CompanionPresetLocalVariableInputField, value: SimpleValue): boolean {
	if (input.type === 'dropdown') return input.choices.some(({ id }) => id === value)
	if (input.type === 'number') return typeof value === 'number' && value >= input.min && value <= input.max
	return false
}

describe('the fields step variables are edited with', () => {
	/** Every dial's steps, by class and property. */
	const dials = new Map<string, StepSettings>([
		...ROTARY_CLASSES.map((rotary): [string, StepSettings] => [`${rotary.className}.${rotary.property}`, rotary]),
		...[...EQ_CLASSES, ...DYNAMICS_CLASSES, ...SIGNAL_GENERATOR_CLASSES].flatMap(({ className, properties }) =>
			properties.flatMap((entry): [string, StepSettings][] =>
				entry.kind === 'dial' ? [[`${className}.${entry.property}`, entry]] : [],
			),
		),
	])
	const inputsOf = (dial: string): (CompanionPresetLocalVariableInputField | undefined)[] => {
		const steps = dials.get(dial)
		if (!steps) throw new Error(`No ${dial} dial`)
		return simpleVariables(steps).map(({ input }) => input)
	}

	it('are on every dial but a switch, accept the value it starts with, and refuse a step that does nothing', () => {
		for (const [dial, steps] of dials) {
			for (const { variableName, startupValue, input } of simpleVariables(steps)) {
				if (dial === 'OcaSwitch.Position') {
					expect(input).toBeUndefined()
					continue
				}
				if (!input) throw new Error(`No input for ${variableName} on ${dial}`)
				expect(accepts(input, startupValue), `${dial} ${variableName}`).toBe(true)
				for (const bad of [0, -1]) expect(accepts(input, bad), `${dial} ${variableName}`).toBe(false)
			}
		}
	})

	it('are in dB exactly where the dial reads in dB', () => {
		for (const [dial, steps] of dials) {
			const { unit } = steps as { unit?: string }
			expect(inputsOf(dial)[0]?.label.includes('dB') ?? false, dial).toBe(unit === 'dB')
		}
	})

	it('suit the properties a whole number, or a small fraction, is right for', () => {
		expect(inputsOf('OcaFilterClassical.Order')).toMatchObject([{ type: 'number', min: 1, max: 8, asInteger: true }])
		expect(inputsOf('OcaDynamics.Slope')).toMatchObject([{ type: 'number', min: 0.01, max: 0.5 }])
		expect(inputsOf('OcaDelay.DelayTime')).toMatchObject([{ type: 'number', min: 1, max: 1000, asInteger: true }])
	})

	// aes70 truncates a fraction when it encodes an integer
	it('only offer an integer dial steps that are still whole while it is held', () => {
		const [input] = simpleVariables(INTEGER_STEPS).map((variable) => variable.input)
		if (input?.type !== 'dropdown') throw new Error('No dropdown for an integer step')
		for (const { id } of input.choices) {
			expect(turn(INTEGER_STEPS, 'up', [0, -1000, 1000], { step_size: id }, true), String(id)).toSatisfy(
				Number.isInteger,
			)
		}
	})

	it('name a ratio step by its factor, and by its share of an octave on a frequency', () => {
		const labels = (dial: string): string[][] =>
			inputsOf(dial).map((input) => (input?.type === 'dropdown' ? input.choices.map(({ label }) => label) : []))

		const octaves = [
			'1 octave (×2)',
			'1/2 octave (×1.41)',
			'1/3 octave (×1.26)',
			'1/6 octave (×1.12)',
			'1/12 octave (×1.06)',
			'1/24 octave (×1.03)',
		]
		const factors = ['×2', '×1.41', '×1.26', '×1.12', '×1.06', '×1.03']
		for (const dial of [
			'OcaFrequencyActuator.Frequency',
			'OcaFilterClassical.Frequency',
			'OcaFilterParametric.Frequency',
			'OcaSignalGenerator.Frequency1',
		]) {
			expect(labels(dial), dial).toEqual([octaves, [...octaves, '1/48 octave (×1.01)']])
		}
		expect(labels('OcaDynamics.AttackTime')).toEqual([factors, [...factors, '×1.01']])
	})
})

// The lowest would leave the dial nowhere to go
it('offers a list button every value but the lowest, by name, as the last to step to', async () => {
	const { presets } = await makeHarness().define([
		[
			'HPF',
			makeObject(ControlClasses.OcaFilterClassical, 1, [
				['Enabled', true],
				['Shape', OcaClassicalFilterShape.Butterworth],
			]),
		],
	])
	const preset = presets['eq_OcaFilterClassical_HPF_Shape']
	if (preset?.type !== 'layered') throw new Error('No layered Shape preset')

	expect(preset.localVariables?.[0]).toEqual({
		variableType: 'simple',
		variableName: 'max_value',
		startupValue: 4,
		input: {
			type: 'dropdown',
			label: 'Last value to step to',
			choices: [
				{ id: 2, label: 'Bessel' },
				{ id: 3, label: 'Chebyshev' },
				{ id: 4, label: 'Linkwitz Riley' },
			],
		},
	})
})
