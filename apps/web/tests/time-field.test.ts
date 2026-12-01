import { describe, expect, it } from 'vitest'
import {
  joinTime,
  stepHours,
  stepMinutes,
  typeHours,
  typeMinutes,
} from '../app/utils/time-field.ts'

describe('the hour written in two boxes', () => {
  it('waits for a second digit only when the first can start one', () => {
    expect(typeHours('1')).toEqual({ value: '1', done: false })
    expect(typeHours('2')).toEqual({ value: '2', done: false })
    expect(typeHours('3')).toEqual({ value: '03', done: true })
    expect(typeHours('9')).toEqual({ value: '09', done: true })
    expect(typeMinutes('5')).toEqual({ value: '5', done: false })
    expect(typeMinutes('6')).toEqual({ value: '06', done: true })
  })

  it('stops the hours at 23 and the minutes at 59', () => {
    expect(typeHours('18')).toEqual({ value: '18', done: true })
    expect(typeHours('23')).toEqual({ value: '23', done: true })
    expect(typeHours('24')).toEqual({ value: '23', done: true })
    expect(typeHours('29')).toEqual({ value: '23', done: true })
    expect(typeMinutes('59')).toEqual({ value: '59', done: true })
    expect(typeMinutes('07')).toEqual({ value: '07', done: true })
  })

  it('keeps only two digits', () => {
    expect(typeHours('1a')).toEqual({ value: '1', done: false })
    expect(typeHours('183')).toEqual({ value: '18', done: true })
    expect(typeMinutes('')).toEqual({ value: '', done: false })
  })

  it('steps the hours by one, round the clock', () => {
    expect(stepHours('18', 1)).toBe('19')
    expect(stepHours('23', 1)).toBe('00')
    expect(stepHours('00', -1)).toBe('23')
    expect(stepHours('', 1)).toBe('01')
  })

  it('steps the minutes by five, landing on a multiple of five', () => {
    expect(stepMinutes('00', 1)).toBe('05')
    expect(stepMinutes('07', 1)).toBe('10')
    expect(stepMinutes('07', -1)).toBe('05')
    expect(stepMinutes('10', -1)).toBe('05')
    expect(stepMinutes('55', 1)).toBe('00')
    expect(stepMinutes('00', -1)).toBe('55')
    expect(stepMinutes('', 1)).toBe('05')
  })

  it('joins the boxes when the field is left', () => {
    expect(joinTime('18', '07', false)).toBe('18:07')
    expect(joinTime('8', '', false)).toBe('08:00')
    expect(joinTime('', '30', false)).toBe('00:30')
    expect(joinTime('', '', true)).toBe('')
    expect(joinTime('', '', false)).toBeNull()
  })
})
