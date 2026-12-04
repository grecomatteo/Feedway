import { z } from 'zod'
import { ApiErrorBody, defineContract, type ApiContract } from './define.js'
import { accountRoutes } from './accounts.js'
import { agentRoutes } from './agents.js'
import { agendaRoutes } from './agenda.js'
import { calendarRoutes } from './calendar.js'
import { auditRoutes } from './audit.js'
import { avatarRoutes } from './avatar.js'
import { bulkRoutes } from './bulk.js'
import { authRoutes } from './auth.js'
import { insightsRoutes } from './insights.js'
import { integrationRoutes } from './integrations.js'
import { linkRoutes } from './links.js'
import { meRoutes } from './me.js'
import { notificationRoutes } from './notifications.js'
import { mediaRoutes } from './media.js'
import { contentSettingsRoutes } from './content-settings.js'
import { planRoutes } from './plan.js'
import { postRoutes } from './posts.js'
import { rulesRoutes } from './rules.js'
import { sharingRoutes } from './sharing.js'
import { uploadRoutes } from './uploads.js'
import { logoRoutes } from './logo.js'
import { brandingRoutes } from './branding.js'
import { organizationRoutes } from './organizations.js'
import { platformRoutes } from './platform.js'
import { privacyRoutes } from './privacy.js'
import { userRoutes } from './users.js'
import { workspaceRoutes } from './workspaces.js'

/**
 * Public (plan 10 Task M9): who writes a script or an automation reads it before holding a
 * token, and a client generator fetches it without one. It describes the contracts only, never
 * the server (no version of the app, no address).
 */
export const openApiRoute = defineContract({
  method: 'GET',
  path: '/api/v1/openapi.json',
  summary: 'Il documento OpenAPI di queste API',
  request: {},
  response: z.record(z.string(), z.unknown()),
  auth: 'public',
  scope: 'public',
})

/** Every route of `/api/v1`. A route file without a contract here fails the OpenAPI test. */
export const apiRoutes: readonly ApiContract[] = [
  ...linkRoutes,
  ...authRoutes,
  ...meRoutes,
  ...notificationRoutes,
  ...avatarRoutes,
  ...privacyRoutes,
  ...organizationRoutes,
  ...logoRoutes,
  ...brandingRoutes,
  ...integrationRoutes,
  ...accountRoutes,
  ...userRoutes,
  ...workspaceRoutes,
  ...mediaRoutes,
  ...insightsRoutes,
  ...uploadRoutes,
  ...rulesRoutes,
  ...postRoutes,
  ...bulkRoutes,
  ...agendaRoutes,
  ...calendarRoutes,
  ...planRoutes,
  ...sharingRoutes,
  ...agentRoutes,
  ...contentSettingsRoutes,
  ...auditRoutes,
  ...platformRoutes,
  openApiRoute,
]

type JsonSchema = Record<string, unknown>

export interface OpenApiParameter {
  name: string
  in: 'path' | 'query' | 'header'
  required: boolean
  schema: JsonSchema
  description?: string
}

export interface OpenApiOperation {
  operationId: string
  summary: string
  parameters?: OpenApiParameter[]
  requestBody?: { required: true; content: Record<string, { schema: JsonSchema }> }
  responses: Record<string, unknown>
  security: Record<string, string[]>[]
  /** The scope a personal token needs (plan 10 Task M9); absent: the panel's only. */
  'x-feedway-token-scope'?: string
}

export interface OpenApiDocument {
  openapi: '3.1.0'
  info: { title: string; version: string; description: string }
  paths: Record<string, Record<string, OpenApiOperation>>
  components: {
    schemas: Record<string, JsonSchema>
    responses: Record<string, unknown>
    securitySchemes: Record<string, unknown>
  }
}

function jsonSchema(schema: z.ZodType, io: 'input' | 'output'): JsonSchema {
  const generated = z.toJSONSchema(schema, { io }) as JsonSchema
  // the document declares its dialect once (OpenAPI 3.1 is JSON Schema 2020-12)
  delete generated['$schema']
  return generated
}

function parametersOf(schema: z.ZodType | undefined, where: 'path' | 'query'): OpenApiParameter[] {
  if (!(schema instanceof z.ZodObject)) return []
  return Object.entries(schema.shape as Record<string, z.ZodType>).map(([name, field]) => ({
    name,
    in: where,
    required: where === 'path' || !field.safeParse(undefined).success,
    schema: jsonSchema(field, 'input'),
  }))
}

const operationId = (route: ApiContract) =>
  [route.method.toLowerCase(), ...route.path.replace('/api/v1/', '').split(/[/.{}-]+/)]
    .filter(Boolean)
    .join('_')

function operation(route: ApiContract): OpenApiOperation {
  const parameters = [
    ...parametersOf(route.request.params, 'path'),
    ...parametersOf(route.request.query, 'query'),
    ...(route.binary
      ? [
          {
            name: 'Content-Digest',
            in: 'header' as const,
            required: true,
            schema: { type: 'string', pattern: '^sha-256=:[A-Za-z0-9+/]{43}=:$' },
            description: 'L’impronta sha-256 del corpo (RFC 9530), verificata dal server',
          },
        ]
      : []),
    ...(route.method === 'GET'
      ? []
      : [
          {
            name: 'X-App-Request',
            in: 'header' as const,
            // a script with a personal token sends none: only the panel's session needs it
            required: route.token === undefined,
            schema: { const: '1' },
            description:
              'Obbligatoria con la sessione del pannello su ogni richiesta che modifica, insieme a Origin del pannello; non serve con un token personale',
          },
        ]),
  ]
  return {
    operationId: operationId(route),
    summary: route.summary,
    ...(parameters.length > 0 && { parameters }),
    ...(route.request.body && {
      requestBody: {
        required: true as const,
        content: { 'application/json': { schema: jsonSchema(route.request.body, 'input') } },
      },
    }),
    ...(route.upload && {
      requestBody: {
        required: true as const,
        content: {
          'multipart/form-data': {
            schema: {
              type: 'object',
              required: ['file'],
              properties: {
                file: {
                  type: 'string',
                  contentMediaType: 'application/octet-stream',
                  maxLength: route.upload.maxBytes,
                },
              },
            },
          },
        },
      },
    }),
    ...(route.binary && {
      requestBody: {
        required: true as const,
        content: {
          'application/octet-stream': {
            schema: {
              type: 'string',
              contentMediaType: 'application/octet-stream',
              maxLength: route.binary.maxBytes,
            },
          },
        },
      },
    }),
    responses: {
      '200': {
        description: 'OK',
        content: route.download
          ? {
              [route.download.contentType]: {
                schema: { type: 'string', contentMediaType: route.download.contentType },
              },
            }
          : { 'application/json': { schema: jsonSchema(route.response, 'output') } },
      },
      ...(route.download && { '304': { description: 'Non modificato (If-None-Match)' } }),
      ...(route.download?.ranges && {
        '206': { description: 'Una parte del file (Range)' },
        '416': { description: 'La parte chiesta comincia oltre la fine del file' },
      }),
      default: { $ref: '#/components/responses/Error' },
    },
    security:
      route.auth === 'public'
        ? []
        : [{ session: [] }, ...(route.token ? [{ personalToken: [route.token] }] : [])],
    ...(route.token && { 'x-feedway-token-scope': route.token }),
  }
}

/** Generated from the contracts: what a client may rely on, and nothing about the server. */
export function openApiDocument(routes: readonly ApiContract[] = apiRoutes): OpenApiDocument {
  const paths: OpenApiDocument['paths'] = {}
  for (const route of routes)
    (paths[route.path] ??= {})[route.method.toLowerCase()] = operation(route)
  return {
    openapi: '3.1.0',
    // the contract version, not the app version: a version number only helps an attacker
    info: {
      title: 'Feedway API',
      version: '1',
      description:
        'Le API del pannello di Feedway. Script e automazioni (n8n, Make) le usano con un token personale: «Authorization: Bearer fwp_…», creato in «Impostazioni → I miei agenti». Il token agisce come la persona che l’ha creato, in una sola agenzia, con i permessi scelti e con le regole del pannello. Gli errori hanno un messaggio in italiano e l’ID della richiesta.',
    },
    paths,
    components: {
      schemas: { ApiErrorBody: jsonSchema(ApiErrorBody, 'output') },
      responses: {
        Error: {
          description: 'Errore, con un messaggio in italiano e l’ID della richiesta',
          content: {
            'application/json': { schema: { $ref: '#/components/schemas/ApiErrorBody' } },
          },
        },
      },
      securitySchemes: {
        session: { type: 'apiKey', in: 'cookie', name: '__Host-session' },
        personalToken: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'fwp_…',
          description:
            'Un token personale creato in «Impostazioni → I miei agenti». Vale per una persona in una sola agenzia, con i permessi scelti (read, drafts, schedule, publish): ogni operazione dice quale le serve in x-feedway-token-scope. Le operazioni senza questo schema si fanno solo dal pannello.',
        },
      },
    },
  }
}
