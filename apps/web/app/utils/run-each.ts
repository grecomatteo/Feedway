/**
 * One call per item, `at` at a time (the files chosen in the library, prova 0.19.0, 2.3): each
 * one's failure is kept with it, the others go on. `done` and `failed` keep the items' order.
 */
export async function runEach<T>(
  items: readonly T[],
  call: (item: T) => Promise<unknown>,
  at = 4,
): Promise<{ done: T[]; failed: { item: T; error: unknown }[] }> {
  const errors = new Map<number, unknown>()
  let next = 0
  async function lane() {
    while (next < items.length) {
      const index = next++
      try {
        await call(items[index] as T)
      } catch (error) {
        errors.set(index, error)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(at, items.length) }, lane))
  const done: T[] = []
  const failed: { item: T; error: unknown }[] = []
  items.forEach((item, i) => {
    if (errors.has(i)) failed.push({ item, error: errors.get(i) })
    else done.push(item)
  })
  return { done, failed }
}
