import { execFileSync } from 'node:child_process'
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// The Postgres 18 programs for the backup's tests (plan 11 Task 1). The CI puts the image's on
// PATH (scripts/ci/media-tools.sh); a machine with another version gets wrappers that run them in
// the test database's image, with the host's network and /tmp, as the CI's do.

const IMAGE = process.env['TEST_POSTGRES_IMAGE'] ?? 'postgres:18-alpine'

function major(command: string): number | null {
  try {
    const out = execFileSync(command, ['--version'], { encoding: 'utf8' })
    return Number(/\b(\d+)\.\d+/.exec(out)?.[1] ?? NaN)
  } catch {
    return null
  }
}

let cached: { pgDump: string; pgRestore: string; psql: string } | null = null

export function backupCommands(): { pgDump: string; pgRestore: string; psql: string } {
  if (cached) return cached
  if (major('pg_dump') === 18 && major('pg_restore') === 18)
    return (cached = { pgDump: 'pg_dump', pgRestore: 'pg_restore', psql: 'psql' })
  const dir = mkdtempSync(join(tmpdir(), 'pg18-'))
  const wrap = (tool: string) => {
    const path = join(dir, tool)
    writeFileSync(
      path,
      `#!/usr/bin/env bash\nexec docker run --rm -i --network host -e PGPASSWORD -e PGCONNECT_TIMEOUT -v /tmp:/tmp ${IMAGE} ${tool} "$@"\n`,
    )
    chmodSync(path, 0o755)
    return path
  }
  return (cached = { pgDump: wrap('pg_dump'), pgRestore: wrap('pg_restore'), psql: wrap('psql') })
}
