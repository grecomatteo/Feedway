// Better Auth tables (shape from `@better-auth/cli generate` 1.7.10 with twoFactor + passkey,
// usePlural) adapted to our conventions, plus our personal data. The object keys are the model
// names the Drizzle adapter looks up with `usePlural: true`. No organization_id and no RLS here:
// these rows belong to a person, not to an agency.
import { PALETTES } from '@app/domain'
import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { bytea, citext, createdAt, inList, tz, updatedAt } from '../columns.js'

const userRef = () =>
  uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' })

export const AUTH_METHODS = [
  'activation',
  'password',
  'password_totp',
  'password_backup_code',
  'passkey',
] as const

export const DATA_EXPORT_STATUSES = ['pending', 'running', 'ready', 'failed', 'expired'] as const

export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey(),
    name: text('name').notNull(),
    email: citext('email').notNull().unique(),
    emailVerified: boolean('email_verified').default(false).notNull(),
    image: text('image'),
    twoFactorEnabled: boolean('two_factor_enabled').default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    // The 30-grapheme limit is a domain rule; this check is only a safety net.
    nickname: text('nickname'),
    avatarKey: text('avatar_key'),
    platformRole: text('platform_role'),
    status: text('status').default('active').notNull(),
    disabledAt: tz('disabled_at'),
    // Last platform reactivation: older "Non sono stato io" links stop working (Task 16).
    reactivatedAt: tz('reactivated_at'),
    // Set by "Non sono stato io": the platform reactivation then voids the password (Task 16).
    securityLockedAt: tz('security_locked_at'),
    theme: text('theme').default('system').notNull(),
    // the colour palette of the panel (packages/ui), chosen by the person
    palette: text('palette').default('feedway').notNull(),
    locale: text('locale').default('it').notNull(),
    // null: the organization's time zone, or TZ_DEFAULT
    timezone: text('timezone'),
    // No foreign key: organizations belong to another module.
    lastOrganizationId: uuid('last_organization_id'),
    lastLoginAt: tz('last_login_at'),
    anonymizedAt: tz('anonymized_at'),
  },
  (t) => [
    check('users_nickname_length', sql`char_length(${t.nickname}) <= 120`),
    check('users_platform_role', inList('platform_role', ['admin'])),
    check('users_status', inList('status', ['active', 'disabled'])),
    check('users_theme', inList('theme', ['light', 'dark', 'system'])),
    check('users_palette', inList('palette', PALETTES)),
  ],
)

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey(),
    expiresAt: tz('expires_at').notNull(),
    token: text('token').notNull().unique(),
    createdAt: createdAt(),
    updatedAt: tz('updated_at')
      .$onUpdate(() => new Date())
      .notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: userRef(),
    reauthenticatedAt: tz('reauthenticated_at'),
    authMethod: text('auth_method').default('password').notNull(),
    // The agency chosen on «Collega un agente», only while its consent is being given (plan 10
    // Task M2): the authorization server ties the consent and the tokens to it.
    agentOrganizationId: uuid('agent_organization_id'),
  },
  (t) => [
    index('sessions_user_id_idx').on(t.userId),
    index('sessions_expires_at_idx').on(t.expiresAt),
    check('sessions_auth_method', inList('auth_method', AUTH_METHODS)),
  ],
)

export const accounts = pgTable(
  'accounts',
  {
    id: uuid('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: userRef(),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: tz('access_token_expires_at'),
    refreshTokenExpiresAt: tz('refresh_token_expires_at'),
    scope: text('scope'),
    password: text('password'),
    createdAt: createdAt(),
    updatedAt: tz('updated_at')
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (t) => [index('accounts_user_id_idx').on(t.userId)],
)

export const verifications = pgTable(
  'verifications',
  {
    id: uuid('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: tz('expires_at').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('verifications_identifier_idx').on(t.identifier)],
)

export const twoFactors = pgTable(
  'two_factors',
  {
    id: uuid('id').primaryKey(),
    secret: text('secret').notNull(),
    backupCodes: text('backup_codes').notNull(),
    userId: userRef(),
    verified: boolean('verified').default(true),
    failedVerificationCount: integer('failed_verification_count').default(0),
    lockedUntil: tz('locked_until'),
  },
  (t) => [
    index('two_factors_secret_idx').on(t.secret),
    index('two_factors_user_id_idx').on(t.userId),
  ],
)

export const passkeys = pgTable(
  'passkeys',
  {
    id: uuid('id').primaryKey(),
    name: text('name'),
    publicKey: text('public_key').notNull(),
    userId: userRef(),
    credentialID: text('credential_id').notNull(),
    counter: integer('counter').notNull(),
    deviceType: text('device_type').notNull(),
    backedUp: boolean('backed_up').notNull(),
    transports: text('transports'),
    createdAt: tz('created_at'),
    aaguid: text('aaguid'),
  },
  (t) => [
    index('passkeys_user_id_idx').on(t.userId),
    index('passkeys_credential_id_idx').on(t.credentialID),
  ],
)

export const rateLimits = pgTable('rate_limits', {
  id: uuid('id').primaryKey(),
  key: text('key').notNull().unique(),
  count: integer('count').notNull(),
  lastRequest: bigint('last_request', { mode: 'number' }).notNull(),
})

export const knownDevices = pgTable(
  'known_devices',
  {
    userId: userRef(),
    deviceHash: bytea('device_hash').notNull(),
    firstSeenAt: tz('first_seen_at').defaultNow().notNull(),
    lastSeenAt: tz('last_seen_at').defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.deviceHash] })],
)

export const dataExports = pgTable(
  'data_exports',
  {
    id: uuid('id').primaryKey(),
    userId: userRef(),
    status: text('status').default('pending').notNull(),
    storageKey: text('storage_key'),
    expiresAt: tz('expires_at'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('data_exports_user_id_created_at_idx').on(t.userId, t.createdAt.desc()),
    check('data_exports_status', inList('status', DATA_EXPORT_STATUSES)),
  ],
)

// The OAuth 2.1 authorization server for agents (plan 10 Task M2, ADR 026): the tables of
// `@better-auth/oauth-provider` and `@better-auth/cimd` 1.7.28 (shape from `auth generate`),
// with our ids and times. Tokens are stored as hashes (`storeTokens: 'hashed'`). Like the rest
// of this file they belong to a person, not to an agency: no RLS. `reference_id` of consents
// and tokens is the agency the person chose; `agent_connections` (RLS) is what the panel shows.

const clientRef = () =>
  text('client_id')
    .notNull()
    .references(() => oauthClients.clientId, { onDelete: 'cascade' })
const agencyRef = () => uuid('reference_id')

export const oauthClients = pgTable(
  'oauth_clients',
  {
    id: uuid('id').primaryKey(),
    clientId: text('client_id').notNull().unique(),
    clientSecret: text('client_secret'),
    clientDiscoveryId: text('client_discovery_id'),
    disabled: boolean('disabled').default(false),
    skipConsent: boolean('skip_consent'),
    enableEndSession: boolean('enable_end_session'),
    subjectType: text('subject_type'),
    scopes: text('scopes').array(),
    clientCredentialsScopes: text('client_credentials_scopes').array().default([]),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    createdAt: tz('created_at'),
    updatedAt: tz('updated_at'),
    name: text('name'),
    uri: text('uri'),
    icon: text('icon'),
    contacts: text('contacts').array(),
    tos: text('tos'),
    policy: text('policy'),
    softwareId: text('software_id'),
    softwareVersion: text('software_version'),
    softwareStatement: text('software_statement'),
    redirectUris: text('redirect_uris').array().notNull(),
    postLogoutRedirectUris: text('post_logout_redirect_uris').array(),
    backchannelLogoutUri: text('backchannel_logout_uri'),
    backchannelLogoutSessionRequired: boolean('backchannel_logout_session_required'),
    tokenEndpointAuthMethod: text('token_endpoint_auth_method'),
    applicationType: text('application_type'),
    jwks: text('jwks'),
    jwksUri: text('jwks_uri'),
    grantTypes: text('grant_types').array(),
    responseTypes: text('response_types').array(),
    requirePKCE: boolean('require_pkce'),
    dpopBoundAccessTokens: boolean('dpop_bound_access_tokens').default(false),
    referenceId: text('reference_id'),
    metadata: jsonb('metadata'),
  },
  (t) => [index('oauth_clients_user_id_idx').on(t.userId)],
)

export const oauthResources = pgTable('oauth_resources', {
  id: uuid('id').primaryKey(),
  identifier: text('identifier').notNull().unique(),
  name: text('name').notNull(),
  accessTokenTtl: integer('access_token_ttl'),
  refreshTokenTtl: integer('refresh_token_ttl'),
  signingAlgorithm: text('signing_algorithm'),
  signingKeyId: text('signing_key_id'),
  allowedScopes: text('allowed_scopes').array(),
  customClaims: jsonb('custom_claims'),
  dpopBoundAccessTokensRequired: boolean('dpop_bound_access_tokens_required').default(false),
  disabled: boolean('disabled').default(false),
  createdAt: tz('created_at'),
  updatedAt: tz('updated_at'),
  policyVersion: integer('policy_version').default(1),
  metadata: jsonb('metadata'),
})

export const oauthClientResources = pgTable(
  'oauth_client_resources',
  {
    id: uuid('id').primaryKey(),
    clientId: clientRef(),
    resourceId: text('resource_id')
      .notNull()
      .references(() => oauthResources.identifier, { onDelete: 'cascade' }),
    metadata: jsonb('metadata'),
    createdAt: tz('created_at'),
  },
  (t) => [
    uniqueIndex('oauth_client_resources_client_resource_idx').on(t.clientId, t.resourceId),
    index('oauth_client_resources_resource_id_idx').on(t.resourceId),
  ],
)

export const oauthRefreshTokens = pgTable(
  'oauth_refresh_tokens',
  {
    id: uuid('id').primaryKey(),
    token: text('token').notNull().unique(),
    clientId: clientRef(),
    sessionId: uuid('session_id').references(() => sessions.id, { onDelete: 'set null' }),
    userId: userRef(),
    referenceId: agencyRef(),
    authorizationCodeId: text('authorization_code_id'),
    resources: text('resources').array(),
    requestedUserInfoClaims: text('requested_user_info_claims').array(),
    expiresAt: tz('expires_at').notNull(),
    createdAt: tz('created_at').notNull(),
    revoked: tz('revoked'),
    rotatedAt: tz('rotated_at'),
    rotationReplayResponse: text('rotation_replay_response'),
    rotationReplayExpiresAt: tz('rotation_replay_expires_at'),
    authTime: tz('auth_time'),
    confirmation: jsonb('confirmation'),
    scopes: text('scopes').array().notNull(),
  },
  (t) => [
    index('oauth_refresh_tokens_client_user_idx').on(t.clientId, t.userId, t.referenceId),
    index('oauth_refresh_tokens_session_id_idx').on(t.sessionId),
    index('oauth_refresh_tokens_user_id_idx').on(t.userId),
    index('oauth_refresh_tokens_authorization_code_id_idx').on(t.authorizationCodeId),
  ],
)

export const oauthAccessTokens = pgTable(
  'oauth_access_tokens',
  {
    id: uuid('id').primaryKey(),
    token: text('token').notNull().unique(),
    clientId: clientRef(),
    sessionId: uuid('session_id').references(() => sessions.id, { onDelete: 'set null' }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    referenceId: agencyRef(),
    authorizationCodeId: text('authorization_code_id'),
    resources: text('resources').array(),
    requestedUserInfoClaims: text('requested_user_info_claims').array(),
    refreshId: uuid('refresh_id').references(() => oauthRefreshTokens.id, {
      onDelete: 'cascade',
    }),
    expiresAt: tz('expires_at').notNull(),
    createdAt: tz('created_at').notNull(),
    revoked: tz('revoked'),
    confirmation: jsonb('confirmation'),
    scopes: text('scopes').array().notNull(),
  },
  (t) => [
    index('oauth_access_tokens_client_user_idx').on(t.clientId, t.userId, t.referenceId),
    index('oauth_access_tokens_session_id_idx').on(t.sessionId),
    index('oauth_access_tokens_user_id_idx').on(t.userId),
    index('oauth_access_tokens_authorization_code_id_idx').on(t.authorizationCodeId),
    index('oauth_access_tokens_refresh_id_idx').on(t.refreshId),
  ],
)

export const oauthConsents = pgTable(
  'oauth_consents',
  {
    id: uuid('id').primaryKey(),
    clientId: clientRef(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    referenceId: agencyRef(),
    resources: text('resources').array(),
    requestedUserInfoClaims: text('requested_user_info_claims').array(),
    scopes: text('scopes').array().notNull(),
    createdAt: tz('created_at').notNull(),
    updatedAt: tz('updated_at').notNull(),
  },
  (t) => [
    index('oauth_consents_client_user_idx').on(t.clientId, t.userId, t.referenceId),
    index('oauth_consents_user_id_idx').on(t.userId),
  ],
)

export const oauthClientAssertions = pgTable('oauth_client_assertions', {
  id: text('id').primaryKey(),
  expiresAt: tz('expires_at').notNull(),
})
