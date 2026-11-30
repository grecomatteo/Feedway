import type { ModuleDefinition } from '../module-definition.js'

/**
 * The client's links (spec §11.10, plan 10): a read-only view of one client's calendar, opened
 * by a token on the public host. It reads the posts and the plan through their public
 * functions, never the other way round.
 */
export const sharingModule: ModuleDefinition = {
  name: 'sharing',
  permissions: ['share_link.manage'],
  queues: [],
}
