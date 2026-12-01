import type { MaintenanceRemoved, MaintenanceRunsRepository } from '@app/application'
import { desc, eq } from 'drizzle-orm'
import type { DbExecutor } from '../client.js'
import type { TxContext } from '../tx-context.js'
import { maintenanceRuns } from './schema.js'

function assertSystem(ctx: TxContext): void {
  if (ctx.kind !== 'system') throw new Error('the clean-up runs only in the system scope')
}

export function drizzleMaintenanceRuns(db: DbExecutor, ctx: TxContext): MaintenanceRunsRepository {
  return {
    async start({ id, startedAt }) {
      assertSystem(ctx)
      await db.insert(maintenanceRuns).values({ id, startedAt })
    },

    async finish(id, end) {
      assertSystem(ctx)
      await db
        .update(maintenanceRuns)
        .set({
          finishedAt: end.finishedAt,
          status: end.status,
          removed: end.removed,
          errorText: end.errorText,
        })
        .where(eq(maintenanceRuns.id, id))
    },

    async latest(limit) {
      assertSystem(ctx)
      const rows = await db
        .select()
        .from(maintenanceRuns)
        .orderBy(desc(maintenanceRuns.startedAt))
        .limit(limit)
      return rows.map((r) => ({
        id: r.id,
        startedAt: r.startedAt,
        finishedAt: r.finishedAt,
        status: r.status as 'running' | 'done' | 'failed',
        removed: r.removed as Record<string, MaintenanceRemoved>,
        errorText: r.errorText,
      }))
    },
  }
}
