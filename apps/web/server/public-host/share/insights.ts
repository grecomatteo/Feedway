import type { LinkInsights, LinkInsightsAccount, LinkInsightsPost } from '@app/application'
import { INSIGHTS_INSTAGRAM_VIEWS_NOTE, type NumberWithChange } from '@app/domain'
import { changeLabel, esc, full, lineChart, trendOf } from '../../../shared/charts/index.js'

// The statistics in the client's link (plan 12b, scelta 2; tavola 08): under the client's name,
// the last 28 days (or the month before, `?statistiche=mese`) against the period before, with the accounts and sections the agency chose.
// Numbers as in the panel (four in a row on a computer, two on a phone), then the charts and the
// best posts side by side on a computer, one under the other on a phone. Every chart is drawn
// at the width of its box (two sizes, one shown by the CSS), never stretched. Written by the
// server like the rest of the page: every text escaped, no style attribute (the page's CSP).

export const LINK_INSIGHTS_CSS = `
:root{--chart-1:#257de0;--chart-2:#f47230}
@media (prefers-color-scheme:dark){:root{--chart-1:#338ced;--chart-2:#e76624}}
.stats{display:grid;gap:16px}
.stats .plat{display:flex;align-items:center;gap:8px;font-size:16px;font-weight:600;margin:8px 0 0}
.stats .plat svg{width:16px;height:16px;flex:none}
.tiles{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
@media (min-width:768px){.tiles{grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}}
.tile{display:grid;gap:2px;padding:12px 14px;border:1px solid var(--border);border-radius:10px;background:var(--surface);min-width:0}
.tile .l{font-size:13px;color:var(--text-muted)}
.tile b{font-size:22px;font-weight:650;letter-spacing:-.01em;font-variant-numeric:tabular-nums}
.tile .d{font-size:13px;color:var(--text-muted);font-variant-numeric:tabular-nums}
.tile .d.up{color:var(--success)}
.two{display:grid;gap:16px}
@media (min-width:768px){.two{grid-template-columns:repeat(2,minmax(0,1fr))}}
.box{border:1px solid var(--border);border-radius:10px;background:var(--surface);padding:14px;min-width:0}
.box h4{font-size:14px;font-weight:600;margin:0 0 8px}
.box svg.fw-chart{display:block;width:100%;height:auto;overflow:visible;--chart-grid:var(--border);--chart-surface:var(--surface)}
.fw-chart .tick{font-size:11px;fill:var(--text-muted)}
.fw-chart .end{font-size:12px;font-weight:600;fill:var(--text)}
.wide{display:none}
@media (min-width:768px){.wide{display:block}.narrow{display:none}}
.keys{display:flex;flex-wrap:wrap;gap:12px;font-size:13px;margin-bottom:6px}
.keys i{display:inline-block;width:14px;height:2px;border-radius:1px;margin-right:6px;vertical-align:middle}
.keys .c1{background:var(--chart-1)}.keys .c2{background:var(--chart-2)}
.best{list-style:none;margin:0;padding:0;display:grid}
.best li{display:flex;align-items:center;gap:12px;padding:8px 0;border-top:1px solid var(--border);min-width:0}
.best li:first-child{border-top:0;padding-top:0}
.best img,.best .noimg{width:44px;height:44px;border-radius:6px;object-fit:cover;flex:none;background:var(--surface-sunken);outline:1px solid var(--img-outline);outline-offset:-1px}
.best .t{display:grid;min-width:0}
.best .t b{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.best .t span{font-size:13px;color:var(--text-muted)}
.best .n{margin-left:auto;text-align:right;font-variant-numeric:tabular-nums;font-weight:600;flex:none}
.best .n small{display:block;font-size:12px;font-weight:400;color:var(--text-muted)}
.rows{list-style:none;margin:0;padding:0;display:grid;gap:6px}
.rows li{display:flex;justify-content:space-between;gap:12px;font-variant-numeric:tabular-nums}
`

const utc = (day: string) => new Date(`${day}T00:00:00Z`)
const dayShort = (day: string) =>
  new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(
    utc(day),
  )

const monthName = (day: string) =>
  new Intl.DateTimeFormat('it-IT', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    utc(day),
  )
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

const TYPE: Record<string, string> = {
  reel: 'Reel',
  carousel: 'Carosello',
  image: 'Foto',
  video: 'Video',
  story: 'Storia',
  post: 'Post',
}
const TYPES_PLURAL: Record<string, string> = { ...TYPE, story: 'Storie' }

const ICONS = {
  instagram:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="20" height="20" x="2" y="2" rx="5"/><path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"/><line x1="17.5" x2="17.51" y1="6.5" y2="6.5"/></svg>',
  facebook:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z"/></svg>',
}

const accountName = (a: Pick<LinkInsightsAccount, 'platform' | 'name' | 'username'>) =>
  a.platform === 'instagram' && a.username ? `@${a.username}` : a.name

/** A rise in green, a fall in grey (tavole S0): never red, a client is not alarmed for a dip. */
function change(n: NumberWithChange): string {
  if (!n.change || (n.change.kind !== 'previous' && n.change.value === 0))
    return '<span class="d">&nbsp;</span>'
  const trend = trendOf(n.change)
  const arrow = trend === 'up' ? '↗ ' : trend === 'down' ? '↘ ' : ''
  return `<span class="d${trend === 'up' ? ' up' : ''}">${arrow}${esc(changeLabel(n.change))}</span>`
}

/** The history still arriving (review of the 0.19.0, 2.1.1): the sums are of the days kept. */
const partialNote = (from: string | null) =>
  from === null ? '' : `<p class="muted small">Parziale: dati dal ${esc(dayShort(from))}</p>`

const tile = (label: string, n: NumberWithChange) =>
  `<div class="tile"><span class="l">${esc(label)}</span><b>${
    n.value === null ? '—' : esc(full(n.value))
  }</b>${n.value === null ? '<span class="d">non disponibile</span>' : change(n)}</div>`

/** The chart twice, at the phone's width and at the computer's: the CSS shows one. */
function chart(input: Omit<Parameters<typeof lineChart>[0], 'width' | 'height' | 'xLabels'>) {
  return (
    `<div class="narrow">${lineChart({ ...input, width: 318, height: 170, xLabels: 3 })}</div>` +
    `<div class="wide">${lineChart({ ...input, width: 510, height: 210, xLabels: 5 })}</div>`
  )
}

const hasValues = (values: readonly (number | null)[]) => values.some((v) => v !== null)

function accountBlock(a: LinkInsightsAccount, sections: ReadonlySet<string>): string {
  const head = `<h3 class="plat">${ICONS[a.platform]}${esc(accountName(a))} · ${
    a.platform === 'instagram' ? 'Instagram' : 'Facebook'
  }</h3>`
  if (!a.ready)
    return `${head}<p class="empty">I numeri di questo profilo non sono ancora disponibili.</p>`
  const s = a.summary
  const parts: string[] = [partialNote(s.partialFrom)]
  if (sections.has('numbers'))
    parts.push(
      `<div class="tiles">${[
        tile('Follower', s.numbers.followers),
        tile('Visualizzazioni', s.numbers.views),
        tile('Copertura', s.numbers.reach),
        tile('Interazioni', s.numbers.interactions),
      ].join('')}</div>${
        // the Instagram app adds the views on Facebook (point 16 of the 0.20.0 test)
        a.platform === 'instagram'
          ? `<p class="muted small">${esc(INSIGHTS_INSTAGRAM_VIEWS_NOTE)}</p>`
          : ''
      }`,
    )
  const labels = s.series.days.map(dayShort)
  const boxes: string[] = []
  if (sections.has('followers') && hasValues(s.series.followers))
    boxes.push(
      `<div class="box"><h4>Follower</h4>${chart({
        title: `Follower di ${accountName(a)}, giorno per giorno`,
        labels,
        series: [{ name: 'Follower', values: s.series.followers, slot: 1 }],
        fromMin: true,
      })}</div>`,
    )
  if (sections.has('views') && hasValues(s.series.views))
    boxes.push(
      `<div class="box"><h4>Visualizzazioni e copertura</h4><div class="keys"><span><i class="c1"></i>Visualizzazioni</span><span><i class="c2"></i>Copertura</span></div>${chart(
        {
          title: `Visualizzazioni e copertura di ${accountName(a)}, giorno per giorno`,
          labels,
          series: [
            { name: 'Visualizzazioni', values: s.series.views, slot: 1 },
            { name: 'Copertura', values: s.series.reach, slot: 2 },
          ],
        },
      )}</div>`,
    )
  if (sections.has('interactions')) {
    const rows = (
      [
        ['Mi piace', s.interactions.likes],
        ['Commenti', s.interactions.comments],
        ['Condivisioni', s.interactions.shares],
        ['Salvataggi', s.interactions.saves],
      ] as const
    ).filter(([, n]) => n.value !== null)
    if (rows.length > 0)
      boxes.push(
        `<div class="box"><h4>Interazioni per tipo</h4><ul class="rows">${rows
          .map(([label, n]) => `<li><span>${label}</span><b>${esc(full(n.value ?? 0))}</b></li>`)
          .join('')}</ul></div>`,
      )
  }
  if (sections.has('types') && s.byType.length > 0)
    boxes.push(
      `<div class="box"><h4>Per tipo di post</h4><ul class="rows">${s.byType
        .map(
          (r) =>
            `<li><span>${esc(TYPES_PLURAL[r.type] ?? r.type)}</span><b>${esc(full(r.posts))}</b></li>`,
        )
        .join('')}</ul></div>`,
    )
  if (boxes.length > 0) parts.push(`<div class="two">${boxes.join('')}</div>`)
  return head + parts.join('')
}

function bestPost(
  p: LinkInsightsPost,
  insights: LinkInsights,
  thumb: (statsId: string) => string,
): string {
  const account = insights.accounts.find((a) => a.id === p.accountId)
  const when = p.publishedAt
    ? new Intl.DateTimeFormat('it-IT', {
        day: 'numeric',
        month: 'short',
        timeZone: insights.timeZone,
      }).format(new Date(p.publishedAt))
    : ''
  const title = `${TYPE[p.kind] ?? 'Post'}${account ? ` di ${accountName(account)}` : ''}`
  const img = p.thumbnail
    ? `<img src="${esc(thumb(p.id))}" alt="" loading="lazy">`
    : '<span class="noimg"></span>'
  const name = p.permalink
    ? `<a href="${esc(p.permalink)}" target="_blank" rel="noopener noreferrer">${esc(title)}</a>`
    : esc(title)
  const number =
    p.interactions === null
      ? ''
      : `<span class="n">${esc(full(p.interactions))}<small>interazioni</small></span>`
  return `<li>${img}<span class="t"><b>${name}</b><span>${esc(when)}</span></span>${number}</li>`
}

/** The section of the statistics of the link's page; '' with nothing to show. */
export function renderLinkInsights(
  insights: LinkInsights,
  thumb: (statsId: string) => string,
  /** the link's page, `/share/<token>` */
  base: string,
): string {
  if (insights.accounts.length === 0) return ''
  const sections = new Set(insights.sections)
  const accounts = insights.accounts.map((a) => accountBlock(a, sections)).join('')
  const best =
    sections.has('best') && insights.topPosts.length > 0
      ? `<div class="box"><h4>I post migliori</h4><ol class="best">${insights.topPosts
          .map((p) => bestPost(p, insights, thumb))
          .join('')}</ol></div>`
      : ''
  const pacific =
    insights.platformDays && insights.accounts.some((a) => a.platform === 'facebook')
      ? ' I giorni delle Pagine Facebook sono quelli di Meta (ora del Pacifico).'
      : ''
  const span = `${dayShort(insights.period.from)} – ${dayShort(insights.period.to)}`
  const month = insights.kind === 'last_month'
  const label = month ? capital(monthName(insights.period.from)) : 'Ultimi 28 giorni'
  const compare = month ? 'confronto con il mese prima' : 'confronto con i 28 giorni prima'
  // the other period, on the same page of the link
  const other = month
    ? `<a href="${esc(base)}">Ultimi 28 giorni</a>`
    : `<a href="${esc(`${base}?statistiche=mese`)}">Il mese scorso</a>`
  return `<section class="stats" aria-labelledby="stats-h"><h2 id="stats-h">Statistiche</h2><p class="muted small">${esc(
    `${label} · ${span} · ${compare}`,
  )} · ${other}</p>${accounts}${best}<p class="muted small">Numeri di Meta, letti da Feedway più volte al giorno.${pacific}</p></section>`
}
