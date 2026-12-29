<script setup lang="ts">
/**
 * The rows of «Da sistemare» (screen 02): each problem with the button that fixes it. «Oggi» shows
 * those of the agency or of the client of the selector; the overview of a client its own
 * (controllo generale, 29/12/2026), so a post not out is said where the client is looked at too.
 */
import type { AgendaIssue } from '@app/contracts'

const props = defineProps<{
  issues: AgendaIssue[]
  /** on the client's own page its name would only repeat the title of the page */
  withoutClient?: boolean
  /** the page's moment and zone: read here, `usePanelMoment` would move the page's clock again */
  now: Date
  zone: string
}>()
/** a file sent again to be prepared: the list is read again */
const emit = defineEmits<{ changed: [] }>()

const org = useOrganization()
const { t, te } = useI18n()
const { call, failure } = useApi()
const toast = useToast()
const { visible } = useActiveContext()

const clientOf = (id: string) => visible.value.find((w) => w.id === id) ?? null
const clientName = (id: string) => clientOf(id)?.name ?? ''
const clientPage = (id: string, tail = '') => {
  const w = clientOf(id)
  return w ? org.to(`/spazi/${encodeURIComponent(w.slug)}${tail}`) : org.to('/spazi')
}
const postPage = (workspaceId: string, postId: string) =>
  clientPage(workspaceId, `/post/${encodeURIComponent(postId)}`)

const issueKey = (i: AgendaIssue) =>
  i.kind === 'profile'
    ? `${i.workspaceId}-${i.profileKey}`
    : i.kind === 'post'
      ? i.postId
      : i.mediaId
const issueTitle = (i: AgendaIssue) =>
  i.kind === 'post'
    ? postIssueTitle(i, t, props.now)
    : i.kind === 'profile'
      ? t(`today.issues.profile.${i.link}`, { name: i.name })
      : t('today.issues.media', { name: i.name })
/** The icon of a row: a post not out red, the rest amber (screen 02). */
const issueIcon = (i: AgendaIssue) => {
  if (i.kind === 'profile') return { name: 'i-lucide-unplug', tone: 'warning' }
  if (i.kind === 'media') return { name: 'i-lucide-triangle-alert', tone: 'warning' }
  const tone = postIssueTone(i.status)
  if (tone === 'danger') return { name: 'i-lucide-circle-x', tone }
  return { name: i.status === 'paused' ? 'i-lucide-circle-pause' : 'i-lucide-triangle-alert', tone }
}
/** «Forno Luce · un file non va bene per Facebook»; on the client's page the reason alone */
const issueDetail = (i: AgendaIssue) =>
  [props.withoutClient ? '' : clientName(i.workspaceId), issueReason(i)].filter(Boolean).join(' · ')
const issueReason = (i: AgendaIssue) => {
  if (i.kind === 'post') return postIssueReason(i, t, te)
  if (i.kind === 'media')
    return formatRelative(i.failedAt, { sentence: true, now: props.now, timeZone: props.zone })
  const where = t(`today.issues.where.${i.platform}`)
  return t('today.issues.scheduled', { n: i.scheduled, where }, i.scheduled)
}
const retrying = ref<string | null>(null)
async function retry(i: AgendaIssue & { kind: 'media' }) {
  retrying.value = i.mediaId
  try {
    await call(
      'POST',
      org.api(
        `/workspaces/${encodeURIComponent(i.workspaceId)}/media/${encodeURIComponent(i.mediaId)}/retry`,
      ),
    )
    toast.add({ title: t('today.issues.retried', { name: i.name }), color: 'success' })
    emit('changed')
  } catch (error) {
    toast.add({ title: failure(error).message, color: 'error' })
  } finally {
    retrying.value = null
  }
}
</script>

<template>
  <ListSurface columns="20px minmax(0, 1fr) auto" :label="$t('today.issues.title')">
    <ListRow
      v-for="i in props.issues"
      :key="issueKey(i)"
      class="max-md:py-2.5"
      :style="{ columnGap: '12px' }"
      :data-issue="i.kind"
    >
      <UIcon
        :name="issueIcon(i).name"
        class="size-[18px]"
        :class="issueIcon(i).tone === 'danger' ? 'text-(--app-danger)' : 'text-(--app-warning-dot)'"
        :data-tone="issueIcon(i).tone"
        aria-hidden="true"
      />
      <span class="min-w-0">
        <span class="block font-medium">{{ issueTitle(i) }}</span>
        <span class="block truncate text-detail text-(--app-text-muted) max-md:whitespace-normal">{{
          issueDetail(i)
        }}</span>
      </span>
      <UButton
        v-if="i.kind === 'post'"
        :to="postPage(i.workspaceId, i.postId)"
        color="neutral"
        variant="outline"
        size="sm"
        :aria-label="$t('today.issues.post.openOf', { title: issueTitle(i) })"
        >{{ $t('today.issues.post.open') }}</UButton
      >
      <template v-else-if="i.kind === 'profile'">
        <UButton
          v-if="org.may.value.manageAccounts"
          :to="org.to('/impostazioni/integrazioni/meta')"
          color="neutral"
          variant="outline"
          size="sm"
          :aria-label="
            i.link === 'inactive'
              ? $t('today.issues.reactivateOf', { name: i.name })
              : $t('today.issues.reconnectOf', { name: i.name })
          "
          >{{
            i.link === 'inactive' ? $t('today.issues.reactivate') : $t('workspaces.reconnect')
          }}</UButton
        >
        <UButton
          v-else
          :to="clientPage(i.workspaceId)"
          color="neutral"
          variant="outline"
          size="sm"
          >{{ $t('today.issues.openClient') }}</UButton
        >
      </template>
      <UButton
        v-else-if="i.retryable"
        color="neutral"
        variant="outline"
        size="sm"
        :loading="retrying === i.mediaId"
        :aria-label="$t('today.issues.retryOf', { name: i.name })"
        @click="retry(i)"
        >{{ $t('today.issues.retry') }}</UButton
      >
      <UButton
        v-else
        :to="clientPage(i.workspaceId, '/libreria')"
        color="neutral"
        variant="outline"
        size="sm"
        >{{ $t('today.issues.openLibrary') }}</UButton
      >
    </ListRow>
  </ListSurface>
</template>
