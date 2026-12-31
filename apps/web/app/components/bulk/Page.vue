<script setup lang="ts">
import { useBulkTable } from '~/composables/useBulkTable'
import { withoutText } from '~/utils/bulk-table'

/**
 * The page «In blocco» (§11.6): a row at the top like the editor's (back, the client, the title,
 * «Programma N post»), then the files to drop, the tools for the rows chosen and the table; after
 * «Programma», the summary in place of the table.
 */
const props = defineProps<{
  client: WorkspaceView
  profiles: WorkspaceProfile[]
  profilesFailed: boolean
  clientPath: string
  back: string
  max: number
}>()
const emit = defineEmits<{ retryProfiles: [] }>()
const { t } = useI18n()
const org = useOrganization()

const settings = useContentSettings(computed(() => props.client.id))
const tb = useBulkTable({
  client: toRef(props, 'client'),
  profiles: toRef(props, 'profiles'),
  groups: settings.groups,
})

// ---- the files
const picker = ref<HTMLInputElement | null>(null)
function picked(event: Event) {
  const input = event.target as HTMLInputElement
  void tb.addFiles([...(input.files ?? [])])
  input.value = ''
}
const dragOver = ref(false)
function dropped(event: DragEvent) {
  dragOver.value = false
  void tb.addFiles([...(event.dataTransfer?.files ?? [])])
}
const readyCount = computed(
  () => tb.rows.value.flatMap((r) => r.files).filter((f) => f.state === 'ready').length,
)
const fileCount = computed(() => tb.rows.value.flatMap((r) => r.files).length)
const uploading = computed(() => readyCount.value < fileCount.value)

// ---- «oggi» in the agency's zone, for the day fields
const timeZone = computed(() => org.organization.value?.timezone ?? 'Europe/Rome')
const today = computed(() =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: timeZone.value,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date()),
)

// ---- the account menu: the accounts, then the saved groups
const handleOf = (a: ProfileAccount) =>
  a.platform === 'instagram' && a.username ? `@${a.username}` : a.name
const targets = computed(() => {
  const items: { label: string; value: string; disabled?: boolean; type?: 'label' }[] = [
    { label: t('bulk.target.accounts'), value: '', type: 'label' },
    ...tb.accounts.value.map(({ a, off }) => ({
      label: `${handleOf(a)} · ${t(`posts.destinations.kind.${a.platform}`)}${off ? ` (${t('bulk.target.off')})` : ''}`,
      value: `account:${a.id}`,
      disabled: off,
    })),
  ]
  const groups = settings.groups.value ?? []
  if (groups.length > 0)
    items.push(
      { label: t('bulk.target.groups'), value: '', type: 'label' },
      ...groups.map((g) => ({
        label: t('bulk.target.group', {
          name: g.name,
          n: g.accountIds.length - g.unavailableAccountIds.length,
        }),
        value: `group:${g.id}`,
      })),
    )
  return items
})
// «Account per tutte»: the same menu, applied to the rows chosen, or to every row
const allTargetItems = computed(() => {
  const groups: { label: string; type?: 'label'; disabled?: boolean; onSelect?: () => void }[][] =
    []
  let current: (typeof groups)[number] = []
  for (const item of targets.value) {
    if (item.type === 'label') {
      if (current.length > 0) groups.push(current)
      current = [{ label: item.label, type: 'label' }]
      continue
    }
    const [kind, id] = item.value.split(':')
    current.push({
      label: item.label,
      disabled: item.disabled === true,
      onSelect: () => {
        if ((kind === 'account' || kind === 'group') && id) tb.targetAll({ kind, id })
      },
    })
  }
  if (current.length > 0) groups.push(current)
  return groups
})

// ---- «Programma»; «Salva N bozze» when no row has a day: nothing would be scheduled (control 29/12)
const count = computed(() => tb.rows.value.length)
const blocker = computed(() => {
  const first = tb.firstProblem.value
  if (!first) return null
  if (first.problem === 'sending') return t('bulk.schedule.waitFiles')
  const n = tb.rows.value.findIndex((r) => r.key === first.key) + 1
  return t('bulk.schedule.fix', { n, problem: t(`bulk.problem.${first.problem}`) })
})
/** The field of a row that answers its problem; files still on their way have none. */
const FIELD_OF = {
  sending: null,
  fileFailed: '[data-bulk-menu]',
  noTarget: '[data-bulk-account]',
  type: '[data-bulk-type]',
} as const
/** «Programma» pressed while off: on a phone the header has no room, the reason shows below it */
const blockerPressed = ref(false)
watch(blocker, (now) => {
  if (!now) blockerPressed.value = false
})
function schedule() {
  const first = tb.firstProblem.value
  if (first) {
    blockerPressed.value = true
    // the button off leads to what is missing (DESIGN.md); the reason is its description
    const field = FIELD_OF[first.problem]
    if (field)
      document
        .querySelector<HTMLElement>(
          `[data-bulk-row="${String(tb.rows.value.findIndex((r) => r.key === first.key))}"] ${field}`,
        )
        ?.focus()
    return
  }
  void tb.schedule()
}
const untexted = computed(() => withoutText(tb.rows.value))
const names = computed(() =>
  tb.rows.value.map((r) =>
    r.files.length > 1 ? t('bulk.row.files', { n: r.files.length }) : (r.files[0]?.name ?? ''),
  ),
)
// «Da un foglio» (Task 11): the accounts it may name, by username or Page's name
const sheetOpen = ref(false)
const sheetAccounts = computed(() =>
  tb.accounts.value.map(({ a }) => ({
    id: a.id,
    platform: a.platform,
    username: a.username ?? null,
    name: a.name,
  })),
)
const contentSettingsTo = computed(() => org.to(`${props.clientPath}/contenuti`))
</script>

<template>
  <div class="flex min-h-dvh min-w-0 flex-col" data-bulk-page>
    <header
      class="sticky top-0 z-30 flex h-14 min-w-0 items-center gap-3 border-b border-(--app-border) bg-(--app-surface) px-5 max-md:h-13 max-md:gap-1 max-md:ps-1 max-md:pe-2"
    >
      <UButton
        :to="back"
        color="neutral"
        variant="ghost"
        square
        icon="i-lucide-arrow-left"
        class="shrink-0"
        :aria-label="$t('bulk.back', { name: client.name })"
      />
      <span class="flex min-w-0 shrink items-center gap-2 max-lg:hidden">
        <Avatar :name="client.name" :src="client.photoUrl" :size="22" />
        <span class="truncate text-(--app-text-muted)">{{ client.name }}</span>
      </span>
      <span class="h-5 w-px shrink-0 bg-(--app-border-strong) max-lg:hidden" aria-hidden="true" />
      <h1
        class="min-w-0 shrink truncate text-[0.9375rem] leading-5 tracking-[-0.01em] max-md:text-base"
      >
        {{ $t('bulk.title') }}
      </h1>
      <span
        v-if="!tb.result.value"
        class="text-detail text-(--app-text-muted) tabular-nums max-md:hidden"
      >
        {{ $t('bulk.count', count) }} · {{ $t('bulk.max', { n: max }) }}
      </span>
      <span class="flex-1" />
      <template v-if="!tb.result.value && count > 0">
        <span
          v-if="blocker"
          id="bulk-blocker"
          class="truncate text-detail text-(--app-text-muted) max-lg:sr-only"
          data-bulk-blocker
          >{{ blocker }}</span
        >
        <UButton
          color="primary"
          :loading="tb.sending.value"
          :aria-disabled="blocker ? 'true' : undefined"
          :aria-describedby="blocker ? 'bulk-blocker' : undefined"
          :class="blocker ? 'opacity-50' : ''"
          data-bulk-schedule
          @click="schedule"
        >
          {{
            tb.undated.value === count
              ? $t('bulk.schedule.saveDrafts', { n: count }, count)
              : count === 1
                ? $t('bulk.schedule.buttonOne')
                : $t('bulk.schedule.button', { n: count })
          }}
        </UButton>
      </template>
    </header>

    <div class="mx-auto w-full max-w-[75rem] space-y-4 px-gutter pt-6 pb-16 max-md:pt-4">
      <BulkSummary
        v-if="tb.result.value"
        :result="tb.result.value"
        :names="names"
        :untexted="untexted"
        :client-path="clientPath"
        :undoing="tb.undoing.value"
        :undo-problem="tb.undoProblem.value"
        @undo="tb.undo"
        @again="tb.again"
      />
      <p v-if="tb.followProblem.value" role="alert" class="text-detail text-(--app-danger)">
        {{ $t('bulk.progress.lost', { message: tb.followProblem.value }) }}
      </p>

      <!-- without the accounts no row can be scheduled, and nothing else would say why -->
      <LoadFailed
        v-if="profilesFailed && profiles.length === 0"
        :text="$t('client.profilesLoadError')"
        @retry="emit('retryProfiles')"
      />

      <!-- the table, until «Programma»: the summary takes its place, «Riprendi la tabella» brings it back -->
      <template v-if="!tb.result.value">
        <p
          v-if="blocker && blockerPressed"
          class="text-detail text-(--app-text-muted) lg:hidden"
          aria-hidden="true"
          data-bulk-blocker-below
        >
          {{ blocker }}
        </p>
        <input
          ref="picker"
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif,video/mp4,video/quicktime,.mov"
          class="sr-only"
          tabindex="-1"
          aria-hidden="true"
          data-bulk-input
          @change="picked"
        />

        <!-- no rows yet: the whole space takes the files -->
        <div
          v-if="count === 0"
          class="flex flex-col items-center justify-center gap-3 rounded-card border-[1.5px] border-dashed px-6 py-16 text-center"
          :class="
            dragOver
              ? 'border-(--app-text) bg-(--app-surface-sunken)'
              : 'border-(--app-border-strong) bg-(--app-surface)'
          "
          data-bulk-drop
          @dragover.prevent="dragOver = true"
          @dragleave="dragOver = false"
          @drop.prevent="dropped"
        >
          <UIcon name="i-lucide-images" class="size-7 text-(--app-text-muted)" aria-hidden="true" />
          <h2 class="text-[15px]/5 font-semibold">{{ $t('bulk.drop.title') }}</h2>
          <!-- a finger cannot drag files here: on a touch screen the sentence says to choose them -->
          <p class="max-w-prose text-detail text-(--app-text-muted)">
            <span class="pointer-coarse:hidden">{{ $t('bulk.drop.text') }}</span>
            <span class="hidden pointer-coarse:inline">{{ $t('bulk.drop.textTouch') }}</span>
          </p>
          <div class="flex flex-wrap justify-center gap-2">
            <UButton
              color="neutral"
              variant="outline"
              icon="i-lucide-upload"
              @click="picker?.click()"
            >
              {{ $t('bulk.drop.choose') }}
            </UButton>
            <UButton
              color="neutral"
              variant="outline"
              icon="i-lucide-file-spreadsheet"
              data-bulk-sheet
              @click="sheetOpen = true"
            >
              {{ $t('bulk.drop.sheet') }}
            </UButton>
          </div>
        </div>

        <template v-else>
          <!-- the tools, for the rows chosen (or all) -->
          <!-- on a computer two groups: the row tools wrap inside theirs, so «Da un foglio» and
               «Aggiungi file» keep the first line whatever the font (system-ui differs by machine);
               on a phone both groups melt into one line that wraps -->
          <div
            class="flex flex-wrap items-center gap-2 md:flex-nowrap md:items-start"
            data-bulk-tools
          >
            <div class="flex min-w-0 flex-1 flex-wrap items-center gap-2 max-md:contents">
              <UCheckbox
                :model-value="
                  tb.allChosen.value ? true : tb.chosen.value.length > 0 ? 'indeterminate' : false
                "
                :aria-label="$t('bulk.head.choose')"
                class="ms-4 me-1"
                data-bulk-choose-all
                @update:model-value="tb.chooseAll($event === true)"
              />
              <span
                class="text-detail text-(--app-text-muted) tabular-nums me-2"
                aria-live="polite"
              >
                {{ $t('bulk.tools.chosen', tb.chosen.value.length) }}
              </span>
              <UButton
                color="neutral"
                variant="outline"
                icon="i-lucide-gallery-horizontal"
                data-bulk-merge
                @click="tb.merge"
              >
                {{ $t('bulk.tools.merge') }}
              </UButton>
              <UButton
                color="neutral"
                variant="outline"
                icon="i-lucide-calendar-clock"
                :loading="tb.slotState.value === 'asking'"
                data-bulk-distribute
                @click="tb.distribute"
              >
                {{
                  tb.chosen.value.length > 0
                    ? $t('bulk.tools.distributeChosen')
                    : $t('bulk.tools.distribute')
                }}
              </UButton>
              <UDropdownMenu :items="allTargetItems" :content="{ align: 'start' }">
                <UButton
                  color="neutral"
                  variant="outline"
                  icon="i-lucide-at-sign"
                  trailing-icon="i-lucide-chevron-down"
                  data-bulk-account-all
                >
                  {{
                    tb.chosen.value.length > 0 ? $t('bulk.target.chosen') : $t('bulk.target.all')
                  }}
                </UButton>
              </UDropdownMenu>
            </div>
            <div class="flex shrink-0 items-center gap-2 max-md:contents">
              <span class="flex-1 md:hidden" />
              <!-- on a computer the sheet is a picture, its name for screen readers and the tooltip;
                 on a phone the buttons wrap anyway, so it keeps its name -->
              <UTooltip :text="$t('bulk.drop.sheet')" :content="{ side: 'bottom' }">
                <UButton
                  color="neutral"
                  variant="outline"
                  icon="i-lucide-file-spreadsheet"
                  :disabled="tb.room.value === 0"
                  data-bulk-sheet
                  @click="sheetOpen = true"
                >
                  <span class="md:sr-only">{{ $t('bulk.drop.sheet') }}</span>
                </UButton>
              </UTooltip>
              <UButton
                color="neutral"
                variant="outline"
                icon="i-lucide-plus"
                :disabled="tb.room.value === 0"
                data-bulk-more
                @click="picker?.click()"
              >
                {{ $t('bulk.drop.more') }}
              </UButton>
            </div>
          </div>

          <div class="space-y-1 text-detail" aria-live="polite">
            <NoteLine v-if="tb.mergeRefused.value" data-bulk-merge-refused>
              {{
                tb.mergeRefused.value === 'many'
                  ? $t('bulk.tools.mergeMany')
                  : $t('bulk.tools.mergeFew')
              }}
            </NoteLine>
            <NoteLine v-if="tb.slotState.value === 'none'" data-bulk-no-slots>
              {{ $t('bulk.tools.noSlots') }}
              <NuxtLink
                v-if="['owner', 'admin', 'manager'].includes(client.myRole)"
                :to="contentSettingsTo"
                class="whitespace-nowrap underline"
                >{{ $t('bulk.tools.contentSettings') }}</NuxtLink
              >
            </NoteLine>
            <NoteLine v-if="tb.slotState.value === 'short'">{{
              $t('bulk.tools.slotsShort', tb.slotsLeft.value)
            }}</NoteLine>
            <p
              v-if="tb.slotState.value === 'failed'"
              role="alert"
              class="text-detail text-(--app-danger)"
            >
              {{ $t('bulk.tools.slotsFailed') }}
            </p>
            <p
              v-if="uploading"
              class="text-detail text-(--app-text-muted) tabular-nums"
              data-bulk-uploads
            >
              {{ $t('bulk.upload.overall', { done: readyCount, n: fileCount }) }}
            </p>
            <NoteLine v-if="tb.leftOut.value > 0">{{
              $t('bulk.upload.leftOut', tb.leftOut.value)
            }}</NoteLine>
            <p
              v-for="item in tb.refused.value"
              :key="item.key"
              class="text-detail text-(--app-danger)"
            >
              {{ $t('bulk.upload.refused', { name: item.name, reason: item.message ?? '' }) }}
            </p>
            <NoteLine v-if="tb.undated.value > 0" data-bulk-undated>
              {{ $t('bulk.schedule.undated', tb.undated.value) }}
            </NoteLine>
            <p v-if="tb.sendProblem.value" role="alert" class="text-detail text-(--app-danger)">
              {{ $t('bulk.schedule.failed', { message: tb.sendProblem.value }) }}
            </p>
          </div>

          <div
            class="@container rounded-card border border-(--app-border) bg-(--app-surface)"
            :class="dragOver ? 'outline-2 outline-dashed outline-(--app-text)' : ''"
            @dragover.prevent="dragOver = true"
            @dragleave="dragOver = false"
            @drop.prevent="dropped"
          >
            <!-- the columns of BulkRow, the same template (the time field is 10 rem) -->
            <div
              class="hidden min-h-9 grid-cols-[1.5rem_3.5rem_7.5rem_minmax(0,1fr)_10.5rem_11.5rem_10rem_2.25rem] items-center gap-x-3 border-b border-(--app-border) px-4 text-caption font-medium text-(--app-text-muted) @min-[60rem]:grid"
              aria-hidden="true"
            >
              <span />
              <span>{{ $t('bulk.head.file') }}</span>
              <span>{{ $t('bulk.head.type') }}</span>
              <span>{{ $t('bulk.head.caption') }}</span>
              <span>{{ $t('bulk.head.account') }}</span>
              <span>{{ $t('bulk.head.day') }}</span>
              <span>{{ $t('bulk.head.time') }}</span>
              <span />
            </div>
            <ol :aria-label="$t('bulk.title')">
              <BulkRow
                v-for="(row, i) in tb.rows.value"
                :key="row.key"
                :table="tb"
                :row="row"
                :index="i"
                :today="today"
                :targets="targets"
              />
            </ol>
          </div>
        </template>
      </template>
    </div>
    <BulkSheetDialog
      v-model:open="sheetOpen"
      :accounts="sheetAccounts"
      :room="tb.room.value"
      :today="today"
      @add="(rows, files) => void tb.addSheetRows(rows, files)"
    />
  </div>
</template>
