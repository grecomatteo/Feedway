import type { ShareLinkDto } from '@app/contracts'
import {
  SHARE_LABEL_MAX_LENGTH,
  SHARE_LINKS_PER_WORKSPACE,
  SHARE_PASSWORD_MAX_LENGTH,
  SHARE_PASSWORD_MIN_LENGTH,
} from '@app/domain'
import { formatDate, formatRelative, type DateOptions } from './format-date.ts'

/**
 * The client's links in the panel (plan 10 Task 6, Scelte 2 and 3): the form of «Nuovo link» and
 * «Modifica», what it sends, and the short lines of a row («Testo · Anteprime», «Aperto 3 volte,
 * l'ultima ieri alle 18:04»). The server checks everything again; these checks only say it sooner.
 */

type Translate = (key: string, named?: Record<string, unknown>) => string
type NextDays = 30 | 60 | 90

export interface ShareForm {
  label: string
  caption: boolean
  previews: boolean
  published: boolean
  plan: boolean
  /** «Solo i prossimi giorni»: off means every month the link shows (Scelta 5) */
  limitDays: boolean
  nextDays: NextDays
  /** none: no password; keep: the one the link has; set: `secret` becomes the password */
  password: 'none' | 'keep' | 'set'
  secret: string
  expires: boolean
  /** the last day the link opens, in the agency's zone */
  expiresOn: string
}

export interface ShareRequest {
  label?: string
  options?: ShareLinkDto['options']
  password?: string | null
  expiresOn?: string | null
}

export const newShareForm = (): ShareForm => ({
  label: '',
  caption: true,
  previews: true,
  published: true,
  plan: true,
  limitDays: false,
  nextDays: 30,
  password: 'none',
  secret: '',
  expires: false,
  expiresOn: '',
})

export const formOfLink = (link: ShareLinkDto): ShareForm => ({
  label: link.label,
  caption: link.options.caption,
  previews: link.options.previews,
  published: link.options.published,
  plan: link.options.plan,
  limitDays: link.options.nextDays !== null,
  nextDays: link.options.nextDays ?? 30,
  password: link.locked ? 'keep' : 'none',
  secret: '',
  expires: link.expiresOn !== null,
  expiresOn: link.expiresOn ?? '',
})

/** The first thing to fix, with the field it is about; null when the form can go. */
export function checkShareForm(
  form: ShareForm,
  today: string,
): { field: 'label' | 'password' | 'expiresOn'; key: string } | null {
  const label = form.label.trim()
  if (label.length < 1 || label.length > SHARE_LABEL_MAX_LENGTH)
    return { field: 'label', key: 'share.form.errors.label' }
  if (
    form.password === 'set' &&
    (form.secret.length < SHARE_PASSWORD_MIN_LENGTH ||
      form.secret.length > SHARE_PASSWORD_MAX_LENGTH)
  )
    return { field: 'password', key: 'share.form.errors.password' }
  if (form.expires) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.expiresOn))
      return { field: 'expiresOn', key: 'share.form.errors.day' }
    // wall dates compare as strings; today is still allowed, the link closes at its end
    if (form.expiresOn < today) return { field: 'expiresOn', key: 'share.form.errors.past' }
  }
  return null
}

const optionsOf = (form: ShareForm): ShareLinkDto['options'] => ({
  caption: form.caption,
  previews: form.previews,
  published: form.published,
  plan: form.plan,
  nextDays: form.limitDays ? form.nextDays : null,
})

/**
 * The body of the request: everything for a new link, only what changed for `before`. A password
 * kept is never sent (the panel does not know it); `null` takes it away.
 */
export function shareRequest(form: ShareForm, before?: ShareLinkDto): ShareRequest {
  const label = form.label.trim()
  const options = optionsOf(form)
  const password =
    form.password === 'set' ? form.secret : form.password === 'none' ? null : undefined
  const expiresOn = form.expires ? form.expiresOn : null
  if (!before) return { label, options, password: password ?? null, expiresOn }

  const body: ShareRequest = {}
  if (label !== before.label) body.label = label
  const was = before.options
  if (
    options.caption !== was.caption ||
    options.previews !== was.previews ||
    options.published !== was.published ||
    options.plan !== was.plan ||
    options.nextDays !== was.nextDays
  )
    body.options = options
  if (form.password === 'set' || (form.password === 'none' && before.locked))
    body.password = password ?? null
  if (expiresOn !== before.expiresOn) body.expiresOn = expiresOn
  return body
}

/**
 * What the client sees, in short: «Testo · Anteprime · Pubblicati · In preparazione», then the
 * days, the password and the end. A link that no longer opens says since when instead.
 */
export function shareLinkSummary(
  link: ShareLinkDto,
  context: { plan: boolean } & DateOptions,
  t: Translate,
): string[] {
  const { options } = link
  const day = (at: string) => formatDate(at, context)
  const shown = [
    ...(options.caption ? [t('share.summary.caption')] : []),
    ...(options.previews ? [t('share.summary.previews')] : []),
    ...(options.published ? [t('share.summary.published')] : []),
    ...(options.plan && context.plan ? [t('share.summary.plan')] : []),
  ]
  return [
    ...(shown.length > 0 ? shown : [t('share.summary.onlyScheduled')]),
    ...(options.nextDays === null ? [] : [t('share.summary.nextDays', { n: options.nextDays })]),
    ...(link.locked ? [t('share.summary.locked')] : []),
    ...(link.state === 'revoked' && link.revokedAt
      ? [t('share.summary.revoked', { day: day(link.revokedAt) })]
      : link.state === 'expired' && link.expiresOn
        ? [t('share.summary.expired', { day: day(link.expiresOn) })]
        : link.expiresOn
          ? [t('share.summary.expires', { day: day(link.expiresOn) })]
          : []),
  ]
}

/** «Mai aperto», «Aperto una volta, oggi alle 10:30», «Aperto 3 volte, l'ultima ieri alle 18:04». */
export function shareViews(
  link: Pick<ShareLinkDto, 'viewCount' | 'lastViewedAt'>,
  context: DateOptions,
  t: Translate,
): string {
  if (link.viewCount === 0 || !link.lastViewedAt) return t('share.views.never')
  const when = formatRelative(link.lastViewedAt, { ...context, sentence: true })
  return link.viewCount === 1
    ? t('share.views.once', { when })
    : t('share.views.many', { n: link.viewCount, when })
}

/**
 * What the panel offers (Scelta 3 and the server's rules): no new link on an archived client (it
 * can only be revoked), nor past 20 active links, nor without the public address, which the panel
 * says on its own; an archived client's links are not changed either. `why` names the line that
 * says so under the list.
 */
export function shareActions(state: {
  archived: boolean
  active: number
  publicUrlConfigured: boolean
}): { create: boolean; edit: boolean; why: 'archived' | 'full' | null } {
  if (state.archived) return { create: false, edit: false, why: 'archived' }
  if (!state.publicUrlConfigured) return { create: false, edit: true, why: null }
  if (state.active >= SHARE_LINKS_PER_WORKSPACE) return { create: false, edit: true, why: 'full' }
  return { create: true, edit: true, why: null }
}
