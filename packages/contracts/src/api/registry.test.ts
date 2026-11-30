import { describe, expect, test } from 'vitest'
import { z } from 'zod'
import { ApiErrorBody, FileResponse } from './define.js'
import { apiRoutes, openApiDocument } from './registry.js'

const templateParams = (path: string) => [...path.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

const shapeKeys = (schema: z.ZodType | undefined) =>
  schema instanceof z.ZodObject ? Object.keys(schema.shape).sort() : []

/** A z.strictObject rejects keys it does not know; a plain z.object would drop them silently. */
const isStrict = (schema: z.ZodType) =>
  schema instanceof z.ZodObject &&
  (schema
    .safeParse({ __unknown_key__: 1 })
    .error?.issues.some((i) => i.code === 'unrecognized_keys') ??
    false)

describe.each(apiRoutes.map((r) => [`${r.method} ${r.path}`, r] as const))('%s', (_, route) => {
  test('lives under /api/v1 and has a summary', () => {
    // lower case, except the names of path parameters (`{userId}`)
    expect(route.path).toMatch(/^\/api\/v1\/([a-z0-9/._-]|\{[a-zA-Z]+\})+$/)
    expect(route.summary.length).toBeGreaterThan(3)
  })

  test('declares exactly the parameters of its path', () => {
    expect(shapeKeys(route.request.params)).toEqual(templateParams(route.path))
  })

  test('an agency route is under /orgs/{org} and needs an active session, and only those', () => {
    const underOrg = route.path.startsWith('/api/v1/orgs/{org}/')
    expect(route.scope === 'organization').toBe(underOrg)
    if (underOrg) expect(route.auth).toBe('session')
  })

  test('a platform route is under /platform and needs an active session, and only those', () => {
    const underPlatform = route.path.startsWith('/api/v1/platform/')
    expect(route.scope === 'platform').toBe(underPlatform)
    if (underPlatform) expect(route.auth).toBe('session')
  })

  test('a personal route needs a session', () => {
    if (route.scope === 'personal') expect(route.auth).not.toBe('public')
  })

  test('bodies and queries reject unknown keys', () => {
    for (const schema of [route.request.body, route.request.query, route.request.params])
      if (schema) expect(isStrict(schema)).toBe(true)
  })

  test('only methods that change something have a body', () => {
    if (route.method === 'GET') {
      expect(route.request.body).toBeUndefined()
      expect(route.upload).toBeUndefined()
      expect(route.binary).toBeUndefined()
    }
  })

  test('an upload has no JSON body, a download answers a file and only from GET', () => {
    if (route.upload) expect(route.request.body).toBeUndefined()
    if (route.binary) expect(route.request.body ?? route.upload).toBeUndefined()
    expect(route.download === undefined || route.method === 'GET').toBe(true)
    expect(route.response === FileResponse).toBe(route.download !== undefined)
  })
})

test('method and path are unique', () => {
  const keys = apiRoutes.map((r) => `${r.method} ${r.path}`)
  expect(new Set(keys).size).toBe(keys.length)
})

test('the document is OpenAPI 3.1 with one operation per route and no app version', () => {
  const doc = openApiDocument()
  expect(doc.openapi).toBe('3.1.0')
  expect(doc).not.toHaveProperty('servers')
  const operations = Object.values(doc.paths).flatMap((p) => Object.keys(p))
  expect(operations).toHaveLength(apiRoutes.length)
  expect(JSON.stringify(doc)).not.toContain('"$schema"')
})

test('every operation documents its success and the shared error body', () => {
  const doc = openApiDocument()
  for (const item of Object.values(doc.paths))
    for (const op of Object.values(item)) {
      expect(op.responses).toHaveProperty('200')
      expect(op.responses).toHaveProperty('default')
    }
  expect(doc.components.schemas).toHaveProperty('ApiErrorBody')
})

test('mutations document the request header the CSRF check needs', () => {
  const doc = openApiDocument()
  for (const route of apiRoutes) {
    const op = doc.paths[route.path]?.[route.method.toLowerCase()]
    const headers = (op?.parameters ?? []).filter((p) => p.in === 'header').map((p) => p.name)
    expect(headers.includes('X-App-Request')).toBe(route.method !== 'GET')
  }
})

test('the error body has the documented shape', () => {
  expect(
    ApiErrorBody.parse({
      error: {
        code: 'VALIDATION',
        message: 'x',
        requestId: 'r',
        issues: [{ path: ['a'], message: 'm' }],
      },
    }),
  ).toBeTruthy()
})

describe('personal tokens (plan 10 Task M9)', () => {
  const tokenRoutes = apiRoutes.filter((r) => r.token !== undefined)

  test('open only agency routes with a session, and a read for every GET', () => {
    for (const route of tokenRoutes) {
      expect(route.scope).toBe('organization')
      expect(route.auth).toBe('session')
      if (route.method === 'GET') expect(route.token).toBe('read')
    }
  })

  test('reach the content only: never people, settings, integrations or the agents', () => {
    for (const route of tokenRoutes)
      expect(route.path).not.toMatch(
        /\/(members|invites|settings|integrations|connections|agents|branding|logo|privacy|ownership-transfer|share-links)\b/,
      )
  })

  test('the routes a token may call, with the scope each needs', () => {
    expect(tokenRoutes.map((r) => `${r.token ?? ''} ${r.method} ${r.path}`).sort()).toEqual(
      [
        'drafts DELETE /api/v1/orgs/{org}/plan/{itemId}',
        'drafts DELETE /api/v1/orgs/{org}/workspaces/{id}/uploads/{uploadId}',
        'drafts PATCH /api/v1/orgs/{org}/plan/{itemId}',
        'drafts PATCH /api/v1/orgs/{org}/workspaces/{id}/folders/{folderId}',
        'drafts PATCH /api/v1/orgs/{org}/workspaces/{id}/media/{mediaId}',
        'drafts PATCH /api/v1/orgs/{org}/workspaces/{id}/posts/{postId}',
        'drafts POST /api/v1/orgs/{org}/plan',
        'drafts POST /api/v1/orgs/{org}/plan/{itemId}/prepare',
        'drafts POST /api/v1/orgs/{org}/workspaces/{id}/folders',
        'drafts POST /api/v1/orgs/{org}/workspaces/{id}/posts',
        'drafts POST /api/v1/orgs/{org}/workspaces/{id}/posts/restore',
        'drafts POST /api/v1/orgs/{org}/workspaces/{id}/posts/{postId}/duplicate',
        'drafts POST /api/v1/orgs/{org}/workspaces/{id}/posts/{postId}/notes',
        'drafts POST /api/v1/orgs/{org}/workspaces/{id}/uploads',
        'drafts POST /api/v1/orgs/{org}/workspaces/{id}/uploads/{uploadId}/complete',
        'drafts PUT /api/v1/orgs/{org}/workspaces/{id}/uploads/{uploadId}/parts/{n}',
        'publish POST /api/v1/orgs/{org}/workspaces/{id}/posts/{postId}/destinations/{accountId}/retry',
        'publish POST /api/v1/orgs/{org}/workspaces/{id}/posts/{postId}/publish-now',
        'read GET /api/v1/orgs/{org}/agenda',
        'read GET /api/v1/orgs/{org}/agenda/clients',
        'read GET /api/v1/orgs/{org}/agenda/drafts',
        'read GET /api/v1/orgs/{org}/agenda/issues',
        'read GET /api/v1/orgs/{org}/audit-log',
        'read GET /api/v1/orgs/{org}/calendar',
        'read GET /api/v1/orgs/{org}/calendar/drafts',
        'read GET /api/v1/orgs/{org}/media',
        'read GET /api/v1/orgs/{org}/plan',
        'read GET /api/v1/orgs/{org}/workspaces',
        'read GET /api/v1/orgs/{org}/workspaces/{id}/account-groups',
        'read GET /api/v1/orgs/{org}/workspaces/{id}/bulk-imports/{importId}',
        'read GET /api/v1/orgs/{org}/workspaces/{id}/caption-templates',
        'read GET /api/v1/orgs/{org}/workspaces/{id}/folders',
        'read GET /api/v1/orgs/{org}/workspaces/{id}/free-slots',
        'read GET /api/v1/orgs/{org}/workspaces/{id}/labels',
        'read GET /api/v1/orgs/{org}/workspaces/{id}/media',
        'read GET /api/v1/orgs/{org}/workspaces/{id}/media/{mediaId}',
        'read GET /api/v1/orgs/{org}/workspaces/{id}/media/{mediaId}/file/{variant}',
        'read GET /api/v1/orgs/{org}/workspaces/{id}/next-free-slot',
        'read GET /api/v1/orgs/{org}/workspaces/{id}/posts',
        'read GET /api/v1/orgs/{org}/workspaces/{id}/posts/{postId}',
        'read GET /api/v1/orgs/{org}/workspaces/{id}/posts/{postId}/notes',
        'read GET /api/v1/orgs/{org}/workspaces/{id}/posts/{postId}/outcome',
        'read GET /api/v1/orgs/{org}/workspaces/{id}/posts/{postId}/plan',
        'read GET /api/v1/orgs/{org}/workspaces/{id}/profiles',
        'read GET /api/v1/orgs/{org}/workspaces/{id}/time-slots',
        'read GET /api/v1/orgs/{org}/workspaces/{id}/uploads',
        'read GET /api/v1/orgs/{org}/workspaces/{id}/uploads/{uploadId}',
        'read POST /api/v1/orgs/{org}/workspaces/{id}/post-checks',
        'schedule DELETE /api/v1/orgs/{org}/workspaces/{id}/posts/{postId}',
        'schedule POST /api/v1/orgs/{org}/workspaces/{id}/bulk-imports',
        'schedule POST /api/v1/orgs/{org}/workspaces/{id}/bulk-imports/{importId}/undo',
        'schedule POST /api/v1/orgs/{org}/workspaces/{id}/posts/trash',
        'schedule POST /api/v1/orgs/{org}/workspaces/{id}/posts/{postId}/cancel',
        'schedule POST /api/v1/orgs/{org}/workspaces/{id}/posts/{postId}/cancel-paused',
        'schedule POST /api/v1/orgs/{org}/workspaces/{id}/posts/{postId}/destinations/{accountId}/cancel',
        'schedule POST /api/v1/orgs/{org}/workspaces/{id}/posts/{postId}/resume',
        'schedule POST /api/v1/orgs/{org}/workspaces/{id}/posts/{postId}/schedule',
        'schedule POST /api/v1/orgs/{org}/workspaces/{id}/posts/{postId}/unschedule',
      ].sort(),
    )
  })

  test('the document says which scope each operation needs, and how a token is sent', () => {
    const doc = openApiDocument()
    for (const route of apiRoutes) {
      const op = doc.paths[route.path]?.[route.method.toLowerCase()]
      expect(op?.['x-feedway-token-scope']).toBe(route.token)
      const schemes = (op?.security ?? []).flatMap((s) => Object.keys(s))
      expect(schemes.includes('personalToken')).toBe(route.token !== undefined)
      const header = op?.parameters?.find((p) => p.name === 'X-App-Request')
      if (header) expect(header.required).toBe(route.token === undefined)
    }
    expect(doc.components.securitySchemes).toHaveProperty('personalToken.scheme', 'bearer')
  })
})
