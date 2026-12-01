import type { ModuleDefinition } from '../module-definition.js'

// The night's general clean-up (plan 11 Task 3): no tables of the agencies, no permissions, no
// routes. It calls the other modules' public functions; no module imports it.
export const maintenanceModule: ModuleDefinition = {
  name: 'maintenance',
  permissions: [],
  queues: ['maintenance.cleanup'],
}
