import type { AgentAuthorizationServer } from '../ports/agent-authorization.js'
import type { Clock } from '../ports/clock.js'
import type { IdGenerator } from '../ports/id-generator.js'
import type { UnitOfWork } from '../ports/unit-of-work.js'

export interface AgentsDeps {
  uow: UnitOfWork
  clock: Clock
  ids: IdGenerator
  authorization: AgentAuthorizationServer
}
