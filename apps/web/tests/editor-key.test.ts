import { describe, expect, it } from 'vitest'
import { editorKeyOf, keepEditorKey, openingNewPost } from '../app/utils/post-editor.ts'

describe('the key of the editor page', () => {
  it('keeps the key of «Nuovo post» on the draft it made, so the editor stays mounted', () => {
    openingNewPost()
    const page = editorKeyOf('nuovo')
    keepEditorKey('draft-1')
    expect(editorKeyOf('draft-1')).toBe(page)
  })

  it('gives a new «Nuovo post» a key of its own, not the one of the draft made before', () => {
    openingNewPost()
    keepEditorKey('draft-2')
    openingNewPost()
    expect(editorKeyOf('nuovo')).not.toBe(editorKeyOf('draft-2'))
  })

  it('leaves a post opened from its address under its own id', () => {
    expect(editorKeyOf('post-9')).toBe('post-9')
  })
})
