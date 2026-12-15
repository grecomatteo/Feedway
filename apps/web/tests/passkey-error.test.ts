import { describe, expect, test, vi } from 'vitest'
import {
  ceremonyError,
  isPasskeyCancel,
  PasskeyCeremonyError,
  withQuickRetry,
} from '../app/utils/passkey-error.ts'

describe('ceremonyError', () => {
  test('keeps the name of a DOMException', () => {
    const e = ceremonyError(new DOMException('closed', 'NotAllowedError'))
    expect(e).toBeInstanceOf(PasskeyCeremonyError)
    expect(e.browserName).toBe('NotAllowedError')
  })

  test('recognises an error from another realm by its name, not by instanceof', () => {
    // a password manager answers in place of the browser: its error is not our DOMException
    const foreign = { name: 'NotAllowedError', message: 'from the extension' }
    expect(ceremonyError(foreign).browserName).toBe('NotAllowedError')
    expect(isPasskeyCancel(ceremonyError(foreign))).toBe(true)
  })

  test('a plain error or something odd still becomes a passkey error with a safe name', () => {
    expect(ceremonyError(new TypeError('x')).browserName).toBe('TypeError')
    expect(ceremonyError('boom').browserName).toBe('Error')
    expect(ceremonyError({ name: '<img src=x>' }).browserName).toBe('Error')
    expect(ceremonyError(undefined).browserName).toBe('Error')
  })

  test('an error already wrapped is passed through', () => {
    const e = new PasskeyCeremonyError('AbortError')
    expect(ceremonyError(e)).toBe(e)
  })
})

describe('isPasskeyCancel', () => {
  test('the window closed, an abort and no passkey chosen are a cancel', () => {
    for (const name of ['NotAllowedError', 'AbortError', 'NoCredential'])
      expect(isPasskeyCancel(new PasskeyCeremonyError(name))).toBe(true)
  })

  test('other refusals of the browser are not, nor errors of the server', () => {
    expect(isPasskeyCancel(new PasskeyCeremonyError('SecurityError'))).toBe(false)
    expect(isPasskeyCancel(new PasskeyCeremonyError('Error'))).toBe(false)
    expect(isPasskeyCancel(new DOMException('closed', 'NotAllowedError'))).toBe(false)
    expect(isPasskeyCancel(new Error('fetch failed'))).toBe(false)
  })
})

describe('withQuickRetry', () => {
  const clock = (...times: number[]) => {
    const list = [...times]
    return () => list.shift() ?? 0
  }

  test('a refusal that comes at once is tried again, once', async () => {
    const wait = vi.fn(() => Promise.resolve())
    const attempt = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new PasskeyCeremonyError('NotAllowedError'))
      .mockResolvedValueOnce('signed in')
    await expect(withQuickRetry(attempt, { now: clock(0, 50), wait })).resolves.toBe('signed in')
    expect(attempt).toHaveBeenCalledTimes(2)
    expect(wait).toHaveBeenCalledOnce()
  })

  test('the second quick refusal is the answer', async () => {
    const attempt = vi.fn(() => Promise.reject(new PasskeyCeremonyError('Error')))
    await expect(
      withQuickRetry(attempt, { now: clock(0, 10, 0, 10), wait: () => Promise.resolve() }),
    ).rejects.toMatchObject({ browserName: 'Error' })
    expect(attempt).toHaveBeenCalledTimes(2)
  })

  test('a refusal after the window was open (the person closed it) is not tried again', async () => {
    const attempt = vi.fn(() => Promise.reject(new PasskeyCeremonyError('NotAllowedError')))
    await expect(
      withQuickRetry(attempt, { now: clock(0, 5_000), wait: () => Promise.resolve() }),
    ).rejects.toMatchObject({ browserName: 'NotAllowedError' })
    expect(attempt).toHaveBeenCalledOnce()
  })

  test('errors that are not of the passkey window are not tried again', async () => {
    const attempt = vi.fn(() => Promise.reject(new Error('server')))
    await expect(
      withQuickRetry(attempt, { now: clock(0, 1), wait: () => Promise.resolve() }),
    ).rejects.toThrow('server')
    expect(attempt).toHaveBeenCalledOnce()
  })
})
