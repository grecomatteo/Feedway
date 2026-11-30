import type { ModuleDefinition } from '../module-definition.js'
import { mediaTools } from './tools.js'

/** The files of the workspaces and their library (spec §11.1, §11.8; plan 04). */
export const mediaModule: ModuleDefinition = {
  name: 'media',
  permissions: ['media.upload'],
  queues: [
    'media.delete_files',
    'media.import_url',
    'media.process',
    'media.publish_copies',
    'media.publish_copies_cleanup',
    'media.uploads_cleanup',
  ],
  // the library and the files for an agent (plan 10 Task M5)
  mcpTools: mediaTools,
}
