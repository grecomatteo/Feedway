// The events of the agents (D-143 punto 4, option a): `agent.posts_scheduled` is written when an
// agent or a personal token schedules a post or publishes it at once, in the same transaction.
// Its kind is off by default: Owner and Admin turn it on in their notification preferences.
export const AGENT_EVENT_TYPES = ['agent.posts_scheduled'] as const
export type AgentEventType = (typeof AGENT_EVENT_TYPES)[number]
