import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import {
  anonymizeUserByPlatform,
  createBootstrapLink,
  createMailSettings,
  createOrganization,
  disableUserEverywhere,
  enableUserEverywhere,
  findOrganizationBySlug,
  getPlatformMailSettings,
  listOrganizations,
  platformUserIdByEmail,
  reactivateOrganization,
  recoverUserAccess,
  replacePlatformMailSettings,
  checkEncryptionKeys,
  rotateEncryptionKey,
  sendPlatformTestEmail,
  setOrganizationLimits,
  setOrganizationModules,
  suspendOrganization,
  SYSTEM_PLATFORM_ACTOR,
  type EnableDeps,
  type Logger,
  type Mailer,
  type Storage,
  type IdentityVerificationMethod,
  type PlatformDeps,
  type PlatformMailSettings,
  type PlatformOrganization,
  type SmtpPort,
  userAnonymizedHandlers,
} from '@app/application'
import { ConfigError, loadConfig, type WorkerConfig } from '@app/config'
import {
  DomainError,
  TOGGLEABLE_MODULES,
  type LimitKey,
  type OrganizationLimits,
  type ToggleableModule,
} from '@app/domain'
import {
  createCredentialEraser,
  createDb,
  createIntegrationStore,
  createKeyRing,
  createLogger,
  createMailer,
  createPgBossQueue,
  createStorage,
  restoreLibrary,
  createTokenService,
  createTranslate,
  createUnitOfWork,
  systemClock,
  uuidV7Generator,
  type Db,
} from '@app/infrastructure'
import { loadItalianMessages } from './i18n.js'
import { readSecret, SecretInputError } from './read-secret.js'

/** What `set-modules` prints for each module: off, on. */
const MODULE_STATES: Record<ToggleableModule, readonly [string, string]> = {
  plan: ['piano editoriale spento', 'piano editoriale acceso'],
  insights: ['statistiche spente', 'statistiche accese'],
}

const EXIT_FAILED = 1
/** `check-encryption-keys`: the keys do not open the values (restore.sh tells it apart). */
const EXIT_KEYS_DIFFER = 3
const EXIT_USAGE = 64
const EXIT_SOFTWARE = 70
const EXIT_CONFIG = 78

const USAGE = [
  'Comandi:',
  '  bootstrap-link',
  '  create-organization --name "<nome>" --owner-email <email>',
  '  suspend-organization <slug>',
  '  reactivate-organization <slug>',
  '  set-limits <slug> [--workspaces N] [--social-accounts N] [--users N] [--storage-gb N] [--posts-per-day N]',
  '  set-limits <slug> --unlimited',
  '  set-modules <slug> [--plan on|off] [--insights on|off]   (piano editoriale, statistiche; accesi se non li spegni)',
  '  list-organizations',
  '  disable-user <email>',
  '  enable-user <email> [--verified-by telefono|di-persona|videochiamata]',
  '  recover-user <email> --verified-by telefono|di-persona|videochiamata',
  '      (chi non ha più modi per entrare: toglie password, passkey e 2FA e manda un link)',
  '  anonymize-user <email>',
  '  mail-settings show',
  '  mail-settings set --host <host> --port 465|587|2525 --username <utente> --from <email> [--security tls|starttls]',
  '      (la password solo da stdin; vuota: resta quella salvata)',
  '  mail-settings test <email>',
  '  rotate-encryption-key',
  '      (dopo una chiave nuova in app_encryption_keys: ricifra con quella le chiavi delle agenzie e i segreti della piattaforma)',
  '  check-encryption-keys [--database <nome>]',
  '      (controlla che le chiavi di app_encryption_key(s) aprano i dati cifrati; --database: una copia ripristinata a parte)',
  '  restore-library <cartella> [--copy-at <istante ISO>]',
  '      (rimette i file della copia nella libreria; la chiave privata di age solo da stdin)',
].join('\n')

export interface CliIo {
  /** The result: what a script reads. */
  out(line: string): void
  /** Messages for the person at the terminal. */
  err(line: string): void
  /**
   * A secret from stdin, never from argv or the environment: without echo on a terminal, the
   * whole input (one trailing newline removed) from a pipe. Only `mail-settings set` asks.
   */
  readSecret?(prompt: string): Promise<string>
}

class UsageError extends Error {}

const RESTORED_DATABASE = /^app_[a-z0-9_]{1,40}$/

const GIB = 1024 ** 3

/** CLI option → limit key; `storage-gb` is converted to bytes. */
const LIMIT_OPTIONS: Readonly<Record<string, LimitKey>> = {
  workspaces: 'workspaces',
  'social-accounts': 'social_accounts',
  users: 'users',
  'storage-gb': 'storage_bytes',
  'posts-per-day': 'posts_per_day',
}

const LIMIT_KEY_OF: ReadonlyMap<string, LimitKey> = new Map(Object.entries(LIMIT_OPTIONS))

type Command =
  | { name: 'bootstrap-link' }
  | { name: 'create-organization'; organizationName: string; ownerEmail: string }
  | { name: 'suspend-organization' | 'reactivate-organization'; slug: string }
  | { name: 'set-limits'; slug: string; limits: OrganizationLimits }
  | { name: 'set-modules'; slug: string; modules: Partial<Record<ToggleableModule, boolean>> }
  | { name: 'list-organizations' }
  | { name: 'disable-user' | 'anonymize-user'; email: string }
  | { name: 'enable-user'; email: string; verifiedBy: IdentityVerificationMethod | null }
  | { name: 'recover-user'; email: string; verifiedBy: IdentityVerificationMethod }
  | { name: 'mail-settings-show' }
  | {
      name: 'mail-settings-set'
      host: string
      port: SmtpPort
      security: 'tls' | 'starttls' | undefined
      username: string
      from: string
    }
  | { name: 'mail-settings-test'; to: string }
  | { name: 'restore-library'; folder: string; copyAt: Date | null }
  | { name: 'rotate-encryption-key' }
  | { name: 'check-encryption-keys'; database: string | null }

/** `--verified-by`: how the identity was checked, from a fixed list (never free text). */
const VERIFIED_BY: ReadonlyMap<string, IdentityVerificationMethod> = new Map([
  ['telefono', 'phone_known_number'],
  ['di-persona', 'in_person'],
  ['videochiamata', 'video_call'],
])
const VERIFIED_BY_USAGE = '--verified-by telefono|di-persona|videochiamata'

const SMTP_PORT_OF: ReadonlyMap<string, SmtpPort> = new Map([
  ['465', 465],
  ['587', 587],
  ['2525', 2525],
])

// a secret on the command line ends up in the shell history and in `ps`
const SECRET_OPTION = /^--?(password|pass|secret|pwd)(=|$)/i

function wholeNumber(option: string, raw: string): number {
  if (!/^\d+$/.test(raw)) throw new UsageError(`--${option} vuole un numero intero da 0 in su`)
  const value = Number(raw) * (option === 'storage-gb' ? GIB : 1)
  if (!Number.isSafeInteger(value)) throw new UsageError(`--${option}: numero troppo grande`)
  return value
}

/** Strict: an unknown option, a missing value or an extra argument is a usage error. */
function parseCommand(args: readonly string[]): Command {
  const [name, ...rest] = args
  const parse = (
    options: Record<string, { type: 'string' } | { type: 'boolean' }>,
    positionals: number,
  ) => {
    let parsed
    try {
      parsed = parseArgs({ args: rest, options, allowPositionals: true, strict: true })
    } catch (error) {
      throw new UsageError(error instanceof Error ? error.message : String(error))
    }
    if (parsed.positionals.length !== positionals)
      throw new UsageError(`'${name ?? ''}' vuole ${String(positionals)} argomenti`)
    return {
      values: parsed.values as Record<string, string | boolean | undefined>,
      positionals: parsed.positionals,
    }
  }
  const one = () => parse({}, 1).positionals[0] ?? ''
  // slugs are lowercase: a copied ' Agenzia-Rossi ' still finds the agency
  const slugOf = (raw: string) => raw.trim().toLowerCase()
  switch (name) {
    case 'restore-library': {
      const { values, positionals } = parse({ 'copy-at': { type: 'string' } }, 1)
      const folder = positionals[0] ?? ''
      if (!folder.startsWith('/'))
        throw new UsageError('restore-library vuole un percorso assoluto')
      const raw = values['copy-at']
      const copyAt = typeof raw === 'string' ? new Date(raw) : null
      if (copyAt !== null && Number.isNaN(copyAt.getTime()))
        throw new UsageError('--copy-at vuole un istante ISO (2026-12-01T02:10:00Z)')
      return { name, folder, copyAt }
    }
    case 'check-encryption-keys': {
      const { values } = parse({ database: { type: 'string' } }, 0)
      const database = typeof values.database === 'string' ? values.database : null
      // only the scripts' own databases next to `app` (restore.sh, restore-check.sh)
      if (database !== null && !RESTORED_DATABASE.test(database))
        throw new UsageError('--database vuole il nome di un database di ripristino (app_…)')
      return { name, database }
    }
    case 'bootstrap-link':
    case 'list-organizations':
    case 'rotate-encryption-key':
      parse({}, 0)
      return { name }
    case 'create-organization': {
      const { values } = parse({ name: { type: 'string' }, 'owner-email': { type: 'string' } }, 0)
      const organizationName = values.name
      const ownerEmail = values['owner-email']
      if (typeof organizationName !== 'string' || typeof ownerEmail !== 'string')
        throw new UsageError('Servono --name e --owner-email')
      return { name, organizationName, ownerEmail }
    }
    case 'suspend-organization':
    case 'reactivate-organization':
      return { name, slug: slugOf(one()) }
    case 'set-limits': {
      const options = {
        ...Object.fromEntries(
          Object.keys(LIMIT_OPTIONS).map((o) => [o, { type: 'string' as const }]),
        ),
        unlimited: { type: 'boolean' as const },
      }
      const { values, positionals } = parse(options, 1)
      const { unlimited, ...given } = values
      // parseArgs (strict) returns only the options declared above
      const limits: OrganizationLimits = Object.fromEntries(
        Object.entries(given).flatMap(([option, raw]) => {
          const key = LIMIT_KEY_OF.get(option)
          return key === undefined || typeof raw !== 'string'
            ? []
            : [[key, wholeNumber(option, raw)]]
        }),
      )
      // an empty command must not silently lift every limit: that takes --unlimited
      if (unlimited === true && Object.keys(limits).length > 0)
        throw new UsageError('--unlimited non va insieme ad altri limiti')
      if (unlimited !== true && Object.keys(limits).length === 0)
        throw new UsageError('Indica almeno un limite, oppure --unlimited per toglierli tutti')
      return { name, slug: slugOf(positionals[0] ?? ''), limits }
    }
    case 'set-modules': {
      const { values, positionals } = parse(
        { plan: { type: 'string' }, insights: { type: 'string' } },
        1,
      )
      const modules: Partial<Record<ToggleableModule, boolean>> = {}
      for (const module of TOGGLEABLE_MODULES) {
        const value = values[module]
        if (value === undefined) continue
        if (value !== 'on' && value !== 'off')
          throw new UsageError(`Indica --${module} on oppure --${module} off`)
        modules[module] = value === 'on'
      }
      if (Object.keys(modules).length === 0)
        throw new UsageError('Indica --plan on|off oppure --insights on|off')
      return { name, slug: slugOf(positionals[0] ?? ''), modules }
    }
    case 'disable-user':
    case 'anonymize-user':
      return { name, email: one() }
    case 'enable-user': {
      const { values, positionals } = parse({ 'verified-by': { type: 'string' } }, 1)
      const raw = values['verified-by']
      const verifiedBy = typeof raw === 'string' ? VERIFIED_BY.get(raw) : null
      if (verifiedBy === undefined) throw new UsageError(`Valori ammessi: ${VERIFIED_BY_USAGE}`)
      return { name, email: positionals[0] ?? '', verifiedBy }
    }
    case 'recover-user': {
      const { values, positionals } = parse({ 'verified-by': { type: 'string' } }, 1)
      const raw = values['verified-by']
      const verifiedBy = typeof raw === 'string' ? VERIFIED_BY.get(raw) : undefined
      // always required: the person asking may not be the account's owner
      if (verifiedBy === undefined)
        throw new UsageError(
          `Verifica prima l'identità su un canale indipendente, poi: ${VERIFIED_BY_USAGE}`,
        )
      return { name, email: positionals[0] ?? '', verifiedBy }
    }
    case 'mail-settings':
      return parseMailSettings(rest)
    default:
      throw new UsageError(`Comando sconosciuto: '${name ?? ''}'.`)
  }
}

function parseMailSettings(args: readonly string[]): Command {
  if (args.some((a) => SECRET_OPTION.test(a)))
    throw new UsageError('La password non si passa come opzione: il comando la legge da stdin.')
  const [sub, ...rest] = args
  let parsed
  try {
    parsed = parseArgs({
      args: rest,
      options: {
        host: { type: 'string' },
        port: { type: 'string' },
        security: { type: 'string' },
        username: { type: 'string' },
        from: { type: 'string' },
      },
      allowPositionals: true,
      strict: true,
    })
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error))
  }
  const { values, positionals } = parsed
  const given = Object.keys(values).length
  switch (sub) {
    case 'show':
      if (given > 0 || positionals.length > 0) throw new UsageError("'show' non vuole argomenti")
      return { name: 'mail-settings-show' }
    case 'test':
      if (given > 0 || positionals.length !== 1)
        throw new UsageError("'test' vuole solo l'indirizzo a cui mandare la prova")
      return { name: 'mail-settings-test', to: positionals[0] ?? '' }
    case 'set': {
      if (positionals.length > 0) throw new UsageError("'set' vuole solo opzioni")
      const { host, port, security, username, from } = values
      if (host === undefined || port === undefined || username === undefined || from === undefined)
        throw new UsageError('Servono --host, --port, --username e --from')
      const smtpPort = SMTP_PORT_OF.get(port)
      if (smtpPort === undefined) throw new UsageError('--port vuole 465, 587 o 2525')
      if (security !== undefined && security !== 'tls' && security !== 'starttls')
        throw new UsageError('--security vuole tls o starttls')
      return { name: 'mail-settings-set', host, port: smtpPort, security, username, from }
    }
    default:
      throw new UsageError("Usa 'mail-settings show', 'mail-settings set' o 'mail-settings test'")
  }
}

const DISABLE_MESSAGE: ReadonlyMap<string, string> = new Map([
  ['disabled', 'Account disattivato su tutte le agenzie, sessioni chiuse'],
  ['already_disabled', 'Account già disattivato: nessun cambiamento'],
  ['anonymized', 'Account anonimizzato: nessun cambiamento'],
])

const ENABLE_MESSAGE: ReadonlyMap<string, string> = new Map([
  ['enabled', 'Account riattivato: i link "Non sono stato io" precedenti non valgono più'],
  ['already_active', 'Account già attivo: nessun cambiamento'],
  [
    'recovery_reissued',
    'Account già attivo con un recupero in sospeso: il link precedente non vale più, ne è stato emesso uno nuovo',
  ],
])

/** The SQLSTATE or system code of a failure, never its message: drizzle puts the query parameters there. */
function failureCode(error: unknown): string | null {
  for (let e: unknown = error; e instanceof Error; e = e.cause) {
    const code = (e as { code?: unknown }).code
    if (typeof code === 'string' && /^[A-Z0-9_]{1,32}$/.test(code)) return code
  }
  return null
}

const STATUS_LABEL = { active: 'attiva', suspended: 'sospesa' } as const

const ofLimit = (limit: number | undefined) => (limit === undefined ? 'illimitati' : String(limit))

/** One line per agency: slug, status, usage against limits. */
function describeOrganization(o: PlatformOrganization): string {
  const storage = o.limits.storage_bytes
  return [
    o.slug,
    STATUS_LABEL[o.status],
    `utenti ${String(o.usage.users)}/${ofLimit(o.limits.users)}`,
    `spazi ${String(o.usage.workspaces)}/${ofLimit(o.limits.workspaces)}`,
    `account social max ${ofLimit(o.limits.social_accounts)}`,
    `spazio su disco max ${storage === undefined ? 'illimitato' : `${String(storage / GIB)} GB`}`,
    `post al giorno max ${ofLimit(o.limits.posts_per_day)}`,
  ].join('\t')
}

const RECOVERY_SENT =
  "Link per la nuova password inviato all'indirizzo dell'account, valido 30 minuti"

/** Only `enable-user` and `recover-user` send jobs: the queue connects for them alone. */
async function enableUser(
  command: Extract<Command, { name: 'enable-user' }>,
  config: WorkerConfig,
  deps: PlatformDeps,
  mailer: Mailer,
  io: CliIo,
  logger: Logger,
): Promise<void> {
  const system = SYSTEM_PLATFORM_ACTOR
  const userId = await platformUserIdByEmail(deps, system, command.email)
  const queue = await createPgBossQueue({ url: config.databaseUrl, logger, role: 'producer' })
  try {
    const enableDeps: EnableDeps = {
      ...deps,
      queue,
      mailer,
    }
    let result
    try {
      result = await enableUserEverywhere(
        enableDeps,
        system,
        userId,
        command.verifiedBy === null ? {} : { identityVerification: { method: command.verifiedBy } },
      )
    } catch (error) {
      if (
        error instanceof DomainError &&
        error.code === 'VALIDATION' &&
        command.verifiedBy === null
      )
        io.err(`Rilancia il comando con ${VERIFIED_BY_USAGE}.`)
      throw error
    }
    io.out(ENABLE_MESSAGE.get(result.status) ?? result.status)
    const recovery = result.recovery
    if (recovery === null) return
    if (recovery.channel === 'email') {
      io.out(RECOVERY_SENT)
      io.err(
        'L’account era stato bloccato con "Non sono stato io": la vecchia password, le passkey ' +
          'e la verifica in due passaggi non valgono più. Il link vale 30 minuti e una sola ' +
          "volta: se non arriva o scade, rilancia il comando dopo aver verificato di nuovo l'identità.",
      )
      return
    }
    // email is not configured: whoever runs the CLI controls the server anyway
    io.out(recovery.url)
    io.err(
      'L’account era stato bloccato con "Non sono stato io": la vecchia password, le passkey e ' +
        'la verifica in due passaggi non valgono più. L’email non è configurata, quindi il link ' +
        'per sceglierne una nuova è qui sopra: consegnalo solo sul canale con cui hai ' +
        "verificato l'identità, vale 30 minuti.",
    )
  } finally {
    await queue.stop({ graceful: true, timeoutMs: 5000 })
  }
}

/** `recover-user`: like `enable-user` after a lock, for an active account with no way in. */
async function recoverUser(
  command: Extract<Command, { name: 'recover-user' }>,
  config: WorkerConfig,
  deps: PlatformDeps,
  mailer: Mailer,
  io: CliIo,
  logger: Logger,
): Promise<void> {
  const system = SYSTEM_PLATFORM_ACTOR
  const userId = await platformUserIdByEmail(deps, system, command.email)
  const queue = await createPgBossQueue({ url: config.databaseUrl, logger, role: 'producer' })
  try {
    const { recovery } = await recoverUserAccess({ ...deps, queue, mailer }, system, userId, {
      identityVerification: { method: command.verifiedBy },
    })
    io.out('Accesso azzerato: password, passkey, app di autenticazione e sessioni non valgono più')
    if (recovery.channel === 'email') {
      io.out(RECOVERY_SENT)
      io.err(
        'Il link vale 30 minuti e una sola volta: se non arriva o scade, rilancia il comando ' +
          "dopo aver verificato di nuovo l'identità. Chi deve avere la verifica in due passaggi " +
          'la configura di nuovo al primo accesso.',
      )
      return
    }
    io.out(recovery.url)
    io.err(
      "L'email non è configurata, quindi il link per scegliere la nuova password è qui sopra: " +
        "consegnalo solo sul canale con cui hai verificato l'identità, vale 30 minuti.",
    )
  } finally {
    await queue.stop({ graceful: true, timeoutMs: 5000 })
  }
}

const SECURITY_LABEL = { tls: 'TLS', starttls: 'STARTTLS' } as const

/** One `name<TAB>value` line per field; the password only as set, never its value. */
function describeMailSettings(view: PlatformMailSettings): string[] {
  return [
    `host\t${view.host}`,
    `porta\t${String(view.port)}`,
    `sicurezza\t${SECURITY_LABEL[view.security]}`,
    `utente\t${view.username}`,
    `mittente\t${view.from}`,
    'password\timpostata',
    `verificata\t${view.verifiedAt === null ? 'no' : view.verifiedAt.toISOString()}`,
    `aggiornata\t${view.updatedAt.toISOString()}`,
  ]
}

const TEST_FAILURE: Readonly<Record<string, string>> = {
  not_configured: 'l’email di sistema non è impostata: usa prima mail-settings set',
  invalid_config: 'impostazioni non utilizzabili (host, porta, mittente o destinatario)',
  blocked_destination: 'l’host porta a un indirizzo interno o riservato: non ci colleghiamo',
  dns: 'il nome dell’host non si risolve',
  timeout: 'il server non ha risposto in tempo',
  tls: 'TLS non disponibile o certificato non valido',
  auth: 'utente o password rifiutati dal server',
  connection: 'collegamento non riuscito',
  rejected: 'il server ha rifiutato il messaggio',
  unexpected: 'errore inatteso',
}

async function mailSettings(
  command: Extract<Command, { name: `mail-settings-${string}` }>,
  config: WorkerConfig,
  deps: PlatformDeps,
  mailer: Mailer,
  io: CliIo,
  logger: Logger,
): Promise<number> {
  const system = SYSTEM_PLATFORM_ACTOR
  const integrations = createIntegrationStore({ keyRing: deps.keyRing })
  switch (command.name) {
    case 'mail-settings-show': {
      const view = await getPlatformMailSettings({ uow: deps.uow, integrations }, system)
      if (view === null) io.err('Email di sistema non impostata: usa mail-settings set')
      else for (const line of describeMailSettings(view)) io.out(line)
      return 0
    }
    case 'mail-settings-set': {
      if (io.readSecret === undefined) throw new Error('no stdin reader for the secret')
      const typed = await io.readSecret('Password SMTP (vuota: resta quella salvata): ')
      const view = await replacePlatformMailSettings(
        { uow: deps.uow, integrations, clock: deps.clock },
        system,
        {
          host: command.host,
          port: command.port,
          ...(command.security !== undefined && { security: command.security }),
          username: command.username,
          from: command.from,
          ...(typed.length > 0 && { secret: typed }),
        },
      )
      for (const line of describeMailSettings(view)) io.out(line)
      io.err('Salvate. Manda una prova con: mail-settings test <email>')
      return 0
    }
    case 'mail-settings-test': {
      const result = await sendPlatformTestEmail(
        {
          uow: deps.uow,
          integrations,
          clock: deps.clock,
          // the CLI is not limited: whoever runs it already controls the server
          rateLimiter: { hit: () => Promise.resolve({ allowed: true, retryAfterMs: 0 }) },
          mailer,
          translate: createTranslate(loadItalianMessages()),
          logger,
          panelUrl: config.panelUrl,
          productName: 'Feedway',
        },
        system,
        command.to,
      )
      if (result.ok) {
        io.out('Email di prova inviata: impostazioni verificate')
        return 0
      }
      io.out(`Email di prova non riuscita: ${TEST_FAILURE[result.kind] ?? result.kind}`)
      if (result.response !== null) io.err(`Risposta del server: ${result.response}`)
      return EXIT_FAILED
    }
  }
}

async function execute(
  command: Command,
  config: WorkerConfig,
  deps: PlatformDeps,
  mailer: Mailer,
  io: CliIo,
  logger: Logger,
  db: Db,
): Promise<number | undefined> {
  const system = SYSTEM_PLATFORM_ACTOR
  switch (command.name) {
    case 'mail-settings-show':
    case 'mail-settings-set':
    case 'mail-settings-test':
      return mailSettings(command, config, deps, mailer, io, logger)
    case 'bootstrap-link': {
      const { url } = await createBootstrapLink({
        ...deps,
        config: {
          bootstrapOwnerEmail: config.bootstrapOwnerEmail,
          bootstrapOrganizationName: config.bootstrapOrganizationName,
          require2fa: config.require2fa,
          panelUrl: config.panelUrl.toString(),
        },
      })
      io.out(url)
      return
    }
    case 'create-organization': {
      const r = await createOrganization(deps, system, {
        name: command.organizationName,
        ownerEmail: command.ownerEmail,
      })
      io.out(r.slug)
      if (r.ownerActivationUrl === null)
        io.err('L’Owner ha già un account: trova l’agenzia nel selettore delle agenzie.')
      else {
        io.out(r.ownerActivationUrl)
        io.err('Manda il link all’Owner: vale un’ora.')
      }
      return
    }
    case 'suspend-organization':
    case 'reactivate-organization': {
      const { id, slug } = await findOrganizationBySlug(deps, system, command.slug)
      const suspend = command.name === 'suspend-organization'
      await (suspend ? suspendOrganization : reactivateOrganization)(deps, system, id)
      io.out(`Agenzia ${slug} ${suspend ? 'sospesa' : 'riattivata'}`)
      return
    }
    case 'set-limits': {
      const { id } = await findOrganizationBySlug(deps, system, command.slug)
      await setOrganizationLimits(deps, system, id, command.limits)
      io.out(describeOrganization(await findOrganizationBySlug(deps, system, command.slug)))
      return
    }
    case 'set-modules': {
      const { id, slug } = await findOrganizationBySlug(deps, system, command.slug)
      await setOrganizationModules(deps, system, id, command.modules)
      for (const [module, on] of Object.entries(command.modules))
        io.out(`Agenzia ${slug}: ${MODULE_STATES[module as ToggleableModule][on ? 1 : 0]}`)
      return
    }
    case 'list-organizations':
      for (const o of await listOrganizations(deps, system)) io.out(describeOrganization(o))
      return
    case 'disable-user': {
      const userId = await platformUserIdByEmail(deps, system, command.email)
      const result = await disableUserEverywhere(deps, system, userId)
      io.out(DISABLE_MESSAGE.get(result) ?? result)
      return
    }
    case 'enable-user':
      await enableUser(command, config, deps, mailer, io, logger)
      return
    case 'recover-user':
      await recoverUser(command, config, deps, mailer, io, logger)
      return
    case 'restore-library':
      return restoreLibraryCommand(command, createStorage(config), io)
    case 'rotate-encryption-key':
      return rotateEncryptionKeyCommand(deps, io)
    case 'check-encryption-keys':
      return checkEncryptionKeysCommand(deps, io)
    case 'anonymize-user': {
      const userId = await platformUserIdByEmail(deps, system, command.email)
      const result = await anonymizeUserByPlatform(
        {
          uow: deps.uow,
          clock: deps.clock,
          auth: { deleteAllCredentials: createCredentialEraser({ db }) },
          storage: createStorage(config),
          logger,
          onUserAnonymized: userAnonymizedHandlers(),
        },
        system,
        userId,
      )
      io.out(ANONYMIZE_MESSAGE.get(result) ?? result)
      return
    }
  }
}

/** `rotate-encryption-key` (D-35): `docs/runbooks/rotazione-segreti.md` says when. */
async function rotateEncryptionKeyCommand(deps: PlatformDeps, io: CliIo): Promise<number> {
  const report = await rotateEncryptionKey(
    { ...deps, integrations: createIntegrationStore({ keyRing: deps.keyRing }) },
    SYSTEM_PLATFORM_ACTOR,
    (done, total) => {
      if (done % 50 === 0 && done < total) io.err(`${String(done)} agenzie su ${String(total)}…`)
    },
  )
  io.out(`Chiave in uso: versione ${String(report.version)}`)
  io.out(`Chiavi delle agenzie ricifrate: ${String(report.organizationKeys)}`)
  io.out(`Segreti della piattaforma ricifrati: ${String(report.platformSecrets)}`)
  const unreadable = [
    ...report.unreadableOrganizations.map((id) => `agenzia ${id}`),
    ...report.unreadablePlatformSecrets.map((kind) => `segreto della piattaforma ${kind}`),
  ]
  if (unreadable.length > 0) {
    io.err(
      'Nessuna delle chiavi elencate apre questi valori, rimasti come erano: ' +
        `${unreadable.join(', ')}. Non togliere le versioni vecchie finché non li hai sistemati.`,
    )
    return EXIT_FAILED
  }
  io.err(
    'Fatto: tutto è cifrato con la versione in uso. Ora puoi togliere le versioni vecchie da ' +
      'app_encryption_keys (docs/runbooks/rotazione-segreti.md).',
  )
  return 0
}

/**
 * `check-encryption-keys`: the keys of secrets/ open every sealed value of the database, or of a
 * copy restored next to it. `scripts/restore.sh` asks it before replacing anything, so a server
 * with other keys (a new VPS, a copy from before a rotation) stops there and not after.
 */
async function checkEncryptionKeysCommand(deps: PlatformDeps, io: CliIo): Promise<number> {
  const check = await checkEncryptionKeys({
    ...deps,
    integrations: createIntegrationStore({ keyRing: deps.keyRing }),
  })
  // the ids come from a copy that may not be ours: nothing but the characters of an id
  const unreadable = [
    ...check.unreadableOrganizations.map((id) => `agenzia ${id.replace(/[^0-9a-f-]/gi, '')}`),
    ...check.unreadablePlatformSecrets.map((kind) => `segreto della piattaforma ${kind}`),
  ]
  if (unreadable.length > 0) {
    io.err(
      `Le chiavi di app_encryption_key e app_encryption_keys non aprono: ${unreadable.join(', ')}.`,
    )
    return EXIT_KEYS_DIFFER
  }
  io.out('Le chiavi aprono tutti i dati cifrati.')
  return 0
}

const AGE_IDENTITY = /^AGE-SECRET-KEY-1[0-9A-Z]{58}$/

/** The library's copy back in the storage (plan 11 Task 2): `scripts/restore.sh` runs it. */
async function restoreLibraryCommand(
  command: { folder: string; copyAt: Date | null },
  storage: Storage,
  io: CliIo,
): Promise<number> {
  if (io.readSecret === undefined) throw new Error('no stdin reader for the key')
  // the key file of age-keygen has comments: only its key line counts
  const typed = await io.readSecret('Chiave privata di age (AGE-SECRET-KEY-1…): ')
  const identity = typed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.startsWith('AGE-SECRET-KEY-1'))
  if (identity === undefined || !AGE_IDENTITY.test(identity)) {
    io.err('Non è una chiave privata di age (AGE-SECRET-KEY-1…).')
    return EXIT_FAILED
  }
  let report
  try {
    report = await restoreLibrary({
      storage,
      libraryDir: command.folder,
      identity,
      copyAt: command.copyAt,
      onFile: (done, total) => {
        if (done % 500 === 0) io.err(`${String(done)} file su ${String(total)}…`)
      },
    })
  } catch (error) {
    // the copy's folder, not the database: say what is wrong with it
    io.err(
      `Copia della libreria non leggibile: ${error instanceof Error ? error.message : 'errore'}`,
    )
    return EXIT_FAILED
  }
  io.out(
    `File rimessi: ${String(report.files)} (${String(report.bytes)} byte); già presenti: ${String(report.skipped)}; non riusciti: ${String(report.failed.length)}`,
  )
  for (const f of report.failed.slice(0, 20)) io.err(`  ${f.key}: ${f.reason}`)
  return report.failed.length === 0 ? 0 : EXIT_FAILED
}

const ANONYMIZE_MESSAGE: ReadonlyMap<string, string> = new Map([
  [
    'anonymized',
    'Account anonimizzato: accessi, foto e dispositivi cancellati, storico come "Utente rimosso"',
  ],
  ['already_anonymized', 'Account già anonimizzato'],
])

/** The same connection, to another database of the server when the command names one. */
function databaseUrlFor(command: Command, url: string): string {
  if (command.name !== 'check-encryption-keys' || command.database === null) return url
  const other = new URL(url)
  other.pathname = `/${command.database}`
  return other.toString()
}

/** Platform commands run in the image: `docker compose run --rm worker cli <command>`. */
export async function runCli(
  args: readonly string[],
  env: Record<string, string | undefined>,
  io: CliIo,
): Promise<number> {
  let command: Command
  try {
    command = parseCommand(args)
  } catch (error) {
    if (!(error instanceof UsageError)) throw error
    io.err(`${error.message}\n${USAGE}`)
    return EXIT_USAGE
  }

  let config
  try {
    config = loadConfig('worker', env)
  } catch (error) {
    if (error instanceof ConfigError) {
      io.err(error.message)
      return EXIT_CONFIG
    }
    throw error
  }

  // warnings only, on stderr: stdout carries the results and nothing else
  const logger = createLogger({ service: 'cli', level: 'warn', destination: process.stderr })
  const handle = createDb(databaseUrlFor(command, config.databaseUrl), {
    max: 1,
    applicationName: 'cli',
  })
  try {
    const keyRing = createKeyRing({ platformKey: config.encryptionKeys, clock: systemClock })
    const ids = uuidV7Generator
    const uow = createUnitOfWork({ db: handle.db, ids, logger })
    const settings = createMailSettings({ uow, integrations: createIntegrationStore({ keyRing }) })
    const exitCode = await execute(
      command,
      config,
      {
        uow,
        clock: systemClock,
        ids,
        tokens: createTokenService(),
        keyRing,
        config: { panelUrl: config.panelUrl.toString() },
      },
      createMailer(config.nodeEnv, { ids, logger, settings, panelUrl: config.panelUrl }),
      io,
      logger,
      handle.db,
    )
    return exitCode ?? 0
  } catch (error) {
    if (error instanceof DomainError || error instanceof SecretInputError) {
      io.err(error.message)
      return EXIT_FAILED
    }
    // not the person's mistake (database down, migrations missing): its own code for scripts.
    // Only the error code: the message of a failed query carries its parameters (emails,
    // token hashes, sealed keys), and the logger does not know how to redact those.
    const code = failureCode(error)
    io.err(
      `Operazione non riuscita${code === null ? '' : ` (codice ${code})`}: controlla che il ` +
        'database sia raggiungibile e aggiornato, poi riprova.',
    )
    return EXIT_SOFTWARE
  } finally {
    await handle.close()
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await runCli(process.argv.slice(2), process.env, {
    out: (line) => {
      process.stdout.write(`${line}\n`)
    },
    err: (line) => {
      process.stderr.write(`${line}\n`)
    },
    readSecret: (prompt) => readSecret(process.stdin, process.stderr, prompt),
  })
}
