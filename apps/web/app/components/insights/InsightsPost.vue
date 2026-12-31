<script setup lang="ts">
import type { PostInsightsTarget } from '@app/contracts'
import { full } from '#shared/charts'

/**
 * The statistics of a post on the page of its outcome (plan 12b, Task S3; tavola 07): a box per
 * destination out, with the numbers Meta gives for its kind, when they were read and «Aggiorna»
 * (at most once every 5 minutes for the post, scelta 13). Nothing when the agency does not use
 * the statistics, or before the first reading of a destination.
 */
const props = defineProps<{
  workspaceId: string
  postId: string
  /** the account's name as the page writes it */
  accountName: (accountId: string) => string
  /** «Instagram», «Facebook» */
  platformName: (accountId: string) => string
}>()
const { t } = useI18n()
const org = useOrganization()
const { call, failure } = useApi()

const api = computed(() => org.api(`/workspaces/${encodeURIComponent(props.workspaceId)}`))
const items = ref<PostInsightsTarget[]>([])
const loaded = ref(false)
// the read after «Aggiorna», stopped when the component goes
const timers: ReturnType<typeof setTimeout>[] = []
onBeforeUnmount(() => timers.forEach(clearTimeout))

async function load() {
  try {
    const r = await call<{ items: PostInsightsTarget[] }>(
      'GET',
      `${api.value}/posts/${encodeURIComponent(props.postId)}/insights`,
    )
    items.value = r.items
  } catch {
    items.value = []
  } finally {
    loaded.value = true
  }
}
onMounted(() => void load())

const IG = [
  'views',
  'reach',
  'interactions',
  'likes',
  'comments',
  'shares',
  'saves',
  'profileVisits',
  'newFollowers',
] as const
const STORY = ['views', 'reach', 'interactions', 'replies', 'shares', 'profileVisits'] as const
const FB = ['views', 'reach', 'likes', 'comments', 'shares', 'clicks'] as const
const numbersOf = (item: PostInsightsTarget) => {
  const keys = item.platform === 'facebook' ? FB : item.kind === 'story' ? STORY : IG
  return keys.map((k) => ({
    key: k,
    label:
      k === 'likes' && item.platform === 'facebook'
        ? t('insights.post.numbers.reactions')
        : t(`insights.post.numbers.${k}`),
    value: item.numbers[k],
  }))
}

const now = ref(Date.now())
let ticker: ReturnType<typeof setInterval> | null = null
onMounted(() => (ticker = setInterval(() => (now.value = Date.now()), 15_000)))
onBeforeUnmount(() => {
  if (ticker) clearInterval(ticker)
})
const timeOf = (iso: string) =>
  new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
const readText = (iso: string) => {
  const d = new Date(iso)
  const today = new Date()
  return d.toDateString() === today.toDateString()
    ? t('insights.when.today', { time: timeOf(iso) })
    : t('insights.when.on', {
        day: new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short' }).format(d),
        time: timeOf(iso),
      })
}
const after = ref<Record<string, string>>({})
const afterOf = (item: PostInsightsTarget) => {
  const at = after.value[item.id] ?? item.refreshAfter
  return at && Date.parse(at) > now.value ? at : null
}
const busy = ref<string | null>(null)
const note = ref<string | null>(null)
async function refreshItem(item: PostInsightsTarget) {
  if (afterOf(item) || busy.value) return
  busy.value = item.id
  note.value = null
  try {
    const r = await call<{ status: 'queued' | 'busy'; refreshAfter: string | null }>(
      'POST',
      `${api.value}/insights/posts/${encodeURIComponent(item.id)}/refresh`,
    )
    if (r.status === 'busy') note.value = t('insights.busy')
    else {
      if (r.refreshAfter) after.value = { ...after.value, [item.id]: r.refreshAfter }
      note.value = t('insights.refreshing')
      timers.push(setTimeout(() => void load(), 15_000))
    }
  } catch (e) {
    const f = failure(e)
    if (f.status === 429 && f.retryAfter)
      after.value = {
        ...after.value,
        [item.id]: new Date(Date.now() + f.retryAfter * 1000).toISOString(),
      }
    else note.value = f.message
  } finally {
    busy.value = null
  }
}
</script>

<template>
  <section
    v-if="loaded && items.length > 0"
    aria-labelledby="post-insights-heading"
    class="flex flex-col gap-3"
    data-outcome-insights
  >
    <h2 id="post-insights-heading" class="font-semibold">{{ t('insights.post.title') }}</h2>
    <div
      v-for="item in items"
      :key="item.id"
      class="rounded-card border border-(--app-border) bg-(--app-surface) px-4 py-3.5"
    >
      <div class="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1">
        <PlatformIcons :platforms="[item.platform]" />
        <span class="min-w-0 flex-1 truncate font-semibold">{{ accountName(item.accountId) }}</span>
        <span class="flex items-center gap-1 text-detail text-(--app-text-muted)">
          <span aria-live="polite"
            >{{
              item.readAt
                ? t('insights.post.readAt', { when: readText(item.readAt) })
                : t('insights.post.readNever')
            }}<template v-if="afterOf(item)">
              · {{ t('insights.againFrom', { time: timeOf(afterOf(item) ?? '') }) }}</template
            ></span
          >
          <UButton
            v-if="!item.removed"
            color="neutral"
            variant="outline"
            size="sm"
            icon="i-lucide-refresh-cw"
            :class="afterOf(item) ? 'opacity-50' : ''"
            :aria-disabled="afterOf(item) || busy ? 'true' : undefined"
            :loading="busy === item.id"
            @click="refreshItem(item)"
            >{{ t('insights.refresh') }}</UButton
          >
        </span>
      </div>
      <p v-if="item.removed" class="mb-3 text-detail text-(--app-text-muted)" data-insights-stopped>
        {{
          item.readAt
            ? t('insights.post.stopped', { platform: platformName(item.accountId) })
            : t('insights.post.stoppedUnread', { platform: platformName(item.accountId) })
        }}
      </p>
      <p v-if="!item.readAt && !item.removed" class="text-detail text-(--app-text-muted)">
        {{ t('insights.post.arriving') }}
      </p>
      <dl v-else-if="item.readAt" class="grid grid-cols-3 gap-x-4 gap-y-3">
        <div v-for="n in numbersOf(item)" :key="n.key" class="flex min-w-0 flex-col">
          <dt class="truncate text-detail text-(--app-text-muted)">{{ n.label }}</dt>
          <dd class="font-semibold tabular-nums">
            {{ n.value === undefined ? '—' : full(n.value) }}
          </dd>
        </div>
      </dl>
    </div>
    <p v-if="note" class="text-detail text-(--app-text-muted)" role="status">{{ note }}</p>
    <!-- nothing is read again once the post is off every account -->
    <p v-if="items.some((i) => !i.removed)" class="text-detail text-(--app-text-muted)">
      {{ t('insights.post.note') }}
    </p>
  </section>
</template>
