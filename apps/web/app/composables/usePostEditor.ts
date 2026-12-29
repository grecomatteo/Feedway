import type { NewPostStart } from '~/utils/new-post-address'
import type { MediaDto, PostCheckResponse, PostResponse } from '@app/contracts'
import { publishedFps, zonedToInstant } from '@app/domain'
import { META_LIMITS } from '@app/domain/platforms/meta'
import type { FetchError } from 'ofetch'
import type { UploadItem } from './useUploads'
import {
  createAutosave,
  createCheckRunner,
  keepEditorKey,
  nextType,
  confirmSent,
  rememberSent,
  roomFor,
  savesOf,
  savingInThisTab,
  sentByThisTab,
  type ChoiceBody,
  type DraftBody,
  type PostType,
  type SaveState,
  whenToCheck,
} from '../utils/post-editor'

/**
 * The editor of one post (plan 06 Task 5, spec §11.2, §11.9; brief F02): its state, the draft
 * that saves itself, the checks while writing, the uploads of its files and the actions
 * (schedule, back to draft, cancel, delete). The page and its blocks only draw it.
 */

/** A file of the post as the editor shows it. */
export interface EditorFile {
  id: string
  kind: 'image' | 'video' | null
  name: string | null
  /** of the original as uploaded; null when the post does not say it */
  sizeBytes: number | null
  status: 'uploading' | 'processing' | 'ready' | 'failed' | 'deleted'
  width: number | null
  height: number | null
  durationMs: number | null
  /** of the copy that is published: the reel's cover frames (D-60) */
  fps: number | null
  variants: string[]
}

/** A place in the list of files: a file of the library, or one still uploading. */
export interface EditorEntry {
  key: string
  file: EditorFile | null
  /** the upload's key in the workspace's store, while the file has no media yet */
  upload: string | null
  /** the file uploaded here is the same as one already in the library (D-120.3) */
  duplicateOf?: { id: string; name: string } | null
}

export type WorkspaceRoleName = WorkspaceView['myRole']
const PUBLISHERS: readonly WorkspaceRoleName[] = ['owner', 'admin', 'manager', 'publisher']
const MANAGERS: readonly WorkspaceRoleName[] = ['owner', 'admin', 'manager']

export const fromMedia = (m: MediaDto): EditorFile => ({
  id: m.id,
  kind: m.kind,
  name: m.originalName,
  sizeBytes: m.sizeBytes,
  status: m.status,
  width: m.width,
  height: m.height,
  durationMs: m.durationMs,
  fps: publishedFps(m.fps, m.checks?.warnings ?? []),
  variants: m.variants.map((v) => v.purpose),
})

const fromPostMedia = (m: PostResponse['media'][number]): EditorFile => ({
  id: m.id,
  kind: m.kind,
  name: m.originalName,
  sizeBytes: m.sizeBytes,
  status: m.status,
  width: m.width,
  height: m.height,
  durationMs: m.durationMs,
  fps: m.fps,
  variants: m.variants,
})

/** The day and the time the editor proposes: the client's time (or 14:00, Matteo 25/11), today if still ahead. */
export function proposedWhen(defaultTime: string | null, timeZone: string, now = new Date()) {
  const time = defaultTime ?? '14:00'
  const parts: Record<string, string> = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  )
  const part = (type: string) => parts[type] ?? '00'
  const today = `${part('year')}-${part('month')}-${part('day')}`
  const nowTime = `${part('hour')}:${part('minute')}`
  if (nowTime < time) return { localDate: today, localTime: time }
  const tomorrow = new Date(`${today}T12:00:00Z`)
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1)
  return { localDate: tomorrow.toISOString().slice(0, 10), localTime: time }
}

interface ErrorBody {
  error?: { code?: string; reason?: string; report?: PostCheckResponse; message?: string }
}
const bodyOf = (e: unknown) => (e as FetchError<ErrorBody> | undefined)?.data?.error
const isConflict = (e: unknown) => bodyOf(e)?.reason === 'post_version_conflict'
/** the post went to «Eliminati» in another tab or by another person (plan 09 Scelta 12) */
const isTrashed = (e: unknown) => bodyOf(e)?.reason === 'post_trashed'

export function usePostEditor(opts: {
  client: Ref<WorkspaceView>
  postId: string | null
  /** the profile of the context (`?profilo=`): its accounts start ticked */
  profileKey: string | null
  profiles: Ref<WorkspaceProfile[]>
  /** a new post's day, time and type from its address (plan 09 Task 4); the files go apart */
  start?: NewPostStart | null
}) {
  const org = useOrganization()
  const { call, failure } = useApi()
  const { t } = useI18n()
  const notice = useNotice()
  const trasher = useTrash()
  const workspaceId = opts.client.value.id
  const base = org.api(`/workspaces/${encodeURIComponent(workspaceId)}`)
  // a file of the post the worker has just made ready (or failed): its tile and the checks
  // follow, so «In attesa del file N» does not stay after the file is ready (D-80.1)
  const uploads = useUploads(workspaceId, {
    shown: true,
    onChange: (media) => {
      if (media && updateFiles(media)) askChecks()
    },
  })

  const role = computed(() => opts.client.value.myRole)
  const may = computed(() => ({
    draft: role.value !== 'viewer',
    publish: PUBLISHERS.includes(role.value),
    manageOthers: MANAGERS.includes(role.value),
  }))

  // ---- state ----
  /** The last image chosen as the cover, or read with a saved post, as the library has it. */
  const coverFile = ref<EditorFile | null>(null)
  /** That image, while it is the post's cover. */
  const chosenCover = computed(() => {
    const c = cover.value
    return c?.source === 'image' && coverFile.value?.id === c.mediaId ? coverFile.value : null
  })
  const post = ref<PostResponse | null>(null)
  const loadState = ref<'loading' | 'ready' | 'missing' | 'error'>(
    opts.postId ? 'loading' : 'ready',
  )
  const type = ref<PostType | null>(null)
  /** the person chose the type: the editor never changes it again (D-60, D-71) */
  const typeChosen = ref(false)
  const entries = ref<EditorEntry[]>([])
  const caption = reactive<{ common: string; instagram?: string; facebook?: string }>({
    common: '',
  })
  const split = ref(false)
  const destinations = ref<string[]>([])
  const when = ref<{ localDate: string; localTime: string } | null>(null)
  /**
   * The day is the editor's proposal, never chosen by the person: a new time takes the first day
   * that has it, today when it is still ahead (D-131.4), as the proposal did.
   */
  const dayProposed = ref(false)
  /** «Programma» or «Pubblica subito» (Scelta 2): not saved, the date stays for «Programma» */
  const mode = ref<'at' | 'now'>('at')
  const shareToFeed = ref(true)
  const choices = ref<ChoiceBody[]>([])
  const cover = ref<DraftBody['cover']>(null)
  const labelIds = ref<string[]>([])
  /** «Invita in collaborazione» (D-125): Instagram usernames, as the editor keeps them */
  const collaborators = ref<string[]>([])
  const timeZone = ref('Europe/Rome')

  const save = ref<SaveState>({
    status: 'idle',
    postId: null,
    version: null,
    dirty: false,
    savedAt: null,
    error: null,
  })
  const report = ref<PostCheckResponse | null>(null)
  /** the files the report was made on: its indices point into these (the preview, Task 6) */
  const reportMedia = ref<string[]>([])
  const checking = ref(false)
  /** «Programma» was pressed once: what is missing is then a fault, in red (review 1/12, 22) */
  const tried = ref(false)
  const checkProblem = ref<string | null>(null)
  /** the checks got no answer: the network is gone, they start again when it comes back */
  const checksOffline = ref(false)
  /** the answer of a «Programma» or «Salva modifiche» the server refused */
  const actionProblem = ref<string | null>(null)
  const acting = ref<
    | null
    | 'schedule'
    | 'publishNow'
    | 'unschedule'
    | 'cancel'
    | 'delete'
    | 'saveScheduled'
    | 'restore'
  >(null)
  /**
   * In «Eliminati» (plan 09 Scelta 12): read only, with «Ripristina». `trashedMeanwhile`: a save
   * of this tab was refused because it went there while the editor was open.
   */
  const trashedMeanwhile = ref(false)
  const trashed = computed(() => trashedMeanwhile.value || (post.value?.trashedAt ?? null) !== null)

  // a post in preparation opened with «Modifica» (R13) is changed as a scheduled one
  const status = computed(() => {
    const p = post.value
    if (!p) return 'draft'
    return p.status === 'publishing' && isPanelEditable(p) ? 'scheduled' : p.status
  })
  const mine = computed(() => !post.value || post.value.createdBy === org.me.value?.id)
  /** what this person may change of this post (§10.2) */
  const editable = computed(() => {
    if (!may.value.draft || opts.client.value.archivedAt) return false
    if (trashed.value) return false
    if (!mine.value && !may.value.manageOthers) return false
    if (status.value === 'cancelled') return false
    if (status.value === 'scheduled') return may.value.publish
    return true
  })
  /** a cancelled post goes away with «Elimina post»; not in an archived client (D-70) */
  const mayDelete = computed(
    () =>
      status.value === 'cancelled' &&
      !trashed.value &&
      may.value.draft &&
      !opts.client.value.archivedAt &&
      (mine.value || may.value.manageOthers),
  )

  const files = computed(() => entries.value.flatMap((e) => (e.file ? [e.file] : [])))
  const kinds = computed(() => entries.value.map((e) => ({ kind: entryKind(e) })))
  function entryKind(e: EditorEntry): 'image' | 'video' | null {
    if (e.file) return e.file.kind
    const item = uploadItem(e)
    return item?.kind ?? null
  }
  const uploadItem = (e: EditorEntry): UploadItem | null =>
    e.upload ? (uploads.items.value.find((i) => i.key === e.upload) ?? null) : null

  /** What a save sends: the type the editor shows, `photo` while none (D-71). */
  function body(): DraftBody {
    const captionBody: DraftBody['caption'] = { common: caption.common }
    if (split.value) {
      if (caption.instagram !== undefined) captionBody.instagram = caption.instagram
      if (caption.facebook !== undefined) captionBody.facebook = caption.facebook
    }
    return {
      type: type.value ?? 'photo',
      mediaIds: files.value.map((f) => f.id),
      caption: captionBody,
      destinations: destinations.value.map((accountId) => ({ accountId })),
      when: when.value,
      shareToFeed: shareToFeed.value,
      choices: choices.value,
      // a reel's cover stays only while there are files (handoff B2)
      cover: files.value.length > 0 ? cover.value : null,
      labelIds: labelIds.value,
      instagramCollaborators: collaborators.value,
    }
  }

  // ---- saving ----
  const asPost = (p: PostResponse) => {
    post.value = p
    timeZone.value = p.timezone
    // a file deleted from the library meanwhile says so on its tile
    for (const e of entries.value) {
      if (!e.file) continue
      const fresh = p.media.find((m) => m.id === e.file?.id)
      if (fresh) e.file = fromPostMedia(fresh)
    }
    return { id: p.id, version: p.version }
  }
  const autosave = createAutosave({
    body,
    create: async (b) => asPost(await call<PostResponse>('POST', `${base}/posts`, b)),
    update: async (id, version, b) => {
      // kept before it leaves: an answer lost on the way still says what this tab wrote
      const key = rememberSent(id, b)
      const saving = call<PostResponse>('PATCH', `${base}/posts/${encodeURIComponent(id)}`, {
        ...b,
        version,
      })
      savingInThisTab(id, saving)
      const saved = asPost(await saving)
      confirmSent(id, key)
      return saved
    },
    // a post gone to «Eliminati» stops the saving too, with its own message
    isConflict: (e) => isConflict(e) || isTrashed(e),
    isLost: (e) => failure(e).status === 0,
    // a 409 on a post whose content, saved by this person, is one this tab sent: the version
    // this tab kept was old (an answer lost on a slow network, D-120.1; D-131.1), not another
    // person's change. Anything else is a conflict
    recover: async (id, version) => {
      const now = await call<PostResponse>('GET', `${base}/posts/${encodeURIComponent(id)}`)
      const mine = org.me.value?.id
      return now.trashedAt === null &&
        mine !== undefined &&
        now.updatedBy === mine &&
        now.version > version &&
        sentByThisTab(id, bodyOfPost(now))
        ? { id: now.id, version: now.version }
        : null
    },
    onState: (s) => {
      save.value = s
      if (s.status === 'conflict' && isTrashed(s.error)) trashedMeanwhile.value = true
      // the address follows the draft once it exists, without a new page
      // not while the person leaves: the new address would cancel where they are going
      if (s.postId && !opts.postId && !replaced && !leaving) {
        replaced = true
        keepEditorKey(s.postId)
        void navigateTo(
          {
            path: org.to(
              `/spazi/${encodeURIComponent(opts.client.value.slug)}/post/${encodeURIComponent(s.postId)}`,
            ),
          },
          { replace: true },
        )
      }
    },
  })
  let replaced = false
  let leaving = false

  /** Something the person changed: save (a draft) and check again. */
  function touched() {
    if (!editable.value) return
    actionProblem.value = null
    autosave.changed()
    askChecks()
  }

  // ---- checks ----
  const checks = createCheckRunner<
    { mediaIds: string[] } & Record<string, unknown>,
    { report: PostCheckResponse; mediaIds: string[] }
  >({
    run: async (b) => ({
      report: await call<PostCheckResponse>('POST', `${base}/post-checks`, b),
      mediaIds: b.mediaIds,
    }),
    onReport: (r) => {
      report.value = r.report
      reportMedia.value = r.mediaIds
      checkProblem.value = null
      checksOffline.value = false
    },
    onError: (e) => {
      // the report of an older body is not shown as if it were still true (P2 of the review)
      report.value = null
      reportMedia.value = []
      const f = failure(e)
      checksOffline.value = f.code === 'NETWORK'
      checkProblem.value = checksOffline.value ? null : f.message
    },
    onBusy: (b) => (checking.value = b),
  })
  /** nothing is scheduled in an archived client (D-70): no checks to run, the summary says so */
  const archived = computed(() => opts.client.value.archivedAt !== null)
  /**
   * The checks answer who may change the post (a Viewer gets 404, an Editor on another person's
   * post 403): the others read it and its preview is drawn as it is saved, with no red failure.
   */
  const mayCheck = computed(
    () =>
      may.value.draft &&
      !archived.value &&
      (mine.value || may.value.manageOthers || may.value.publish),
  )
  /** a draft kept without a day: the checks need one, and the page says so */
  const waitsForDay = computed(() => mayCheck.value && mode.value === 'at' && !when.value)
  function askChecks() {
    const b = body()
    if (!mayCheck.value) return
    if (waitsForDay.value) return
    checks.request({
      type: b.type,
      mediaIds: b.mediaIds,
      caption: b.caption,
      destinations: b.destinations,
      when: whenToCheck({
        mode: mode.value,
        when: when.value,
        saved: status.value === 'scheduled' ? (post.value ?? null) : null,
        now: new Date(),
      }),
      shareToFeed: b.shareToFeed,
      choices: b.choices,
      instagramCollaborators: b.instagramCollaborators,
      ...(b.cover ? { cover: b.cover } : {}),
      ...(save.value.postId ? { postId: save.value.postId } : {}),
    })
  }

  // ---- the type ----
  function chooseType(next: PostType) {
    type.value = next
    typeChosen.value = true
    touched()
  }
  /**
   * A draft prepared from the plan opens with the type of the plan (spec §11.12): a person chose
   * it there, so it counts as chosen, the files do not change it. Only while nothing else chose.
   */
  function takePlanType(planned: PostType) {
    if (typeChosen.value || entries.value.length > 0) return
    type.value = planned
    typeChosen.value = true
  }
  function followFiles() {
    type.value = nextType(type.value, typeChosen.value, kinds.value)
  }

  // ---- files ----
  let entryKeys = 0
  const newKey = () => `e${String(++entryKeys)}`
  let alive = true

  /**
   * The files of the post still being prepared that no upload of this tab follows: sent from
   * the chat or from a client's link (test of 0.20.0, point 4). Asked every few seconds until
   * ready or failed, so the tile and the checks follow without a reload.
   */
  const foreignProcessing = computed(() => [
    ...entries.value.flatMap((entry) =>
      entry.file && entry.file.status === 'processing' && !uploadItem(entry) ? [entry.file.id] : [],
    ),
    // the cover too, also when it was uploaded here: it is asked only while it is the cover
    ...(chosenCover.value?.status === 'processing' ? [chosenCover.value.id] : []),
  ])
  /** The tiles and the cover of this file, as the library has it now; true when its state moved. */
  function updateFiles(media: MediaDto): boolean {
    let moved = false
    for (const entry of entries.value)
      if (entry.file?.id === media.id && entry.file.status !== media.status) {
        entry.file = fromMedia(media)
        moved = true
      }
    if (coverFile.value?.id === media.id && coverFile.value.status !== media.status) {
      coverFile.value = fromMedia(media)
      moved = true
    }
    return moved
  }
  let watchingFiles = false
  const isAlive = () => alive
  async function followForeignFiles() {
    if (watchingFiles) return
    watchingFiles = true
    let misses = 0
    // deleted meanwhile: the checks say it; the others are still asked
    const gone = new Set<string>()
    const asked = () => foreignProcessing.value.filter((id) => !gone.has(id))
    try {
      for (let round = 0; alive && asked().length > 0; round++) {
        await new Promise((r) => setTimeout(r, round < 10 ? 3000 : 10_000))
        for (const id of asked()) {
          // the editor closed during the wait
          if (!isAlive()) return
          try {
            updateFiles(await call<MediaDto>('GET', `${base}/media/${encodeURIComponent(id)}`))
          } catch (error) {
            const status = failure(error).status
            if (status === 404) gone.add(id)
            // no longer allowed: nothing more to ask
            else if (status === 401 || status === 403) return
            // a network that stays down stops asking after a few minutes
            else if (++misses > 30) return
          }
        }
      }
    } finally {
      watchingFiles = false
    }
  }
  // a file of the post settled, whoever said it (this poll, an upload, a save's answer): the
  // checks run again even with the same body, since the server's answer is what changes
  watch(
    () =>
      [...entries.value.map((e) => e.file), chosenCover.value].flatMap((f) =>
        f ? [{ id: f.id, status: f.status }] : [],
      ),
    (now, before) => {
      const was = new Map(before.map((f) => [f.id, f.status]))
      if (now.some((f) => was.get(f.id) === 'processing' && f.status !== 'processing')) {
        checks.forget()
        askChecks()
      }
    },
  )
  watch(
    () => foreignProcessing.value.join(','),
    (ids) => {
      if (ids !== '' && import.meta.client) void followForeignFiles()
    },
  )

  /**
   * Files from the computer into the post; into `folderId` of the library when given (D-103).
   * Only as many as fit in the 10 of a post (D-118): the others are not sent, and said.
   */
  async function addFiles(list: readonly File[], folderId: string | null = null) {
    if (!editable.value || list.length === 0) return
    // the files of an earlier «Carica» still being checked count too; a file the browser
    // refuses takes no place, so the cut is made by the uploads, after their checks
    const free = Math.max(0, MAX_FILES - entries.value.length - sending)
    if (free === 0) {
      leftOut.value = list.length
      return
    }
    sending += free
    const items = await uploads
      .add(
        list,
        folderId,
        (media) => {
          attached(media)
        },
        { room: free },
      )
      .finally(() => {
        sending -= free
      })
    leftOut.value = list.length - items.length
    for (const item of items)
      if (item.state !== 'rejected')
        entries.value.push({ key: newKey(), file: null, upload: item.key })
    // a refused file says why in the uploads, and stays out of the post
    refused.value = items.filter((i) => i.state === 'rejected')
    followFiles()
    touched()
  }
  const refused = ref<UploadItem[]>([])
  /** At most 10 files in a post, as on Instagram and Facebook (D-48, D-51, D-118). */
  const MAX_FILES = META_LIMITS.instagramCarouselMaxItems.value
  /** the files of the last «Carica» or choice that did not fit in the post */
  const leftOut = ref(0)
  let sending = 0
  /** how many files the post still takes */
  const room = computed(() => Math.max(0, MAX_FILES - entries.value.length))

  /** Uploads taken out of the post that may still finish: they must not come back in. */
  const dropped = new Set<string>()
  function dropUpload(item: UploadItem | null) {
    if (!item || item.media) return
    dropped.add(item.key)
    void uploads.cancel(item)
  }

  /** A file of this editor reached the library. */
  function attached(media: MediaDto) {
    const gone = uploads.items.value.find((i) => dropped.has(i.key) && i.media?.id === media.id)
    if (gone) return
    if (!alive) {
      attachLater(media)
      return
    }
    const entry = entries.value.find((e) => uploadItem(e)?.media?.id === media.id)
    if (entry) {
      entry.duplicateOf = uploadItem(entry)?.duplicateOf ?? null
      entry.file = fromMedia(media)
      entry.upload = null
    } else entries.value.push({ key: newKey(), file: fromMedia(media), upload: null })
    followFiles()
    touched()
  }

  /**
   * The editor was closed while the file uploaded: it goes into the post all the same, as the
   * last file (D-21, Matteo: «non devo restare sulla pagina»). One at a time, with the version
   * read; with no draft yet the draft is made with it.
   */
  let later: Promise<unknown> = Promise.resolve()
  function attachLater(media: MediaDto) {
    later = later
      .then(async () => {
        const id = save.value.postId
        if (!id) {
          const made = await call<PostResponse>('POST', `${base}/posts`, {
            ...body(),
            type: nextType(type.value, typeChosen.value, [...kinds.value, { kind: media.kind }]),
            mediaIds: [...files.value.map((f) => f.id), media.id],
          })
          save.value = { ...save.value, postId: made.id, version: made.version }
          return
        }
        for (let tries = 0; tries < 2; tries++) {
          const now = await call<PostResponse>('GET', `${base}/posts/${encodeURIComponent(id)}`)
          // a draft filled meanwhile in another editor keeps its 10 (D-118): the file stays in the library
          if (now.status !== 'draft' || now.media.length >= MAX_FILES) return
          try {
            await call<PostResponse>('PATCH', `${base}/posts/${encodeURIComponent(id)}`, {
              version: now.version,
              mediaIds: [...now.media.map((m) => m.id), media.id],
            })
            return
          } catch (e) {
            if (!isConflict(e)) return
          }
        }
      })
      .catch(() => undefined)
  }

  function addFromLibrary(list: readonly MediaDto[]) {
    if (!editable.value) return
    const have = new Set(files.value.map((f) => f.id))
    const { kept, leftOut: out } = roomFor(
      list.filter((m) => !have.has(m.id)),
      entries.value.length + sending,
      MAX_FILES,
    )
    leftOut.value = out
    for (const m of kept) entries.value.push({ key: newKey(), file: fromMedia(m), upload: null })
    followFiles()
    touched()
  }

  /**
   * «Sostituisci» of a reel's only video (screen 09, B4): the new file takes the place of every
   * file of the post, and the type stays. A file refused by the browser's checks leaves the post
   * as it was; one that fails later shows its error, and the old video is still in the library.
   */
  function dropEntries() {
    for (const x of entries.value) dropUpload(uploadItem(x))
    entries.value = []
  }
  async function replaceFiles(list: readonly File[]) {
    if (!editable.value || list.length === 0) return
    const items = await uploads.add(list.slice(0, 1), null, (media) => {
      attached(media)
    })
    refused.value = items.filter((i) => i.state === 'rejected')
    const ok = items.filter((i) => i.state !== 'rejected')
    if (ok.length === 0) return
    dropEntries()
    for (const item of ok) entries.value.push({ key: newKey(), file: null, upload: item.key })
    followFiles()
    touched()
  }
  function replaceFromLibrary(list: readonly MediaDto[]) {
    if (!editable.value || list.length === 0) return
    dropEntries()
    addFromLibrary(list.slice(0, 1))
  }

  function move(key: string, by: -1 | 1) {
    const i = entries.value.findIndex((e) => e.key === key)
    const j = i + by
    if (i < 0 || j < 0 || j >= entries.value.length) return
    const list = [...entries.value]
    const [moved] = list.splice(i, 1)
    if (moved) list.splice(j, 0, moved)
    entries.value = list
    touched()
  }
  function moveTo(key: string, index: number) {
    const i = entries.value.findIndex((e) => e.key === key)
    if (i < 0 || i === index) return
    const list = [...entries.value]
    const [moved] = list.splice(i, 1)
    if (moved) list.splice(Math.max(0, Math.min(index, list.length)), 0, moved)
    entries.value = list
    touched()
  }
  function removeEntry(key: string) {
    const e = entries.value.find((x) => x.key === key)
    if (!e) return
    // a file still uploading stops; one already in the library stays there
    dropUpload(uploadItem(e))
    entries.value = entries.value.filter((x) => x.key !== key)
    leftOut.value = 0
    followFiles()
    touched()
  }

  // ---- caption ----
  function setSplit(on: boolean) {
    split.value = on
    // the tabs start from a copy of the common text (design E1)
    if (on) {
      caption.instagram ??= caption.common
      caption.facebook ??= caption.common
    }
    touched()
  }

  // ---- choices of the warnings ----
  /** `crop`: the box of a «Ritaglia», in fractions of the original (D-61). */
  function choose(key: string, option: string | null, crop?: ChoiceBody['crop']) {
    const rest = choices.value.filter((c) => c.key !== key)
    choices.value =
      option === null ? rest : [...rest, crop ? { key, option, crop } : { key, option }]
    touched()
  }

  // ---- the reel: its cover and the feed (D-60, §9.1) ----
  function setCover(next: DraftBody['cover'], fromUpload = false) {
    // the person chose another cover: an upload still going no longer becomes it
    if (!fromUpload) coverUpload.value = null
    cover.value = next
    touched()
  }
  /** The labels of the post, all of them (§11.7). */
  function setLabels(ids: string[]) {
    labelIds.value = ids
    touched()
  }
  function setShareToFeed(on: boolean) {
    shareToFeed.value = on
    touched()
  }
  /** The names invited to collaborate on Instagram, all of them (D-125). */
  function setCollaborators(names: string[]) {
    collaborators.value = names
    touched()
  }
  /** A cover uploaded from the editor: it becomes the cover once in the library. */
  const coverUpload = ref<string | null>(null)
  /** the upload's own picture, while the library has no copy of it yet */
  const coverPreview = ref<string | null>(null)
  async function uploadCover(file: File) {
    if (!editable.value) return
    const [item] = await uploads.add([file], null, (media) => {
      if (coverUpload.value !== item?.key) return
      coverUpload.value = null
      if (!alive) {
        coverLater(media.id)
        return
      }
      coverFile.value = fromMedia(media)
      coverPreview.value = item.preview?.url ?? null
      setCover({ source: 'image', mediaId: media.id }, true)
    })
    coverUpload.value = item && item.state !== 'rejected' ? item.key : null
    return item
  }
  /** The picture of the cover chosen as an image: its copy, or the upload's while it is made. */
  const coverSrc = computed(() => {
    const c = cover.value
    if (c?.source !== 'image') return null
    const f = coverFile.value
    if (f?.id === c.mediaId && !f.variants.includes('ig_feed'))
      return (
        coverPreview.value ?? (f.variants.includes('thumbnail') ? fileUrl(f.id, 'thumbnail') : null)
      )
    return fileUrl(c.mediaId, 'ig_feed')
  })
  /**
   * The editor was closed while the cover uploaded: it becomes the draft's cover all the same,
   * as the files do (D-21), while the post is still a draft reel.
   */
  function coverLater(mediaId: string) {
    later = later
      .then(async () => {
        const id = save.value.postId
        if (!id) return
        for (let tries = 0; tries < 2; tries++) {
          const now = await call<PostResponse>('GET', `${base}/posts/${encodeURIComponent(id)}`)
          if (now.status !== 'draft' || now.type !== 'reel') return
          try {
            await call<PostResponse>('PATCH', `${base}/posts/${encodeURIComponent(id)}`, {
              version: now.version,
              cover: { source: 'image', mediaId },
            })
            return
          } catch (e) {
            if (!isConflict(e)) return
          }
        }
      })
      .catch(() => undefined)
  }
  const fileUrl = (id: string, variant: string) =>
    `${base}/media/${encodeURIComponent(id)}/file/${variant}`

  // ---- loading ----
  async function load() {
    if (!opts.postId) {
      start()
      return
    }
    loadState.value = 'loading'
    try {
      // the last save of an editor of this post just closed in this tab goes first (D-131.1)
      await savesOf(opts.postId)
      const p = await call<PostResponse>('GET', `${base}/posts/${encodeURIComponent(opts.postId)}`)
      fill(p)
      loadState.value = 'ready'
      // before the checks: a cover ready in between would leave their answer behind
      await readCover()
      askChecks()
    } catch (e) {
      loadState.value = failure(e).status === 404 ? 'missing' : 'error'
    }
  }

  /** The saved cover as the library has it: one still being prepared is then followed. */
  async function readCover() {
    const c = cover.value
    if (c?.source !== 'image') return
    try {
      const media = await call<MediaDto>('GET', `${base}/media/${encodeURIComponent(c.mediaId)}`)
      if (cover.value?.source === 'image' && cover.value.mediaId === media.id)
        coverFile.value = fromMedia(media)
    } catch {
      // deleted, or not for this person to see: the checks say what they can
    }
  }

  function fill(p: PostResponse) {
    asPost(p)
    // a saved post keeps the day it has: only a new post follows the proposed one
    dayProposed.value = false
    // a saved post with files keeps its type, the person saw it; without files the type is
    // chosen again, as on a new post (D-71)
    type.value = p.media.length > 0 ? p.type : null
    typeChosen.value = p.media.length > 0
    entries.value = p.media.map((m) => ({ key: newKey(), file: fromPostMedia(m), upload: null }))
    caption.common = p.caption.common
    split.value = p.caption.instagram !== undefined || p.caption.facebook !== undefined
    if (split.value) {
      caption.instagram = p.caption.instagram ?? p.caption.common
      caption.facebook = p.caption.facebook ?? p.caption.common
    } else {
      delete caption.instagram
      delete caption.facebook
    }
    // an account a person cancelled on the page of the outcome stays out: «Salva modifiche»
    // would schedule it again (R13). One a choice cancelled (another platform skipped) stays
    // in: the checks of the save cancel it again
    destinations.value = p.destinations.filter((d) => !d.cancelledInPanel).map((d) => d.accountId)
    when.value = p.when
    shareToFeed.value = p.shareToFeed
    choices.value = p.choices.map((c) => ({ ...c }))
    cover.value = p.cover
    labelIds.value = [...p.labelIds]
    collaborators.value = [...p.instagramCollaborators]
    autosave.adopt({ id: p.id, version: p.version })
    autosave.pause(p.status !== 'draft')
  }

  /** A new post: the client's time, the profile of the context ticked. */
  function start() {
    // every member reads the agency's zone from `me` (D-78): no request of its own
    timeZone.value = org.organization.value?.timezone ?? timeZone.value
    const asked = opts.start
    if (asked?.day) {
      // the day of the «+» of the calendar: the person chose it there, the time follows it
      const time = asked.time ?? opts.client.value.defaultPostTime ?? '14:00'
      when.value = { localDate: asked.day, localTime: time }
      dayProposed.value = false
      if (!asked.time) void freeSlotOn(asked.day, time)
    } else {
      when.value = proposedWhen(opts.client.value.defaultPostTime ?? null, timeZone.value)
      dayProposed.value = true
    }
    if (asked?.type) takePlanType(asked.type)
    askChecks()
  }
  /**
   * A day without a time: the first free slot of the client on that day (plan 09 Scelta 4), as
   * «Prepara» of the plan does; else the time already set. The answer changes nothing the
   * person has touched meanwhile, and a failure leaves the client's time.
   */
  async function freeSlotOn(day: string, fallback: string) {
    if (!may.value.draft) return
    const startOfDay = zonedToInstant(day, '00:00', timeZone.value).instant
    const after = new Date(Math.max(startOfDay.getTime(), Date.now()))
    try {
      const { slot } = await call<{ slot: { localDate: string; localTime: string } | null }>(
        'GET',
        `${base}/next-free-slot?after=${encodeURIComponent(after.toISOString())}`,
      )
      const now = when.value
      if (
        slot?.localDate === day &&
        now?.localDate === day &&
        now.localTime === fallback &&
        // not once the draft's first save has started: that save already read the time, and
        // the screen would show one the server does not have
        save.value.status === 'idle' &&
        !save.value.postId
      ) {
        when.value = { localDate: day, localTime: slot.localTime }
        askChecks()
      }
    } catch {
      // the client's time stays
    }
  }
  // a draft «Prepara» of the plan has just made, without accounts: they start ticked as on a new
  // post (prova 0.15.0), once, after it is read, and saved; opened again, it stays as it is
  const prepared = ref(opts.postId !== null && takePrepared(opts.postId))
  watch(
    [opts.profiles, loadState],
    ([list, state]) => {
      if (destinations.value.length > 0 || list.length === 0) return
      if (opts.postId && !(prepared.value && state === 'ready' && editable.value)) return
      const profile =
        list.find((p) => p.key === opts.profileKey) ?? (list.length === 1 ? list[0] : undefined)
      if (!profile) return
      // a profile to reconnect is not ticked: «Dove» shows its accounts off (D-93.2)
      destinations.value = reconnecting(opts.client.value, profile.key)
        ? []
        : profile.accounts.filter(selectable).map((a) => a.id)
      if (opts.postId) {
        prepared.value = false
        if (destinations.value.length > 0) touched()
        return
      }
      // a ticked profile is not a content: the draft is not born for it
      askChecks()
    },
    { immediate: true },
  )

  /** «Ricarica» after a conflict: the post as it is now, the local changes dropped. */
  async function reload() {
    const id = save.value.postId
    if (!id) return
    const p = await call<PostResponse>('GET', `${base}/posts/${encodeURIComponent(id)}`)
    fill(p)
    await readCover()
    askChecks()
  }

  // ---- actions ----
  /** the files of the post when an action left: a refusal's report points into these */
  let sent: string[] | null = null
  async function act(
    what: 'schedule' | 'publishNow' | 'unschedule' | 'cancel',
  ): Promise<PostResponse | null> {
    sent = null
    actionProblem.value = null
    acting.value = what
    try {
      if (what === 'schedule' || what === 'publishNow') {
        await autosave.flush()
        if (save.value.status !== 'saved') return null
      }
      const id = save.value.postId
      const version = save.value.version
      if (!id || version === null) return null
      sent = files.value.map((f) => f.id)
      // back to draft keeps what was changed and not saved yet: it is saved on the draft
      const keep = what === 'unschedule' && save.value.dirty
      const p = await call<PostResponse>(
        'POST',
        `${base}/posts/${encodeURIComponent(id)}/${what === 'publishNow' ? 'publish-now' : what}`,
        { version },
      )
      if (keep) {
        asPost(p)
        autosave.adopt({ id: p.id, version: p.version })
        autosave.pause(false)
        autosave.changed()
        await autosave.flush()
      } else fill(p)
      askChecks()
      return p
    } catch (e) {
      failed(e)
      return null
    } finally {
      acting.value = null
    }
  }

  /** «Salva modifiche» of a scheduled post: saved only if the checks pass. */
  async function saveScheduled() {
    sent = null
    actionProblem.value = null
    acting.value = 'saveScheduled'
    autosave.pause(false)
    try {
      await autosave.flush()
      if (save.value.status === 'failed') failed(save.value.error)
      // the post stays on the page: a short confirmation, as the others (D-120.6, D-45)
      else if (save.value.status === 'saved' && !save.value.dirty)
        notice.show({ message: t('posts.actions.changesSaved') })
    } finally {
      autosave.pause(status.value !== 'draft')
      acting.value = null
    }
  }

  /**
   * «Elimina»: to the client's «Eliminati» with no question, and the notice «Bozza eliminata ·
   * Annulla» on the page the editor goes back to (plan 09 Scelta 12).
   */
  async function remove(): Promise<boolean> {
    const id = save.value.postId
    if (!id) return true
    acting.value = 'delete'
    try {
      // what was written last goes with it, so «Annulla» gives it back whole
      if (status.value === 'draft' && editable.value) await autosave.flush()
      autosave.stop()
      await trasher.trash([{ id, workspaceId, cancelled: status.value === 'cancelled' }])
      gone = true
      // read only from now: leaving saves nothing more
      if (post.value) post.value = { ...post.value, trashedAt: new Date().toISOString() }
      return true
    } catch (e) {
      failed(e)
      return false
    } finally {
      acting.value = null
    }
  }

  /** «Ripristina» of a post in «Eliminati»: back as it was, and the editor reads it again. */
  async function restore() {
    const id = save.value.postId ?? post.value?.id
    if (!id) return
    actionProblem.value = null
    acting.value = 'restore'
    try {
      await call('POST', `${base}/posts/restore`, { postIds: [id] })
      trashedMeanwhile.value = false
      const p = await call<PostResponse>('GET', `${base}/posts/${encodeURIComponent(id)}`)
      fill(p)
      await readCover()
      askChecks()
    } catch (e) {
      failed(e)
    } finally {
      acting.value = null
    }
  }

  /**
   * A draft this editor made, left without text, files, labels and collaborators (the day and the accounts the
   * editor proposed do not count, D-124.14): leaving takes it away as if never born. Not while
   * a file is still uploading into it (it would find no draft, D-21), nor once it is saved by
   * someone else or deleted.
   */
  const leftEmpty = () =>
    !opts.postId &&
    !gone &&
    save.value.postId !== null &&
    status.value === 'draft' &&
    !trashed.value &&
    entries.value.length === 0 &&
    coverUpload.value === null &&
    labelIds.value.length === 0 &&
    collaborators.value.length === 0 &&
    [caption.common, caption.instagram ?? '', caption.facebook ?? ''].every((x) => x.trim() === '')
  let gone = false
  /** The draft left empty goes: after the saves on their way, so none brings it back. */
  async function discardIfEmpty() {
    if (!leftEmpty()) return
    await autosave.flush()
    const id = save.value.postId
    if (!id || !leftEmpty()) return
    autosave.stop()
    gone = true
    try {
      await call('DELETE', `${base}/posts/${encodeURIComponent(id)}`)
    } catch {
      // the night takes an empty draft after 24 hours; one with a note stays, as it should
    }
  }
  /** The tab closes: the request goes on after the page is gone (`keepalive`). */
  function discardOnClose() {
    if (!leftEmpty() || save.value.status === 'saving' || save.value.dirty) return
    const id = save.value.postId
    if (!id) return
    gone = true
    autosave.stop()
    void fetch(`${base}/posts/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      keepalive: true,
      credentials: 'same-origin',
      headers: { 'x-app-request': '1' },
    }).catch(() => undefined)
  }

  function failed(e: unknown) {
    const b = bodyOf(e)
    if (isTrashed(e)) trashedMeanwhile.value = true
    if (b?.report) {
      report.value = b.report
      reportMedia.value = sent ?? files.value.map((f) => f.id)
    }
    if (isConflict(e)) save.value = { ...save.value, status: 'conflict' }
    actionProblem.value =
      b?.reason === 'post_not_schedulable'
        ? t(mode.value === 'now' ? 'posts.actions.notPublishable' : 'posts.actions.notSchedulable')
        : failure(e).message
  }

  /** «Carosello, 2 foto», «Post con 2 foto», «Reel»: what goes out on an account (screen 08). */
  function whatGoesOut(platform: string, format: string, media: readonly number[]): string {
    // the indices are of the files the report was made on, not of the editor's tiles
    const kinds = media.map((i) => files.value.find((f) => f.id === reportMedia.value[i])?.kind)
    const photos = kinds.filter((k) => k === 'image').length
    if (format === 'multi_photo')
      return photos === kinds.length
        ? t('posts.summary.postWithPhotos', { n: photos }, photos)
        : t('posts.summary.postWithFiles', { n: kinds.length }, kinds.length)
    const label = t(`rules.formats.${platform}.${format}`)
    if (format !== 'carousel') return label
    const count =
      photos === kinds.length
        ? t('posts.summary.photos', { n: photos }, photos)
        : kinds.every((k) => k === 'video')
          ? t('posts.summary.videos', { n: kinds.length }, kinds.length)
          : t('posts.summary.files', { n: kinds.length }, kinds.length)
    return `${label}, ${count}`
  }

  // ---- the page around ----
  function hidden() {
    if (document.visibilityState === 'hidden' && status.value === 'draft') void autosave.flush()
    else if (document.visibilityState === 'visible' && stalled.value) online()
  }
  /** The network is back: the checks start again, and a draft that could not be saved is saved. */
  function online() {
    if (checksOffline.value) askChecks()
    if (save.value.status === 'failed' && status.value === 'draft' && editable.value)
      void autosave.flush()
  }
  /**
   * Feedway unreachable while the phone is online (a restart, a proxy): no «online» ever comes, so
   * the checks and the save are tried again on their own, waiting longer each time (review 0.20.0).
   */
  const stalled = computed(
    () =>
      checksOffline.value ||
      (save.value.status === 'failed' && status.value === 'draft' && editable.value),
  )
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let retries = 0
  function retryLater() {
    clearTimeout(retryTimer)
    retryTimer = setTimeout(
      () => {
        if (!alive || !stalled.value) return
        retries++
        online()
        retryLater()
      },
      Math.min(60_000, 5_000 * 2 ** retries),
    )
  }
  watch(stalled, (now) => {
    if (now) {
      retryLater()
      return
    }
    clearTimeout(retryTimer)
    retries = 0
  })
  onMounted(() => {
    void load()
    document.addEventListener('visibilitychange', hidden)
    window.addEventListener('online', online)
  })
  onBeforeUnmount(() => {
    alive = false
    clearTimeout(retryTimer)
    document.removeEventListener('visibilitychange', hidden)
    window.removeEventListener('online', online)
    checks.stop()
    // what is left goes with the leaving (the page asked first if it could not); a file that
    // finishes later waits for this save, so it finds the draft it made (P6 of the review)
    if (status.value === 'draft' && !gone) {
      later = later.then(() => autosave.flush()).catch(() => undefined)
      // an editor of this post opened next in this tab reads it after this save (D-131.1)
      if (save.value.postId) savingInThisTab(save.value.postId, later)
    }
  })

  return {
    may,
    post,
    tried,
    loadState,
    load,
    status,
    editable,
    mine,
    mayDelete,
    trashed,
    trashedMeanwhile,
    restore,
    discardIfEmpty,
    discardOnClose,
    type,
    typeChosen,
    takePlanType,
    entries,
    files,
    kinds,
    caption,
    split,
    destinations,
    when,
    dayProposed,
    mode,
    /** «Programma» · «Pubblica subito»: the checks change with it */
    setMode: (next: 'at' | 'now') => {
      if (mode.value === next) return
      mode.value = next
      actionProblem.value = null
      askChecks()
    },
    shareToFeed,
    choices,
    cover,
    labelIds,
    setLabels,
    collaborators,
    setCollaborators,
    timeZone,
    save,
    archived,
    report,
    reportMedia,
    checking,
    checkProblem,
    mayCheck,
    waitsForDay,
    checksOffline,
    actionProblem,
    acting,
    refused,
    leftOut,
    room,
    maxFiles: MAX_FILES,
    uploads,
    uploadItem,
    chooseType,
    addFiles,
    addFromLibrary,
    replaceFiles,
    replaceFromLibrary,
    move,
    moveTo,
    removeEntry,
    setSplit,
    choose,
    setCover,
    setShareToFeed,
    uploadCover,
    coverUpload,
    coverFile,
    touched,
    flush: () => autosave.flush(),
    /** The person leaves the page (or stays after all): the address no longer follows the draft. */
    leaving: (yes: boolean) => {
      leaving = yes
    },
    reload,
    schedule: () => act('schedule'),
    publishNow: () => act('publishNow'),
    whatGoesOut,
    unschedule: () => act('unschedule'),
    cancel: () => act('cancel'),
    saveScheduled,
    remove,
    fileUrl,
    coverSrc,
  }
}

/** The content of a post as a save of the editor writes it, to tell this tab's own (D-131.1). */
function bodyOfPost(p: PostResponse): DraftBody {
  return {
    type: p.type,
    mediaIds: p.media.map((m) => m.id),
    caption: p.caption,
    destinations: p.destinations
      .filter((d) => !d.cancelledInPanel)
      .map((d) => ({ accountId: d.accountId })),
    when: p.when,
    shareToFeed: p.shareToFeed,
    choices: p.choices,
    cover: p.cover,
    labelIds: p.labelIds,
    instagramCollaborators: p.instagramCollaborators,
  }
}

/**
 * The draft «Prepara questo contenuto» has just made (spec §11.12): said by the page that asked
 * for it, read once by the editor that opens it, so its accounts start ticked.
 */
export function markPrepared(postId: string) {
  useState<string | null>('post-prepared', () => null).value = postId
}
function takePrepared(postId: string): boolean {
  const state = useState<string | null>('post-prepared', () => null)
  if (state.value !== postId) return false
  state.value = null
  return true
}

/** An account the post can go to: connected and working (§11.2 point 5). */
export const selectable = (a: ProfileAccount) => a.active && a.health !== 'error'
/** The profile's connection to Meta expired: its accounts wait to be reconnected (D-93.2). */
export const reconnecting = (client: WorkspaceView, profileKey: string) =>
  (client.profiles ?? []).some((p) => p.key === profileKey && p.link === 'reconnect')

export type PostEditor = ReturnType<typeof usePostEditor>
