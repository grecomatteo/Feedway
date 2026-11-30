/**
 * The OAuth 2.1 authorization server of the agents (plan 10 Task M2, ADR 026), as the use cases
 * see it. No Better Auth type crosses this port.
 */

/** What a client asks, read from the signed query that brought the person to the consent. */
export interface AgentAuthorizationRequest {
  clientId: string
  /** as the client declared it; the use case decides what the panel shows */
  clientName: string | null
  redirectUri: string
  /** the scopes asked, `offline_access` included */
  scopes: string[]
  /** the protected resource (RFC 8707), the address of `/mcp` */
  resource: string | null
}

export interface AgentAuthorizationServer {
  /** Whether the server is set up: without a public address the agents cannot connect. */
  readonly enabled: boolean
  /** The address of `/mcp` the tokens are for; null without a public address. */
  readonly resource: string | null
  /** The request behind a signed query, or null for one not signed by us, expired or unknown. */
  readRequest(oauthQuery: string): Promise<AgentAuthorizationRequest | null>
  /**
   * Ties the person's session to the agency, then gives or refuses the consent with the scopes
   * chosen (`offline_access` added when asked). Answers where to send the browser: the client's
   * address with the code, or with `access_denied`. A refusal names no agency (null). Two
   * consents of one session never overlap: the agency they carry is the session's.
   */
  consent(input: {
    headers: Headers
    sessionId: string
    userId: string
    organizationId: string | null
    oauthQuery: string
    accept: boolean
    scopes: readonly string[]
  }): Promise<{ redirectUrl: string }>
}

/**
 * An access token of an agent as the authorization server issued it, read back for the MCP
 * server (plan 10 Task M3, ADR 027): active, for this server's resource, of a client not
 * disabled, its session not ended. Who and which agency it names is checked again on the
 * connection, at every call.
 */
export interface AgentAccessToken {
  userId: string
  /** The agency chosen at the consent (the `org` claim of the introspection). */
  organizationId: string
  clientId: string
  /** As granted, `offline_access` included. */
  scopes: string[]
  expiresAt: Date
}

export interface AgentTokenVerifier {
  /** The token's grant, or null for one unknown, expired, revoked or for another resource. */
  verify(token: string): Promise<AgentAccessToken | null>
}
