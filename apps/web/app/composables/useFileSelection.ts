import type { Ref } from 'vue'

/**
 * Choosing more files of the library at once (prova 0.19.0, 2.3a), as the list's «Bozze» do:
 * «Seleziona» or the box on a file starts it, a tap on a file then ticks it, and on a touch screen
 * a long press starts it with that file. Only the files in the list can stay chosen: a file gone
 * (deleted, moved out of the folder shown, another filter) is no longer chosen.
 */
export function useFileSelection<T extends { id: string }>(files: Ref<readonly T[]>) {
  const selecting = ref(false)
  const chosen = ref(new Set<string>())
  const picked = computed(() => files.value.filter((f) => chosen.value.has(f.id)))
  const allPicked = computed(
    () => files.value.length > 0 && picked.value.length === files.value.length,
  )
  /** for the box «Tutti»: ticked, half or empty */
  const allState = computed<boolean | 'indeterminate'>(() =>
    allPicked.value ? true : picked.value.length > 0 ? 'indeterminate' : false,
  )
  const isChosen = (f: T) => chosen.value.has(f.id)

  function toggle(f: T) {
    const next = new Set(chosen.value)
    if (next.has(f.id)) next.delete(f.id)
    else next.add(f.id)
    chosen.value = next
    selecting.value = true
  }
  function hold(f: T) {
    selecting.value = true
    chosen.value = new Set([...chosen.value, f.id])
  }
  function pickAll() {
    chosen.value = allPicked.value ? new Set() : new Set(files.value.map((f) => f.id))
  }
  function stop() {
    selecting.value = false
    chosen.value = new Set()
  }
  watch(files, (list) => {
    const ids = new Set(list.map((f) => f.id))
    if ([...chosen.value].some((id) => !ids.has(id)))
      chosen.value = new Set([...chosen.value].filter((id) => ids.has(id)))
    if (list.length === 0) selecting.value = false
  })
  return { selecting, picked, allPicked, allState, isChosen, toggle, hold, pickAll, stop }
}
