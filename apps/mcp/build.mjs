// Bundles the MCP server and its healthcheck into dist/ with esbuild. Workspace packages (@app/*)
// are inlined because they are TypeScript sources; every other dependency stays external and is
// resolved from node_modules at runtime.
import { readFileSync, rmSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { build } from 'esbuild'

rmSync('dist', { recursive: true, force: true })

await build({
  entryPoints: ['src/main.ts', 'src/healthcheck.ts'],
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  sourcemap: true,
  plugins: [
    {
      // the previews' page (plan 10 Task M11), imported as text like Vite's `?raw`
      name: 'raw',
      setup(b) {
        b.onResolve({ filter: /\?raw$/ }, (args) => ({
          path: resolve(dirname(args.importer), args.path.replace(/\?raw$/, '')),
          namespace: 'raw',
        }))
        b.onLoad({ filter: /.*/, namespace: 'raw' }, (args) => ({
          contents: readFileSync(args.path, 'utf8'),
          loader: 'text',
        }))
      },
    },
    {
      name: 'external-dependencies',
      setup(b) {
        b.onResolve({ filter: /^[^./]/ }, (args) =>
          args.path.startsWith('@app/') || args.path.startsWith('node:')
            ? undefined
            : { path: args.path, external: true },
        )
      },
    },
  ],
})
