import type { ObjectRecord } from '../wasm/Protocol'
import { finishGroups, finishIndexOf, finishes } from './finishes'
import type { FinishGroup } from './finishes'

export type NumberField = {
  type: 'number'
  label: string
  step: number
  min?: number
  max?: number
  get: (record: ObjectRecord) => number
  set: (record: ObjectRecord, value: number) => void
}

export type ChoiceField = {
  type: 'choice'
  label: string
  options: readonly { value: number; label: string }[]
  get: (record: ObjectRecord) => number
  set: (record: ObjectRecord, value: number) => void
}

/** A heading that opens a collapsible group of the fields after it. */
export type SectionField = { type: 'section'; label: string; closed?: boolean }

export type Field = NumberField | ChoiceField | SectionField
export type ValueField = NumberField | ChoiceField

export const section = (label: string, closed = false): SectionField => ({ type: 'section', label, closed })

export const finishOptions = finishes.map((finish, index) => ({ value: index, label: finish.label }))

export const groupOptions = (group: FinishGroup) => finishGroups[group].map((key) => ({ value: finishIndexOf(key), label: finishes[finishIndexOf(key)].label }))

export const finish = (label: string, which: 'finish' | 'finish2' | 'finish3', group?: FinishGroup): ChoiceField => ({
  type: 'choice',
  label,
  options: group ? groupOptions(group) : finishOptions,
  get: (record) => record[which],
  set: (record, value) => {
    record[which] = value
  },
})

export const axis = (label: string, part: 'position' | 'size', index: number, step: number, min?: number, max?: number): NumberField => ({
  type: 'number',
  label,
  step,
  min,
  max,
  get: (record) => record[part][index],
  set: (record, value) => {
    record[part][index] = value
  },
})

export const yaw: NumberField = {
  type: 'number',
  label: 'Rotation (°)',
  step: 5,
  get: (record) => record.yaw,
  set: (record, value) => {
    record.yaw = value
  },
}

export const yesNo = [
  { value: 1, label: 'Yes' },
  { value: 0, label: 'No' },
] as const

/** A yes or no field kept as one bit of the record's flags. */
export const flagBit = (label: string, bit: number): ChoiceField => ({
  type: 'choice',
  label,
  options: yesNo,
  get: (record) => (record.flags & bit ? 1 : 0),
  set: (record, value) => {
    record.flags = value ? record.flags | bit : record.flags & ~bit
  },
})
