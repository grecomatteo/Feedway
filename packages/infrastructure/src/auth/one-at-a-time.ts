/**
 * Runs the tasks of one key one after the other, in this process; tasks of other keys run
 * freely. A task that fails does not stop the next one. Waiting holds nothing but a promise.
 */
export function oneAtATime(): <T>(key: string, run: () => Promise<T>) => Promise<T> {
  const inProgress = new Map<string, Promise<unknown>>()
  return async <T>(key: string, run: () => Promise<T>): Promise<T> => {
    const before = inProgress.get(key) ?? Promise.resolve()
    const mine = before.then(run)
    const tail = mine.catch(() => undefined)
    inProgress.set(key, tail)
    try {
      return await mine
    } finally {
      if (inProgress.get(key) === tail) inProgress.delete(key)
    }
  }
}
