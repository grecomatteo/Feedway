import type {
  AgentAuthorizationServer,
  AgentsDeps,
  ApiTokensDeps,
  Auth,
  AvatarDeps,
  AvatarProcessor,
  LogoDeps,
  PasswordHasher,
  ShareLinkDeps,
  Translate,
  UploadDeps,
  UploadLinkDeps,
} from '@app/application'
import type { WebConfig } from '@app/config'
import type { Runtime } from '@app/infrastructure'

export interface Deps extends Runtime {
  config: WebConfig
  auth: Auth
  /** The panel's texts, for the emails the web writes itself (invites). */
  translate: Translate
  /** Profile photos: at most two at once in this process (memory), more wait or are refused. */
  avatars: AvatarProcessor
  /** argon2id, for the passwords of the client's links (plan 10 Task 4). */
  passwords: PasswordHasher
  /** The agents' authorization server (plan 10 Task M2): off without PUBLIC_URL. */
  agentAuthorization: AgentAuthorizationServer
  /** Its HTTP side, served on the public entry only; null without PUBLIC_URL. */
  oauth: OAuthHttp | null
}

export interface OAuthHttp {
  /** `/api/auth/oauth2/*` */
  handler(request: Request): Promise<Response>
  /** `/.well-known/oauth-authorization-server[/api/auth]` (RFC 8414) */
  metadata(request: Request): Promise<Response>
}

let deps: Deps | undefined
let ready: Promise<void> | undefined

/** Starts the one-time initialisation; requests wait for it through `depsReady`. */
export function initDeps(create: () => Promise<Deps>): Promise<void> {
  ready = create().then((value) => {
    deps = value
  })
  return ready
}

export async function depsReady(): Promise<void> {
  await ready
}

/** The dependencies once ready, else undefined: for code that runs before requests wait. */
export function depsIfReady(): Deps | undefined {
  return deps
}

export function useDeps(): Deps {
  if (!deps) throw new Error('dependencies not initialised')
  return deps
}

/** What the profile photo use cases need, from the process's dependencies. */
export function avatarDeps(): AvatarDeps {
  const deps = useDeps()
  return {
    uow: deps.uow,
    storage: deps.storage,
    avatars: deps.avatars,
    ids: deps.ids,
    panelUrl: deps.config.panelUrl,
  }
}

/** What the agency logo use cases need: the same image processor as the profile photo. */
export function logoDeps(): LogoDeps {
  const deps = useDeps()
  return {
    uow: deps.uow,
    storage: deps.storage,
    images: deps.avatars,
    ids: deps.ids,
    clock: deps.clock,
  }
}

/** The upload in pieces (plan 04 Task 9): the pieces on this machine's disk, the limits of config. */
export function uploadDeps(): UploadDeps {
  const deps = useDeps()
  return {
    uow: deps.uow,
    clock: deps.clock,
    ids: deps.ids,
    storage: deps.storage,
    uploadParts: deps.uploadParts,
    queue: deps.queue,
    logger: deps.logger,
    rateLimiter: deps.rateLimiter,
    limits: {
      maxVideoBytes: deps.config.media.maxVideoBytes,
      workspaceMaxBytes: deps.config.media.workspaceMaxBytes,
    },
  }
}

/** The client's links (plan 10 Task 4): the address they open on is PUBLIC_URL. */
export function shareLinkDeps(): ShareLinkDeps {
  const deps = useDeps()
  return {
    uow: deps.uow,
    clock: deps.clock,
    ids: deps.ids,
    tokens: deps.tokens,
    random: deps.random,
    passwords: deps.passwords,
    publicUrl: deps.config.publicUrl,
  }
}

/** «Chiedi file al cliente» (2.2.7): the page of an upload link, on PUBLIC_URL. */
export function uploadLinkDeps(): UploadLinkDeps {
  const deps = useDeps()
  const { media } = deps.config
  return {
    uow: deps.uow,
    clock: deps.clock,
    ids: deps.ids,
    tokens: deps.tokens,
    queue: deps.queue,
    publicUrl: deps.config.publicUrl,
    limits: {
      maxImageBytes: media.maxImageBytes,
      maxVideoBytes: media.maxVideoBytes,
      workspaceMaxBytes: media.workspaceMaxBytes,
    },
  }
}

/** The agents (plan 10 Task M2): consent, connections, the agency's rules. */
export function agentsDeps(): AgentsDeps {
  const deps = useDeps()
  return { uow: deps.uow, clock: deps.clock, ids: deps.ids, authorization: deps.agentAuthorization }
}

/** Personal tokens (plan 10 Task M9): made, listed and revoked in «Il mio account». */
export function apiTokensDeps(): ApiTokensDeps {
  const deps = useDeps()
  return { uow: deps.uow, clock: deps.clock, ids: deps.ids, tokens: deps.tokens }
}
