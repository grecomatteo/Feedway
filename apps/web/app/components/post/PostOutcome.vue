<script setup lang="ts">
import type { PostOutcomeResponse, PostResponse } from '@app/contracts'

/**
 * The page of the outcome (plan 07 Scelta 6, screen 13): a post out or on its way, read only.
 * On the left its files, its text, its labels, its type and who wrote it; on the right «Esito»,
 * a row per destination with its state, «Apri su Instagram» or the reason in words, and what can
 * be done («Riprova», «Segna come verificato», «Annulla su questo account», «Pubblica di nuovo» for
 * a post taken off the platform); under it «Attività».
 * A post in pause says so at the top, with «Riprendi» and «Annulla» for whoever manages the
 * posts of others (P5). While a destination is on its way, the page reads itself every 10 seconds.
 * A post still in preparation (P2) has «Modifica», which opens the editor (R13). «Modifica per
 * Facebook» and «Duplica» of the screen come later (D-101, stage 9).
 */
const props = defineProps<{
  client: WorkspaceView
  post: PostResponse
  profiles: WorkspaceProfile[]
  profilesStatus: 'idle' | 'pending' | 'success' | 'error'
  back: string
}>()
const emit = defineEmits<{
  /** «Modifica» of a post still in preparation (P2, R13): the editor takes over */
  edit: [post: PostResponse]
  retryProfiles: []
}>()
const { t, te } = useI18n()
const org = useOrganization()
const { call, failure } = useApi()

const api = computed(() => org.api(`/workspaces/${encodeURIComponent(props.client.id)}`))
const postApi = computed(() => `${api.value}/posts/${encodeURIComponent(current.value.id)}`)

const current = ref<PostResponse>(props.post)
const outcome = ref<PostOutcomeResponse | null>(null)
const loadFailed = ref(false)
const problem = ref<string | null>(null)
const busy = ref<string | null>(null)

/** Every read and action takes a number: an answer older than the latest is dropped. */
let latest = 0
let reading = false
/** `again`: the page's own read while something moves, without the versions (kept from before) */
async function read(again = false) {
  const mine = ++latest
  reading = true
  try {
    const [p, o] = await Promise.all([
      call<PostResponse>('GET', postApi.value),
      call<PostOutcomeResponse>('GET', `${postApi.value}/outcome${again ? '?preview=0' : ''}`),
    ])
    if (mine !== latest) return
    current.value = p
    outcome.value = again ? { ...o, preview: outcome.value?.preview ?? null } : o
    loadFailed.value = false
  } catch {
    if (mine === latest) loadFailed.value = true
  } finally {
    if (mine === latest) reading = false
  }
}

// ---- reading itself again while something moves (Scelta 6; notifications come with stage 8)
const moving = computed(() =>
  (outcome.value?.destinations ?? current.value.destinations).some((d) => isTargetMoving(d.status)),
)
let timer: ReturnType<typeof setInterval> | null = null
function tick() {
  if (document.visibilityState === 'visible' && moving.value && busy.value === null && !reading)
    void read(true)
}
onMounted(() => {
  void read()
  timer = setInterval(tick, 10_000)
})
onBeforeUnmount(() => {
  if (timer) clearInterval(timer)
})

// ---- who may do what (§10.2, P5, P6)
const role = computed(() => props.client.myRole)
const archived = computed(() => props.client.archivedAt !== null)
const manager = computed(() => ['owner', 'admin', 'manager'].includes(role.value))
const publisher = computed(() => manager.value || role.value === 'publisher')
const mayRetry = computed(
  () =>
    !archived.value &&
    (manager.value || (publisher.value && current.value.createdBy === org.me.value?.id)),
)
const mayCancel = computed(() => !archived.value && publisher.value)
/** «Modifica» (R13): who may change this scheduled post, while no destination has started */
const mayEdit = computed(() => mayRetry.value && isPanelEditable(current.value))
const mayManage = computed(() => !archived.value && manager.value)
// «Duplica» (plan 09 Task 10): who writes drafts in the client copies the post on other days
const mayDuplicate = computed(() => !archived.value && props.client.myRole !== 'viewer')
const duplicating = ref(false)
const ownTime = computed(() => {
  const at = current.value.scheduledAt
  if (!at) return null
  return new Intl.DateTimeFormat('it-IT', {
    timeZone: current.value.timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(at))
})
const clientPath = computed(() => `/spazi/${encodeURIComponent(props.client.slug)}`)

// ---- the accounts, by id
const accounts = computed(
  () => new Map(props.profiles.flatMap((p) => p.accounts.map((a) => [a.id, a] as const))),
)
/** until the profiles are read an account has no name nor platform: never «non più collegato» */
const accountsRead = computed(() => props.profilesStatus === 'success' || accounts.value.size > 0)
const accountName = (id: string) => {
  const a = accounts.value.get(id)
  if (!a && !accountsRead.value) return t('posts.outcome.accountUnread')
  if (!a) return t('posts.outcome.unknownAccount')
  return a.platform === 'instagram' && a.username ? `@${a.username}` : a.name
}
const platformName = (id: string) =>
  !accountsRead.value
    ? 'Meta'
    : accounts.value.get(id)?.platform === 'facebook'
      ? 'Facebook'
      : 'Instagram'

const CANCELLABLE = new Set(['scheduled', 'preparing', 'ready', 'retrying', 'failed'])
const rows = computed(() =>
  (outcome.value?.destinations ?? []).map((d) => {
    const a = accounts.value.get(d.accountId)
    const state = targetStateOf(d.status, t, platformName(d.accountId))
    const reason =
      d.status === 'failed' && d.errorCode
        ? t(
            te(`posts.outcome.reason.${d.errorCode}`)
              ? `posts.outcome.reason.${d.errorCode}`
              : 'posts.outcome.reason.meta_error',
            { platform: platformName(d.accountId) },
          )
        : d.status === 'problem'
          ? t(
              te(`posts.outcome.problem.${d.problem ?? ''}`)
                ? `posts.outcome.problem.${d.problem ?? ''}`
                : 'posts.outcome.problem.failed',
              { platform: platformName(d.accountId) },
            )
          : d.status === 'retrying' && d.nextAttemptAt
            ? t(
                d.errorCode === 'media_unreachable'
                  ? 'posts.outcome.retryFilesAt'
                  : 'posts.outcome.retryAt',
                { time: formatTime(d.nextAttemptAt) },
              )
            : d.status === 'unknown'
              ? t('posts.outcome.searching', { platform: platformName(d.accountId) })
              : d.status === 'removed' && d.removedAt
                ? t('posts.outcome.removedText', {
                    platform: platformName(d.accountId),
                    when: formatRelative(d.removedAt, {
                      timeZone: current.value.timezone,
                      sentence: true,
                    }),
                  })
                : null
    return {
      ...d,
      // the link of a post taken off opens nothing
      permalink: d.status === 'removed' ? null : d.permalink,
      platform: a?.platform ?? (accountsRead.value ? ('instagram' as const) : null),
      name: accountName(d.accountId),
      state: state.label,
      tone: state.tone,
      reason,
      // the reel is out: its cover on Facebook did not follow (D-120.9)
      coverNote:
        d.status !== 'cancelled' &&
        d.status !== 'removed' &&
        (d.cover === 'no_permission' || d.cover === 'failed')
          ? t(`posts.outcome.cover.${d.cover}`)
          : null,
      // the invitations went out with a post Meta has: their answers can be read (D-125)
      canRefreshCollaborators:
        d.collaborators !== null &&
        d.collaborators.notSentCode === null &&
        (d.status === 'published' || d.status === 'verifying' || d.status === 'confirmed'),
      canRetry: mayRetry.value && (d.status === 'failed' || d.status === 'problem'),
      canRepublish: mayRetry.value && d.status === 'removed',
      canVerify: mayRetry.value && d.status === 'problem',
      canCancel: mayCancel.value && CANCELLABLE.has(d.status) && current.value.status !== 'paused',
      openLabel: t('posts.outcome.open', { platform: platformName(d.accountId) }),
    }
  }),
)

// ---- the left column
const showsFiles = computed(() => role.value !== 'viewer')
/** the post as each account received it; without it (not readable now) the post's own files */
const preview = computed(() =>
  outcome.value?.preview && outcome.value.preview.versions.length > 0
    ? outcome.value.preview
    : null,
)
const tiles = computed(() =>
  current.value.media
    .filter((m) => m.status !== 'deleted')
    .map((m) => {
      // a video's `preview` is the MP4: the tile shows its picture (0.13.0 test)
      const order = m.kind === 'video' ? ['thumbnail'] : ['preview', 'ig_feed', 'thumbnail']
      const variant = order.find((v) => m.variants.includes(v))
      return {
        id: m.id,
        kind: m.kind,
        src: variant ? `${api.value}/media/${encodeURIComponent(m.id)}/file/${variant}` : null,
      }
    }),
)
const text = computed(() => {
  const c = current.value.caption
  return c.common || c.instagram || c.facebook || ''
})
const title = computed(() => {
  const first = text.value.trim().split('\n')[0]?.trim()
  return first || t(`posts.type.${current.value.type}`)
})
const settings = useContentSettings(computed(() => props.client.id))
const labels = computed(() => {
  const byId = new Map((settings.labels.value ?? []).map((l) => [l.id, l]))
  return current.value.labelIds.flatMap((id) => byId.get(id) ?? [])
})
const author = computed(
  () =>
    [...(outcome.value?.activity ?? [])].reverse().find((a) => a.kind === 'post.created')
      ?.actorName ?? null,
)
const meta = computed(() => {
  const p = current.value
  const parts = [t(`posts.type.${p.type}`)]
  if (p.media.length > 1) parts.push(t('client.files', { n: p.media.length }))
  if (author.value) parts.push(t('posts.outcome.by', { name: author.value }))
  return parts.join(' · ')
})
// «Pubblica subito» leaves the post scheduled for now until the worker takes it
const state = computed(() =>
  current.value.status === 'scheduled' && isDue(current.value)
    ? { label: t('posts.state.publishing'), tone: 'info' as const }
    : postStateOf(current.value, t),
)
// the time of the latest destination out, once one is (R18: after a «Riprova» of the next day
// the post's own time would say the day before); until then the post's time
const when = computed(() => {
  const out = (outcome.value?.destinations ?? [])
    .flatMap((d) => (d.publishedAt ? [d.publishedAt] : []))
    .sort()
    .at(-1)
  const at = out ?? current.value.scheduledAt
  return at ? formatRelative(at, { timeZone: current.value.timezone }) : null
})

// ---- the activity
// in the post's zone, as «Esito» above: never a mix of two clocks on one page
const at = (iso: string) => {
  const timeZone = current.value.timezone
  const near = formatRelative(iso, { timeZone })
  return near.includes(':') ? near : formatShort(iso, { timeZone })
}
/** «Non uscito su …: era troppo tardi» where the reason has a short way to say it (D-120.8) */
const activityKey = (a: { kind: string; errorCode: string | null }) => {
  const key = `posts.outcome.activity.${a.kind.replace('.', '_')}`
  return a.errorCode && te(`${key}_${a.errorCode}`) ? `${key}_${a.errorCode}` : key
}
const activity = computed(() =>
  (outcome.value?.activity ?? []).map((a, i) => ({
    key: `${a.at}-${String(i)}`,
    at: at(a.at),
    // what an agent did in the person's name gets the agents' icon (spec agenti e MCP §5)
    via: a.via,
    text: t(activityKey(a), {
      name: a.actorName ?? t('posts.list.someone'),
      account: a.accountId ? accountName(a.accountId) : '',
      platform: a.accountId ? platformName(a.accountId) : '',
    }),
  })),
)

// ---- what a person does
async function act(key: string, path: string, body?: unknown) {
  busy.value = key
  problem.value = null
  // a poll still on its way must not write back the state from before the action
  latest++
  try {
    current.value = await call<PostResponse>('POST', `${postApi.value}/${path}`, body)
    await read()
    return true
  } catch (error) {
    problem.value = failure(error).message
    return false
  } finally {
    busy.value = null
  }
}
/**
 * «Aggiorna» of the invitations (D-125): the worker reads them from Meta, the page reads itself
 * again after a few seconds, and once more later for a slow answer.
 */
const refreshingCollaborators = ref(false)
let collaboratorsReads: ReturnType<typeof setTimeout>[] = []
async function refreshCollaborators() {
  refreshingCollaborators.value = true
  problem.value = null
  try {
    await call('POST', `${postApi.value}/collaborators/refresh`)
    for (const later of collaboratorsReads) clearTimeout(later)
    collaboratorsReads = [4_000, 15_000].map((ms, i) =>
      setTimeout(() => {
        void read(true).finally(() => {
          if (i === 0) refreshingCollaborators.value = false
        })
      }, ms),
    )
  } catch (error) {
    problem.value = failure(error).message
    refreshingCollaborators.value = false
  }
}
onBeforeUnmount(() => {
  for (const later of collaboratorsReads) clearTimeout(later)
})
const destination = (accountId: string, what: string) =>
  `destinations/${encodeURIComponent(accountId)}/${what}`

/** «Riprova» after an uncertain call asks first: Meta may have published it (Scelta 7). */
const checkFirst = ref<string | null>(null)
function retry(row: (typeof rows.value)[number]) {
  if (row.errorCode === 'uncertain_not_found') checkFirst.value = row.accountId
  else void act(`retry-${row.accountId}`, destination(row.accountId, 'retry'))
}
async function retryAnyway() {
  const id = checkFirst.value
  checkFirst.value = null
  if (id) await act(`retry-${id}`, destination(id, 'retry'))
}
const verify = (accountId: string) =>
  act(`verified-${accountId}`, destination(accountId, 'verified'))
/** «Pubblica di nuovo» asks first: it makes a new post, the one taken off does not come back. */
const republish = ref<string | null>(null)
async function republishConfirmed() {
  const id = republish.value
  republish.value = null
  if (id) await act(`republish-${id}`, destination(id, 'republish'))
}
const cancelOne = ref<string | null>(null)
async function cancelConfirmed() {
  const id = cancelOne.value
  cancelOne.value = null
  if (id) await act(`cancel-${id}`, destination(id, 'cancel'))
}

// ---- the pause (P5): «Riprendi» asks a new day and time when the old one passed
const resumeWhen = ref<{ localDate: string; localTime: string } | null>(null)
/** a new day and time asked, not both given yet: «Riprendi» reads as off and does nothing */
const resumeIncomplete = computed(
  () => !!resumeWhen.value && (!resumeWhen.value.localDate || !resumeWhen.value.localTime),
)
async function resume() {
  if (resumeIncomplete.value) return
  busy.value = 'resume'
  problem.value = null
  latest++
  try {
    current.value = await call<PostResponse>('POST', `${postApi.value}/resume`, {
      version: current.value.version,
      ...(resumeWhen.value ? { when: resumeWhen.value } : {}),
    })
    resumeWhen.value = null
    await read()
  } catch (error) {
    const f = failure(error)
    if (f.reason === 'paused_time_passed' && !resumeWhen.value)
      resumeWhen.value = { localDate: '', localTime: '' }
    else problem.value = f.message
  } finally {
    busy.value = null
  }
}
const resumeDate = computed({
  get: () => resumeWhen.value?.localDate ?? '',
  set: (v: string) => {
    if (resumeWhen.value) resumeWhen.value.localDate = v
  },
})
const resumeTime = computed({
  get: () => resumeWhen.value?.localTime ?? '',
  set: (v: string) => {
    if (resumeWhen.value) resumeWhen.value.localTime = v.slice(0, 5)
  },
})
/** «oggi» in the post's zone, the first day «Riprendi» may take */
const today = computed(() => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: current.value.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date())
  const get = (type: string) => parts.find((x) => x.type === type)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}`
})
const cancelPaused = ref(false)
async function cancelPausedConfirmed() {
  cancelPaused.value = false
  await act('cancel-paused', 'cancel-paused', { version: current.value.version })
}
const paused = computed(() => current.value.status === 'paused')

useHead({ title: () => `${title.value} · ${props.client.name}` })
</script>

<template>
  <PageShell>
    <div class="flex flex-col gap-6" :data-ready="outcome ? '' : undefined">
      <div class="flex min-w-0 flex-col gap-2">
        <NuxtLink
          :to="back"
          class="inline-flex items-center gap-1.5 self-start text-detail text-(--app-text-muted) hover:text-(--app-text)"
        >
          <UIcon name="i-lucide-arrow-left" class="size-4" aria-hidden="true" />
          {{ $t('posts.outcome.back', { name: client.name }) }}
        </NuxtLink>
        <div class="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
          <h1 class="min-w-0 truncate text-title" data-outcome-title>{{ title }}</h1>
          <span aria-live="polite"
            ><StatusDot :label="state.label" :tone="state.tone" data-outcome-state
          /></span>
          <span class="ml-auto flex flex-wrap gap-2">
            <UButton
              v-if="mayDuplicate"
              color="neutral"
              variant="outline"
              icon="i-lucide-copy"
              data-outcome-duplicate
              @click="duplicating = true"
            >
              {{ $t('bulk.duplicate.action') }}
            </UButton>
            <UButton
              v-if="mayEdit"
              color="neutral"
              variant="outline"
              icon="i-lucide-pencil"
              data-outcome-edit
              @click="emit('edit', current)"
            >
              {{ $t('posts.outcome.edit') }}
            </UButton>
          </span>
        </div>
      </div>

      <PageProblem v-if="problem" :title="problem" />

      <!-- a post in pause (§10.4, P5): who manages the posts of others resumes or cancels it -->
      <PageProblem
        v-if="paused"
        quiet
        tone="warning"
        :title="$t('posts.outcome.pausedTitle')"
        :detail="
          [$t('posts.outcome.pausedText'), mayManage ? '' : $t('posts.outcome.pausedAskManager')]
            .filter(Boolean)
            .join(' ')
        "
        data-outcome-paused
      >
        <template v-if="mayManage" #below>
          <div
            v-if="resumeWhen"
            class="mb-3 flex flex-wrap items-center gap-2.5"
            data-outcome-resume-when
          >
            <p class="w-full text-detail">{{ $t('posts.outcome.resumeWhen') }}</p>
            <DayField v-model="resumeDate" :label="$t('posts.when.day')" :today="today" />
            <TimeField v-model="resumeTime" :label="$t('posts.when.time')" />
          </div>
          <div class="flex flex-wrap gap-2">
            <!-- not in the accent: the panel's own «Nuovo post» is the page's one orange -->
            <UButton
              color="neutral"
              variant="outline"
              size="sm"
              :loading="busy === 'resume'"
              :aria-disabled="resumeIncomplete || undefined"
              data-outcome-resume
              @click="resume"
            >
              {{ $t('posts.outcome.resume') }}
            </UButton>
            <UButton
              color="neutral"
              variant="outline"
              size="sm"
              :loading="busy === 'cancel-paused'"
              @click="cancelPaused = true"
            >
              {{ $t('posts.outcome.cancelPaused') }}
            </UButton>
          </div>
        </template>
      </PageProblem>

      <div
        class="grid grid-cols-[minmax(0,1fr)_25rem] items-start gap-x-16 gap-y-8 max-lg:grid-cols-1"
      >
        <!-- the post as it went -->
        <section class="flex min-w-0 flex-col gap-4" :aria-label="$t('posts.outcome.thePost')">
          <!-- the post as each account received it, as the editor's preview (Task 10) -->
          <PostOutcomePreview
            v-if="preview"
            class="w-full max-w-[26rem]"
            :preview="preview"
            :post="current"
            :accounts="accounts"
            :api="api"
            :show-files="showsFiles"
          />
          <!-- until the outcome is read, nothing that the preview then replaces (D-131.5) -->
          <div
            v-else-if="!outcome && !loadFailed"
            class="aspect-[4/5] w-full max-w-[26rem] animate-pulse rounded-card bg-(--app-surface-sunken) motion-reduce:animate-none"
            aria-hidden="true"
            data-outcome-loading
          />
          <ul
            v-else-if="showsFiles && tiles.length > 0"
            class="flex gap-2.5 overflow-x-auto pb-1 [scrollbar-width:thin]"
            data-outcome-files
          >
            <li
              v-for="tile in tiles"
              :key="tile.id"
              class="relative aspect-[4/5] w-45 shrink-0 overflow-hidden rounded-control bg-(--app-surface-sunken) max-md:w-36"
            >
              <img
                v-if="tile.src"
                :src="tile.src"
                alt=""
                class="size-full object-cover"
                loading="lazy"
              />
              <UIcon
                v-if="tile.kind === 'video'"
                name="i-lucide-play"
                class="absolute top-2 left-2 size-4 text-white drop-shadow"
                aria-hidden="true"
              />
            </li>
          </ul>
          <p
            v-if="text && !preview && (outcome || loadFailed)"
            class="max-w-[35rem] whitespace-pre-line"
            data-outcome-text
          >
            {{ text }}
          </p>
          <div class="flex flex-wrap items-center gap-2 text-detail text-(--app-text-muted)">
            <span
              v-for="l in labels"
              :key="l.id"
              class="inline-flex h-6 items-center gap-1.5 rounded-thumb border border-(--app-border-strong) bg-(--app-surface) px-2 text-(--app-text)"
            >
              <ContentLabelDot :color="l.color" />
              {{ l.name }}
            </span>
            <span>{{ meta }}</span>
            <AgentMark v-if="current.agentVia" :via="current.agentVia" class="text-detail" />
          </div>
        </section>

        <div class="flex min-w-0 flex-col gap-8">
          <!-- «Esito»: one row per destination -->
          <section aria-labelledby="outcome-heading" class="flex flex-col gap-3">
            <div class="flex items-baseline justify-between gap-3">
              <h2 id="outcome-heading" class="font-semibold">{{ $t('posts.outcome.title') }}</h2>
              <span v-if="when" class="text-detail text-(--app-text-muted)">{{ when }}</span>
            </div>
            <LoadFailed
              v-if="loadFailed && !outcome"
              :text="$t('posts.outcome.loadFailed')"
              @retry="read()"
            />
            <ListSkeleton
              v-else-if="!outcome || (!accountsRead && profilesStatus !== 'error')"
              :label="$t('posts.outcome.loading')"
            />
            <LoadFailed
              v-if="outcome && !accountsRead && profilesStatus === 'error'"
              :text="$t('client.profilesLoadError')"
              data-outcome-profiles-failed
              @retry="emit('retryProfiles')"
            />
            <ul
              v-if="outcome && (accountsRead || profilesStatus === 'error')"
              class="divide-y divide-(--app-border) rounded-card border border-(--app-border) bg-(--app-surface)"
              data-outcome-list
            >
              <li
                v-for="row in rows"
                :key="row.accountId"
                class="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 px-4 py-3.5"
                :data-outcome-row="row.accountId"
                :data-status="row.status"
              >
                <!-- the icon on the line of the name, as in screen 13 (R18) -->
                <PlatformIcons v-if="row.platform" :platforms="[row.platform]" />
                <UIcon
                  v-else
                  name="i-lucide-circle-user"
                  class="size-4 text-(--app-text-muted)"
                  aria-hidden="true"
                />
                <div class="flex min-w-0 items-center justify-between gap-3">
                  <span class="min-w-0 truncate font-semibold">{{ row.name }}</span>
                  <StatusDot :label="row.state" :tone="row.tone" />
                </div>
                <div
                  v-if="
                    row.permalink ||
                    row.reason ||
                    row.coverNote ||
                    row.collaborators ||
                    row.canRetry ||
                    row.canRepublish ||
                    row.canVerify ||
                    row.canCancel
                  "
                  class="col-start-2 flex min-w-0 flex-col gap-1.5"
                >
                  <a
                    v-if="row.permalink"
                    :href="row.permalink"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="self-start text-detail underline decoration-(--app-border-strong) underline-offset-3 hover:decoration-current"
                    data-outcome-link
                  >
                    {{ row.openLabel }}
                  </a>
                  <p v-if="row.reason" class="text-detail text-(--app-text)" data-outcome-reason>
                    {{ row.reason }}
                  </p>
                  <p
                    v-if="row.coverNote"
                    class="text-detail text-(--app-text-muted)"
                    data-outcome-cover
                  >
                    {{ row.coverNote }}
                  </p>
                  <PostOutcomeCollaborators
                    v-if="row.collaborators"
                    :collaborators="row.collaborators"
                    :account="row.name"
                    :can-refresh="row.canRefreshCollaborators"
                    :refreshing="refreshingCollaborators"
                    :time-zone="current.timezone"
                    @refresh="refreshCollaborators"
                  />
                  <div
                    v-if="row.canRetry || row.canRepublish || row.canVerify || row.canCancel"
                    class="flex flex-wrap gap-2 pt-1"
                  >
                    <UButton
                      v-if="row.canRetry"
                      color="neutral"
                      variant="outline"
                      size="sm"
                      icon="i-lucide-rotate-cw"
                      :loading="busy === `retry-${row.accountId}`"
                      :aria-label="$t('posts.outcome.retryOn', { account: row.name })"
                      data-outcome-retry
                      @click="retry(row)"
                    >
                      {{ $t('posts.outcome.retry') }}
                    </UButton>
                    <UButton
                      v-if="row.canRepublish"
                      color="neutral"
                      variant="outline"
                      size="sm"
                      icon="i-lucide-send"
                      :loading="busy === `republish-${row.accountId}`"
                      :aria-label="$t('posts.outcome.republishOn', { account: row.name })"
                      data-outcome-republish
                      @click="republish = row.accountId"
                    >
                      {{ $t('posts.outcome.republish') }}
                    </UButton>
                    <UButton
                      v-if="row.canVerify"
                      color="neutral"
                      variant="outline"
                      size="sm"
                      icon="i-lucide-check"
                      :loading="busy === `verified-${row.accountId}`"
                      :aria-label="$t('posts.outcome.markVerifiedOn', { account: row.name })"
                      @click="verify(row.accountId)"
                    >
                      {{ $t('posts.outcome.markVerified') }}
                    </UButton>
                    <!-- «Annulla su questo account» is rare and cannot be undone: in the «⋯» -->
                    <RowActions
                      v-if="row.canCancel"
                      :name="row.name"
                      :items="[
                        [
                          {
                            label: $t('posts.outcome.cancelOne'),
                            icon: 'i-lucide-circle-x',
                            color: 'error',
                            disabled: busy === `cancel-${row.accountId}`,
                            onSelect: () => (cancelOne = row.accountId),
                          },
                        ],
                      ]"
                      class="ms-auto"
                      data-outcome-more
                    />
                  </div>
                </div>
              </li>
            </ul>
          </section>

          <!-- the post's statistics (plan 12b, Task S3), when the agency uses them -->
          <InsightsPost
            v-if="
              org.organization.value?.modules.insights &&
              rows.some((r) => r.permalink || r.status === 'removed')
            "
            :workspace-id="client.id"
            :post-id="current.id"
            :account-name="accountName"
            :platform-name="platformName"
          />

          <!-- «Attività», from the log and from the calls -->
          <section
            v-if="activity.length > 0"
            aria-labelledby="activity-heading"
            class="flex flex-col gap-3"
          >
            <h2 id="activity-heading" class="font-semibold">
              {{ $t('posts.outcome.activityTitle') }}
            </h2>
            <ol class="flex flex-col gap-2.5 text-detail" data-outcome-activity>
              <li
                v-for="a in activity"
                :key="a.key"
                class="grid grid-cols-[7rem_minmax(0,1fr)] gap-3"
              >
                <span class="text-(--app-text-muted) tabular-nums">{{ a.at }}</span>
                <span
                  >{{ a.text
                  }}<AgentMark v-if="a.via" :via="a.via" class="ms-1.5 align-[-0.125rem]"
                /></span>
              </li>
            </ol>
          </section>
        </div>
      </div>
    </div>

    <UModal
      :open="checkFirst !== null"
      :title="$t('posts.outcome.checkFirstTitle')"
      :description="$t('posts.outcome.checkFirstText')"
      @update:open="(v: boolean) => !v && (checkFirst = null)"
    >
      <template #footer>
        <UButton color="neutral" variant="ghost" @click="checkFirst = null">
          {{ $t('posts.confirm.back') }}
        </UButton>
        <UButton @click="retryAnyway">
          {{ $t('posts.outcome.retry') }}
        </UButton>
      </template>
    </UModal>
    <UModal
      :open="republish !== null"
      :title="
        $t('posts.outcome.republishTitle', { account: republish ? accountName(republish) : '' })
      "
      :description="$t('posts.outcome.republishText')"
      @update:open="(v: boolean) => !v && (republish = null)"
    >
      <template #footer>
        <UButton color="neutral" variant="ghost" @click="republish = null">
          {{ $t('posts.confirm.back') }}
        </UButton>
        <UButton data-outcome-republish-confirm @click="republishConfirmed">
          {{ $t('posts.outcome.republish') }}
        </UButton>
      </template>
    </UModal>
    <UModal
      :open="cancelOne !== null"
      :title="
        $t('posts.outcome.cancelOneTitle', { account: cancelOne ? accountName(cancelOne) : '' })
      "
      :description="$t('posts.outcome.cancelOneText')"
      @update:open="(v: boolean) => !v && (cancelOne = null)"
    >
      <template #footer>
        <UButton color="neutral" variant="ghost" @click="cancelOne = null">
          {{ $t('posts.confirm.back') }}
        </UButton>
        <UButton color="error" @click="cancelConfirmed">
          {{ $t('posts.outcome.cancelOne') }}
        </UButton>
      </template>
    </UModal>
    <UModal
      v-model:open="cancelPaused"
      :title="$t('posts.outcome.cancelPausedTitle')"
      :description="$t('posts.outcome.cancelPausedText')"
    >
      <template #footer>
        <UButton color="neutral" variant="ghost" @click="cancelPaused = false">
          {{ $t('posts.confirm.back') }}
        </UButton>
        <UButton color="error" @click="cancelPausedConfirmed">
          {{ $t('posts.outcome.cancelPaused') }}
        </UButton>
      </template>
    </UModal>
    <BulkDuplicateDialog
      v-model:open="duplicating"
      :client="client"
      :post-id="current.id"
      :time="ownTime"
      :client-path="clientPath"
    />
  </PageShell>
</template>
