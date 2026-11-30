import type {
  Auth,
  AvatarDeps,
  AvatarProcessor,
  LogoDeps,
  PasswordHasher,
  ShareLinkDeps,
  Translate,
  UploadDeps,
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
