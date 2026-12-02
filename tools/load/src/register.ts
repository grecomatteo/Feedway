import { registerHooks } from 'node:module'

// The workspace packages are TypeScript sources that import each other with `.js` (tsconfig's
// NodeNext): Node strips the types but looks for the `.js` file. This hook tries the `.ts` next
// to it, so the load test runs from the sources without a build.
registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context)
    } catch (error) {
      if (!specifier.endsWith('.js')) throw error
      return nextResolve(`${specifier.slice(0, -3)}.ts`, context)
    }
  },
})
