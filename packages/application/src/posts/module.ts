import { postsDigestSections } from './digest.js'
import { bulkKind, postKind } from './notification-messages.js'
import type { ModuleDefinition } from '../module-definition.js'
import { bulkTools } from './bulk-tools.js'
import { clientTools } from './client-tools.js'
import { postTools } from './post-tools.js'
import { postReadTools } from './read-tools.js'

/**
 * The posts of the workspaces: drafts, scheduling, back to draft, cancelling (spec §9.1,
 * §11.2, §11.9; plan 06). It owns the permissions of the posts; the checks before scheduling
 * are of `rules`, which it calls. No queue in stage 6.
 */
export const postsModule: ModuleDefinition = {
  name: 'posts',
  permissions: ['post.draft', 'post.publish', 'post.manage_others', 'post.retry'],
  queues: [
    'target.prepare',
    'target.publish',
    'target.reconcile',
    'target.verify',
    'scheduler.reconcile',
    // programming in bulk (plan 09 Task 10)
    'bulk.import',
    // «Eliminati» and the drafts nobody touches, every night (plan 09 Task 14)
    'posts.drafts_cleanup',
    // the answers of Instagram's collaborators (plan 09 Task 15)
    'posts.collaborators_refresh',
  ],
  // plan 08, Scelta 4: «who scheduled» is `posts.scheduled_by`
  notificationKinds: [
    postKind({
      type: 'post.target_confirmed',
      level: 'info',
      recipients: ['scheduler'],
      defaultChannels: ['panel'],
    }),
    postKind({
      type: 'post.confirmed',
      level: 'success',
      recipients: ['scheduler'],
      defaultChannels: ['panel', 'telegram'],
    }),
    postKind({
      type: 'post.target_failed',
      level: 'error',
      recipients: ['scheduler', 'workspace_managers'],
      defaultChannels: ['panel', 'telegram', 'email'],
    }),
    postKind({
      type: 'post.target_problem',
      level: 'error',
      recipients: ['scheduler', 'workspace_managers'],
      defaultChannels: ['panel', 'telegram', 'email'],
    }),
    // nobody's error, and often the agency's own choice: only in the panel, unless asked
    postKind({
      type: 'post.target_removed',
      level: 'info',
      recipients: ['scheduler', 'workspace_managers'],
      defaultChannels: ['panel'],
    }),
    postKind({
      type: 'post.target_delayed',
      level: 'warning',
      recipients: ['scheduler', 'workspace_managers'],
      defaultChannels: ['panel', 'telegram', 'email'],
    }),
    postKind({
      type: 'post.file_wont_publish',
      level: 'error',
      recipients: ['scheduler', 'workspace_managers'],
      defaultChannels: ['panel', 'telegram', 'email'],
      alwaysEmail: 'scheduler',
    }),
    postKind({
      type: 'post.paused',
      level: 'warning',
      recipients: ['workspace_managers'],
      defaultChannels: ['panel', 'telegram'],
    }),
    // §12.2: only in the panel, for who started it (plan 09 Task 10)
    bulkKind({
      type: 'bulk.completed',
      level: 'info',
      recipients: ['initiator'],
      defaultChannels: ['panel'],
    }),
    // D-143 punto 4, option (a): what the agents scheduled, for Owner and Admin, off by default.
    // To turn it on for everyone (option b) give it channels here; to drop it (option c) take it
    // out with its event in `recordPost`
    postKind({
      type: 'agent.posts_scheduled',
      level: 'info',
      recipients: ['org_admins'],
      defaultChannels: [],
    }),
  ],
  // §12.4: the morning digest (plan 08 Task 8)
  digestSections: postsDigestSections,
  // spec agenti e MCP §6.1–§6.2: the clients and the reads of the posts (plan 10 Task M4); what
  // agents do with the posts, one by one and in bulk (Tasks M6 and M8)
  mcpTools: [...clientTools, ...postReadTools, ...postTools, ...bulkTools],
}
