<script setup lang="ts">
import type { ShareLinkDto } from '@app/contracts'
import { ENDED_SHARE_LINK_DAYS, SHARE_LINKS_PER_WORKSPACE, localDateOf } from '@app/domain'
import type { DropdownMenuItem } from '@nuxt/ui'
import type { WorkspaceView } from '~/composables/useOrganization'
import {
  checkShareForm,
  formOfLink,
  newShareForm,
  shareLinkSummary,
  shareActions,
  shareRequest,
  shareViews,
  type ShareForm,
} from '~/utils/share-links'

/**
 * «Condividi» of the client's calendar (plan 10 Task 6, Scelta 2): a panel at the side on a
 * computer, a sheet from the bottom on a phone. The client's links (name, what they show, «Aperto 3
 * volte, l'ultima ieri alle 18:04»), «Nuovo link» with its options, password and end, and the
 * address to copy right after the creation: the database has only its hash, so it is never shown
 * again. Who manages the client sees it (`share_link.manage`); the server checks again. The
 * calendar opens it from the «⋯» of its bar (pre-1.0 review, 1), as `v-model:open`.
 */
const props = defineProps<{ client: WorkspaceView }>()
const org = useOrganization()
const { call, failure } = useApi()
const { t } = useI18n()

const open = defineModel<boolean>('open', { default: false })
type Mode = 'list' | 'form' | 'created' | 'print'
const mode = ref<Mode>('list')

// ---- the list
const links = ref<ShareLinkDto[] | null>(null)
const publicUrlConfigured = ref(true)
const loadFailed = ref(false)
const base = computed(() =>
  org.api(`/workspaces/${encodeURIComponent(props.client.id)}/share-links`),
)
async function load() {
  loadFailed.value = false
  try {
    const answer = await call<{ publicUrlConfigured: boolean; items: ShareLinkDto[] }>(
      'GET',
      base.value,
    )
    links.value = answer.items
    publicUrlConfigured.value = answer.publicUrlConfigured
  } catch {
    loadFailed.value = true
  }
}
watch(open, (now) => {
  if (!now) return
  mode.value = 'list'
  created.value = null
  void load()
})

const active = computed(() => (links.value ?? []).filter((l) => l.state === 'active'))
const stopped = computed(() => (links.value ?? []).filter((l) => l.state !== 'active'))
const archived = computed(() => props.client.archivedAt !== null)
const offer = computed(() =>
  shareActions({
    archived: archived.value,
    active: active.value.length,
    publicUrlConfigured: publicUrlConfigured.value,
  }),
)
/** why «Nuovo link» is not offered; null: it is, or the missing address says it */
const noNew = computed(() =>
  offer.value.why === 'archived'
    ? t('share.archived')
    : offer.value.why === 'full'
      ? t('share.full', { n: SHARE_LINKS_PER_WORKSPACE })
      : null,
)

const timeZone = computed(() => org.organization.value?.timezone ?? 'Europe/Rome')
const hasPlan = computed(() => org.organization.value?.modules.plan === true)
const summary = (link: ShareLinkDto) =>
  shareLinkSummary(link, { plan: hasPlan.value, timeZone: timeZone.value }, t).join(' · ')
const views = (link: ShareLinkDto) => shareViews(link, { timeZone: timeZone.value }, t)

// ---- the form: a new link, or one to change
const form = ref<ShareForm>(newShareForm())
const editing = ref<ShareLinkDto | null>(null)
const saving = ref(false)
const problem = ref<{ field: string | null; message: string } | null>(null)
const today = computed(() => localDateOf(new Date(), timeZone.value))
const nextDaysOptions = computed(() =>
  ([30, 60, 90] as const).map((n) => ({
    value: String(n) as '30' | '60' | '90',
    label: t('share.form.days', { n }),
  })),
)
const nextDays = computed({
  get: () => String(form.value.nextDays) as '30' | '60' | '90',
  set: (v: '30' | '60' | '90') => (form.value.nextDays = Number(v) as 30 | 60 | 90),
})
const asksPassword = computed({
  get: () => form.value.password !== 'none',
  set: (on: boolean) => {
    form.value.password = on ? (editing.value?.locked ? 'keep' : 'set') : 'none'
    form.value.secret = ''
  },
})

function startNew() {
  editing.value = null
  form.value = newShareForm()
  problem.value = null
  mode.value = 'form'
}
function startEdit(link: ShareLinkDto) {
  editing.value = link
  form.value = formOfLink(link)
  problem.value = null
  mode.value = 'form'
}
const errorOf = (field: string) =>
  problem.value && problem.value.field === field ? problem.value.message : undefined

async function save() {
  const wrong = checkShareForm(form.value, today.value)
  if (wrong) {
    problem.value = { field: wrong.field, message: t(wrong.key) }
    return
  }
  saving.value = true
  problem.value = null
  try {
    if (editing.value) {
      const body = shareRequest(form.value, editing.value)
      if (Object.keys(body).length > 0)
        await call<ShareLinkDto>(
          'PATCH',
          `${base.value}/${encodeURIComponent(editing.value.id)}`,
          body,
        )
      mode.value = 'list'
      useNotice().show({ message: t('share.saved') })
    } else {
      created.value = await call<ShareLinkDto & { url: string }>(
        'POST',
        base.value,
        shareRequest(form.value),
      )
      mode.value = 'created'
    }
    void load()
  } catch (e) {
    const f = failure(e)
    // `options.nextDays` and the like are the server's names for the switches: under the form
    const field = f.field?.startsWith('options') ? null : f.field
    problem.value = { field, message: f.message }
  } finally {
    saving.value = false
  }
}

// ---- «Stampa o salva PDF» (plan 10 Task 7, P5): the client's view with the options of a link
// (not the text: the paper has time and type only),
// opened in a new tab where the browser prints it; the server checks the rights again
const printing = ref({ previews: true, published: true, plan: true })
function startPrint() {
  printing.value = { previews: true, published: true, plan: hasPlan.value }
  mode.value = 'print'
}
const printUrl = computed(() => {
  const on = (value: boolean) => (value ? '1' : '0')
  const query = new URLSearchParams({
    anteprime: on(printing.value.previews),
    pubblicati: on(printing.value.published),
    preparazione: on(printing.value.plan && hasPlan.value),
  })
  return `/stampa/${encodeURIComponent(org.slug.value)}/${encodeURIComponent(props.client.slug)}?${query}`
})

// ---- right after the creation: the address, once
const created = ref<(ShareLinkDto & { url: string }) | null>(null)

/** back to the list: the address with the token is not kept in the page any longer */
function done() {
  created.value = null
  mode.value = 'list'
}

// ---- revoke, with a confirmation
const revoking = ref<ShareLinkDto | null>(null)
/** The link's name in the title: kept while the window closes, never «Revocare «»?» (2.3.9) */
const revokeLabel = ref('')
const revokeBusy = ref(false)
const revokeProblem = ref<string | null>(null)
async function revoke() {
  const link = revoking.value
  if (!link) return
  revokeBusy.value = true
  revokeProblem.value = null
  try {
    await call<ShareLinkDto>('DELETE', `${base.value}/${encodeURIComponent(link.id)}`)
    revoking.value = null
    useNotice().show({ message: t('share.revoked', { label: link.label }) })
    void load()
  } catch (e) {
    revokeProblem.value = failure(e).message
  } finally {
    revokeBusy.value = false
  }
}

const actions = (link: ShareLinkDto): DropdownMenuItem[] => [
  ...(!offer.value.edit
    ? []
    : [{ label: t('share.edit'), icon: 'i-lucide-pencil', onSelect: () => startEdit(link) }]),
  {
    label: t('share.revoke'),
    icon: 'i-lucide-ban',
    color: 'error' as const,
    onSelect: () => {
      revokeProblem.value = null
      revokeLabel.value = link.label
      revoking.value = link
    },
  },
]

// a switch as tall as a row, its label in the middle of it
const SWITCH_UI = { root: 'min-h-11 items-center', wrapper: 'ms-3' }

const title = computed(() =>
  mode.value === 'created'
    ? t('share.created.title')
    : mode.value === 'print'
      ? t('share.print.title')
      : mode.value === 'form'
        ? editing.value
          ? t('share.form.editTitle')
          : t('share.form.newTitle')
        : t('share.title'),
)

// a panel at the side; on a phone a sheet from the bottom (plan 10 Task 6)
const phone = ref(false)
let phoneQuery: MediaQueryList | null = null
const onPhone = () => (phone.value = phoneQuery?.matches ?? false)
onMounted(() => {
  phoneQuery = window.matchMedia('(max-width: 63.99rem)')
  onPhone()
  phoneQuery.addEventListener('change', onPhone)
})
onBeforeUnmount(() => phoneQuery?.removeEventListener('change', onPhone))
const ui = computed(() => ({
  overlay: 'bg-[rgb(36_35_33/0.4)]',
  content: phone.value
    ? 'max-h-[88dvh] rounded-t-2xl border border-b-0 border-(--app-border) bg-(--app-surface) ring-0'
    : 'md:max-w-[28rem] border-s border-(--app-border) bg-(--app-surface) ring-0',
  header: 'min-h-14 py-0 pr-12 pl-5 border-b border-(--app-border)',
  title: 'truncate font-display text-base/[22px] font-semibold tracking-[-0.01em]',
  close: 'top-7 end-3 -translate-y-1/2',
  description: 'sr-only',
  body: 'p-5 sm:p-5',
  footer:
    'justify-end gap-2 border-t border-(--app-border) px-5 py-3.5 max-md:pb-[max(1.25rem,env(safe-area-inset-bottom))]',
}))
</script>

<template>
  <USlideover v-model:open="open" :side="phone ? 'bottom' : 'right'" :title="title" :ui="ui">
    <template #body>
      <div data-share-body>
        <!-- the list -->
        <div v-if="mode === 'list'" class="grid gap-5">
          <p class="max-w-[60ch] text-(--app-text-muted)">
            {{ $t('share.intro', { client: client.name }) }}
          </p>

          <div
            v-if="!publicUrlConfigured"
            role="status"
            class="grid gap-1"
            data-share-no-public-url
          >
            <StatusDot
              tone="warning"
              :label="$t('share.noPublicUrl.title')"
              class="font-semibold"
            />
            <p class="max-w-[60ch] text-(--app-text-muted)">{{ $t('share.noPublicUrl.text') }}</p>
          </div>

          <LoadFailed v-if="loadFailed" :text="$t('share.failed')" @retry="load()" />
          <ListSkeleton v-else-if="links === null" :rows="2" />
          <template v-else>
            <p v-if="links.length === 0" class="text-(--app-text-muted)" data-share-empty>
              {{ $t('share.empty') }}
            </p>
            <section v-if="active.length > 0" class="grid gap-2">
              <h3 class="font-semibold">{{ $t('share.active', { n: active.length }) }}</h3>
              <ul
                :aria-label="$t('share.active', { n: active.length })"
                class="divide-y divide-(--app-border) rounded-card border border-(--app-border)"
              >
                <li
                  v-for="link in active"
                  :key="link.id"
                  class="flex items-start gap-2 py-2.5 ps-3.5 pe-1"
                  data-share-link
                >
                  <div class="min-w-0 flex-1 py-1">
                    <p class="flex items-center gap-1.5 font-semibold">
                      <span class="truncate">{{ link.label }}</span>
                      <UIcon
                        v-if="link.locked"
                        name="i-lucide-lock"
                        class="size-3.5 shrink-0 text-(--app-text-muted)"
                        aria-hidden="true"
                      />
                    </p>
                    <p class="text-detail text-(--app-text-muted)">{{ summary(link) }}</p>
                    <p class="text-detail" data-share-views>{{ views(link) }}</p>
                  </div>
                  <RowActions :name="link.label" :items="actions(link)" />
                </li>
              </ul>
            </section>
            <section v-if="stopped.length > 0" class="grid gap-2">
              <div>
                <h3 class="font-semibold text-(--app-text-muted)">{{ $t('share.stopped') }}</h3>
                <p class="text-detail text-(--app-text-muted)" data-share-kept>
                  {{ $t('share.stoppedKept', { n: ENDED_SHARE_LINK_DAYS }) }}
                </p>
              </div>
              <ul
                :aria-label="$t('share.stopped')"
                class="divide-y divide-(--app-border) rounded-card border border-(--app-border)"
              >
                <li
                  v-for="link in stopped"
                  :key="link.id"
                  class="px-3.5 py-2.5"
                  data-share-link
                  :data-state="link.state"
                >
                  <p class="truncate font-semibold text-(--app-text-muted)">{{ link.label }}</p>
                  <p class="text-detail text-(--app-text-muted)">{{ summary(link) }}</p>
                  <p class="text-detail text-(--app-text-muted)">{{ views(link) }}</p>
                </li>
              </ul>
            </section>
            <p v-if="noNew" class="text-(--app-text-muted)" data-share-no-new>{{ noNew }}</p>
          </template>
        </div>

        <!-- a new link, or one to change -->
        <form
          v-else-if="mode === 'form'"
          id="share-form"
          class="grid gap-5"
          novalidate
          @submit.prevent="save"
        >
          <UFormField
            :label="$t('share.form.label')"
            :help="$t('share.form.labelHelp')"
            name="share-label"
            :error="errorOf('label')"
          >
            <UInput v-model="form.label" class="w-full" maxlength="60" autocomplete="off" />
          </UFormField>

          <fieldset class="grid min-w-0 gap-1">
            <legend class="mb-1.5 font-medium">{{ $t('share.form.shows') }}</legend>
            <USwitch v-model="form.caption" :label="$t('share.form.caption')" :ui="SWITCH_UI" />
            <USwitch v-model="form.previews" :label="$t('share.form.previews')" :ui="SWITCH_UI" />
            <USwitch v-model="form.published" :label="$t('share.form.published')" :ui="SWITCH_UI" />
            <USwitch
              v-if="hasPlan"
              v-model="form.plan"
              :label="$t('share.form.plan')"
              :ui="SWITCH_UI"
            />
            <USwitch v-model="form.limitDays" :label="$t('share.form.limitDays')" :ui="SWITCH_UI" />
            <SegmentedFilter
              v-if="form.limitDays"
              v-model="nextDays"
              :label="$t('share.form.limitDays')"
              :options="nextDaysOptions"
              class="justify-self-start"
            />
          </fieldset>

          <fieldset class="grid min-w-0 gap-1">
            <legend class="mb-1.5 font-medium">{{ $t('share.form.access') }}</legend>
            <USwitch v-model="asksPassword" :label="$t('share.form.password')" :ui="SWITCH_UI" />
            <template v-if="form.password === 'keep'">
              <p class="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span class="text-(--app-text-muted)">{{ $t('share.form.hasPassword') }}</span>
                <UButton
                  color="neutral"
                  variant="link"
                  class="px-0 underline underline-offset-3"
                  @click="form.password = 'set'"
                  >{{ $t('share.form.changePassword') }}</UButton
                >
              </p>
            </template>
            <UFormField
              v-else-if="form.password === 'set'"
              :label="$t('share.form.passwordField')"
              :help="$t('share.form.passwordHelp')"
              name="share-password"
              :error="errorOf('password')"
            >
              <UInput
                v-model="form.secret"
                type="password"
                autocomplete="new-password"
                class="w-full"
              />
            </UFormField>
            <USwitch v-model="form.expires" :label="$t('share.form.expires')" :ui="SWITCH_UI" />
            <div v-if="form.expires" class="grid gap-1">
              <DayField
                v-model="form.expiresOn"
                :label="$t('share.form.expiresOn')"
                :today="today"
              />
              <p class="text-detail text-(--app-text-muted)">{{ $t('share.form.expiresHelp') }}</p>
              <p v-if="errorOf('expiresOn')" role="alert" class="text-detail text-(--app-danger)">
                {{ errorOf('expiresOn') }}
              </p>
            </div>
          </fieldset>

          <p
            v-if="problem && !['label', 'password', 'expiresOn'].includes(problem.field ?? '')"
            role="alert"
            class="text-(--app-danger)"
          >
            {{ problem.message }}
          </p>
        </form>

        <!-- the print: what goes on paper -->
        <div v-else-if="mode === 'print'" class="grid gap-5" data-share-print-form>
          <p class="max-w-[60ch] text-(--app-text-muted)">
            {{ $t('share.print.intro', { client: client.name }) }}
          </p>
          <fieldset class="grid min-w-0 gap-1">
            <legend class="mb-1.5 font-medium">{{ $t('share.print.shows') }}</legend>
            <USwitch
              v-model="printing.previews"
              :label="$t('share.form.previews')"
              :ui="SWITCH_UI"
            />
            <USwitch
              v-model="printing.published"
              :label="$t('share.form.published')"
              :ui="SWITCH_UI"
            />
            <USwitch
              v-if="hasPlan"
              v-model="printing.plan"
              :label="$t('share.form.plan')"
              :ui="SWITCH_UI"
            />
          </fieldset>
          <p class="max-w-[60ch] text-detail text-(--app-text-muted)">
            {{ $t('share.print.help') }}
          </p>
        </div>

        <!-- right after the creation -->
        <div v-else-if="created" class="grid gap-4" data-share-created>
          <p class="max-w-[60ch]">{{ $t('share.created.once') }}</p>
          <CopyLinkField :url="created.url" :label="$t('share.created.field')" />
          <UButton
            :to="created.url"
            target="_blank"
            rel="noopener noreferrer"
            external
            color="neutral"
            variant="outline"
            icon="i-lucide-external-link"
            class="justify-self-start"
            >{{ $t('share.created.openAsClient') }}</UButton
          >
          <p v-if="created.locked" class="max-w-[60ch] text-(--app-text-muted)">
            {{ $t('share.created.password') }}
          </p>
        </div>
      </div>
    </template>

    <template #footer>
      <template v-if="mode === 'list'">
        <UButton
          v-if="!archived"
          color="neutral"
          variant="outline"
          icon="i-lucide-printer"
          class="max-md:flex-1 max-md:justify-center"
          data-share-print
          @click="startPrint"
          >{{ $t('share.print.button') }}</UButton
        >
        <UButton
          v-if="offer.create && links !== null"
          icon="i-lucide-plus"
          class="max-md:flex-1 max-md:justify-center"
          data-share-new
          @click="startNew"
          >{{ $t('share.new') }}</UButton
        >
        <UButton
          v-else
          color="neutral"
          variant="outline"
          class="max-md:flex-1 max-md:justify-center"
          @click="open = false"
          >{{ $t('share.close') }}</UButton
        >
      </template>
      <template v-else-if="mode === 'form'">
        <UButton
          color="neutral"
          variant="outline"
          class="max-md:flex-1 max-md:justify-center"
          @click="mode = 'list'"
          >{{ $t('security.cancel') }}</UButton
        >
        <UButton
          type="submit"
          form="share-form"
          class="max-md:flex-1 max-md:justify-center"
          :loading="saving"
          >{{ editing ? $t('share.form.save') : $t('share.form.create') }}</UButton
        >
      </template>
      <template v-else-if="mode === 'print'">
        <UButton
          color="neutral"
          variant="outline"
          class="max-md:flex-1 max-md:justify-center"
          @click="mode = 'list'"
          >{{ $t('security.cancel') }}</UButton
        >
        <UButton
          :to="printUrl"
          target="_blank"
          external
          icon="i-lucide-printer"
          class="max-md:flex-1 max-md:justify-center"
          data-share-print-open
          >{{ $t('share.print.open') }}</UButton
        >
      </template>
      <UButton v-else class="max-md:flex-1 max-md:justify-center" @click="mode = 'list'">{{
        $t('share.created.done')
      }}</UButton>
    </template>
  </USlideover>

  <UModal
    :open="revoking !== null"
    :title="$t('share.revokeConfirm.title', { label: revokeLabel })"
    :ui="DIALOG_UI"
    @update:open="!$event && (revoking = null)"
  >
    <template #body>
      <p class="max-w-[60ch]">{{ $t('share.revokeConfirm.text') }}</p>
      <p v-if="revokeProblem" role="alert" class="mt-3 text-(--app-danger)">{{ revokeProblem }}</p>
    </template>
    <template #footer>
      <UButton
        color="neutral"
        variant="outline"
        class="max-md:flex-1 max-md:justify-center"
        @click="revoking = null"
        >{{ $t('security.cancel') }}</UButton
      >
      <UButton
        color="error"
        class="max-md:flex-1 max-md:justify-center"
        :loading="revokeBusy"
        @click="revoke"
        >{{ $t('share.revokeConfirm.confirm') }}</UButton
      >
    </template>
  </UModal>
</template>
