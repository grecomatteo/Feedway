import { AGENT_SCOPES, isModuleEnabled, TOGGLEABLE_MODULES } from '@app/domain'
import { z } from 'zod'
import { defineMcpTool } from '../mcp-tool.js'
import { agentDateTime, agentLocalDateTime } from './agent-dates.js'

const scope = z.enum(AGENT_SCOPES)

const output = z.strictObject({
  person: z.strictObject({ id: z.string(), name: z.string() }),
  role: z.enum(['owner', 'admin', 'member']),
  agency: z.strictObject({
    id: z.string(),
    name: z.string(),
    timeZone: z.string(),
    panelUrl: z.string(),
  }),
  connection: z.strictObject({
    app: z.string(),
    scopes: z.array(scope),
    maxScope: scope,
  }),
  modules: z.strictObject({ plan: z.boolean() }),
  now: z.strictObject({
    iso: z.string(),
    localDate: z.string(),
    localTime: z.string(),
    text: z.string(),
  }),
})

/**
 * «Chi sono e dove lavoro» (spec agenti e MCP §6.1): the first call of every conversation. It
 * reads only what the call already holds: the connection, the person and the agency were read
 * when the call started.
 */
export const getContextTool = defineMcpTool({
  name: 'get_context',
  title: 'Chi sono e dove lavoro',
  description: [
    'Restituisce chi sta usando Feedway (persona e ruolo), l’agenzia in cui lavora, il fuso',
    'orario dell’agenzia, cosa questo collegamento può fare (ambiti) e la data e l’ora di adesso.',
    'Chiamalo all’inizio di ogni conversazione, prima di qualsiasi altro strumento, e usa la data',
    'di `now` per capire «domani» o «giovedì»: le date di Feedway sono sempre nel fuso',
    'dell’agenzia. Gli ambiti: read (vedere), drafts (bozze e file), schedule (programmare,',
    'spostare, annullare), publish (pubblicare subito).',
  ].join(' '),
  scope: 'read',
  annotations: { readOnly: true, destructive: false, idempotent: true },
  input: z.strictObject({}),
  output,
  run({ call, services, now }) {
    const { organization, connection } = call
    const panelUrl = new URL(`/${organization.slug}`, services.panelUrl).toString()
    return Promise.resolve({
      person: { id: call.person.id, name: call.person.displayName },
      role: call.actor.orgRole,
      agency: {
        id: organization.id,
        name: organization.name,
        timeZone: organization.timeZone,
        panelUrl,
      },
      connection: { app: connection.clientName, scopes: [...call.scopes], maxScope: call.maxScope },
      modules: Object.fromEntries(
        TOGGLEABLE_MODULES.map((name) => [name, isModuleEnabled(organization.settings, name)]),
      ) as { plan: boolean },
      now: {
        iso: now.toISOString(),
        ...agentLocalDateTime(now, organization.timeZone),
        text: agentDateTime(now, organization.timeZone),
      },
    })
  },
})
