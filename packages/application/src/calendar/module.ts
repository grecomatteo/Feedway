import type { ModuleDefinition } from '../module-definition.js'
import { calendarTools } from './tools.js'

/**
 * The calendar (plan 09 Task 2): reads only, no table, no permission of its own. It is a module
 * for its MCP tools (spec agenti e MCP §6.2), «Oggi» and the calendar of a period.
 */
export const calendarModule: ModuleDefinition = {
  name: 'calendar',
  permissions: [],
  queues: [],
  mcpTools: calendarTools,
}
