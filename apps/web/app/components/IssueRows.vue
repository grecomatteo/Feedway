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
/** A post not out is red, the rest amber (screen 02). */
const issueTone = (i: AgendaIssue) => (i.kind === 'post' ? postIssueTone(i.status) : 'warning')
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
  <ProblemList :label="$t('today.issues.title')">
    <ProblemRow
      v-for="i in props.issues"
      :key="issueKey(i)"
      :title="issueTitle(i)"
      :detail="issueDetail(i)"
      :tone="issueTone(i)"
      :data-issue="i.kind"
    >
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
        <!-- on the client's own page it would lead to itself -->
        <UButton
          v-else-if="!props.withoutClient"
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
    </ProblemRow>
  </ProblemList>
</template>
