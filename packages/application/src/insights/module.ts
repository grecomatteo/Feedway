import type { ModuleDefinition } from '../module-definition.js'
import { insightsTools } from './tools.js'

/**
 * The statistics (plan 12b): the numbers of the accounts and their posts, kept by Feedway as long
 * as the account. It reads the platforms only through `InsightsReader`. It can be turned off for
 * an agency (S-P5): no collection, and the routes (Task S3) answer «not found»; its tools for
 * the agents (Task S5) are not served.
 */
export const insightsModule: ModuleDefinition = {
  name: 'insights',
  permissions: ['insights.read', 'insights.report.manage'],
  queues: ['insights.collect', 'insights.scan', 'insights.account', 'insights.post'],
  mcpTools: insightsTools,
}
