import { describe, expect, it } from 'vitest'
import { DOCK_CLOSE_MS, dockOutcome } from '../app/utils/upload-dock.ts'

describe('dockOutcome', () => {
  it('is busy while a file is still on its way or being prepared', () => {
    expect(dockOutcome(['ready', 'uploading'])).toEqual({ phase: 'busy', done: 1, notDone: 0 })
    expect(dockOutcome(['ready', 'processing']).phase).toBe('busy')
    expect(dockOutcome(['paused']).phase).toBe('busy')
    expect(dockOutcome(['offline']).phase).toBe('busy')
  })

  it('closes by itself only when every file arrived', () => {
    expect(dockOutcome(['ready', 'ready'])).toEqual({ phase: 'clean', done: 2, notDone: 0 })
  })

  it('stays open when a file failed, was refused or stopped on an error', () => {
    expect(dockOutcome(['ready', 'failed'])).toEqual({ phase: 'troubled', done: 1, notDone: 1 })
    expect(dockOutcome(['rejected']).phase).toBe('troubled')
    expect(dockOutcome(['ready', 'error', 'rejected'])).toEqual({
      phase: 'troubled',
      done: 1,
      notDone: 2,
    })
  })

  it('has nothing to say without files', () => {
    expect(dockOutcome([]).phase).toBe('empty')
  })

  it('waits six seconds (prova 0.19.0, 2.2)', () => {
    expect(DOCK_CLOSE_MS).toBe(6000)
  })
})
