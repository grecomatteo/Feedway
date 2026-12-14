import { createHash } from 'node:crypto'
import type { InsightsAccountView, InsightsReport, TopPostView } from '@app/application'
import type { NumberWithChange } from '@app/domain'
import { changeLabel, esc, full, lineChart, trendOf } from '../../shared/charts/index.js'
import { PRINT_SCRIPT, type SharePage } from '../public-host/share/render.js'

// The report of a client's statistics (plan 12b, Task S4; tavole S0, report-pagina-1…3): A4
// pages written by the server, no framework, styles and script by their hash (S-P4). The blocks
// are packed into pages by their height, so the sections left out of an export make the pages
// close up; every page has the two logos on top and «Fatto con Feedway» with its number below.

export interface ReportSources {
  mark: string
  agencyLogo: string | null
  clientLogo: string | null
  thumb: (statsId: string) => string
}

const sha256 = (text: string) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`
const HEX = /^#[0-9a-f]{6}$/i

const utc = (day: string) => new Date(`${day}T00:00:00Z`)
const dayMonth = (day: string) =>
  new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(
    utc(day),
  )
const dayShort = (day: string) =>
  new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(
    utc(day),
  )
/** «22 ottobre – 18 novembre 2026», the year once when it is the same */
export function spanText(from: string, to: string): string {
  const sameYear = from.slice(0, 4) === to.slice(0, 4)
  return `${dayMonth(from)}${sameYear ? '' : ` ${from.slice(0, 4)}`} – ${dayMonth(to)} ${to.slice(0, 4)}`
}

const TYPE: Record<string, string> = {
  reel: 'Reel',
  carousel: 'Carosello',
  image: 'Foto',
  video: 'Video',
  story: 'Storia',
  post: 'Post',
}
const TYPES_PLURAL: Record<string, string> = { ...TYPE, story: 'Storie' }

const accountName = (a: Pick<InsightsAccountView, 'platform' | 'name' | 'username'>) =>
  a.platform === 'instagram' && a.username ? `@${a.username}` : a.name

function changeText(n: NumberWithChange): string {
  if (!n.change) return ''
  const trend = trendOf(n.change)
  const arrow = trend === 'up' ? '↗ ' : trend === 'down' ? '↘ ' : ''
  return `<span class="d${trend === 'up' ? ' up' : ''}">${arrow}${esc(changeLabel(n.change))}</span>`
}

const tile = (label: string, n: NumberWithChange) =>
  `<div class="tile"><span class="l">${esc(label)}</span><b>${
    n.value === null ? '—' : esc(full(n.value))
  }</b>${n.value === null ? '<span class="d">non disponibile</span>' : changeText(n) || '<span class="d">&nbsp;</span>'}</div>`

const ICONS = {
  instagram:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="20" height="20" x="2" y="2" rx="5"/><path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"/><line x1="17.5" x2="17.51" y1="6.5" y2="6.5"/></svg>',
  facebook:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z"/></svg>',
}

/** A block of a page and its height in millimetres, measured on the sheet's CSS. */
interface Block {
  html: string
  mm: number
  /** a title: never last on a page, it goes with the block after it (review of the 0.19.0, 2.3.3) */
  keepWithNext?: true
}

const CHART_W = 314

function chartBox(title: string, svg: string, legend: [string, string] | null): string {
  const keys = legend
    ? `<div class="legend"><span><i class="c1"></i>${esc(legend[0])}</span><span><i class="c2"></i>${esc(legend[1])}</span></div>`
    : ''
  return `<section class="chart"><h3>${esc(title)}</h3>${keys}${svg}</section>`
}

function accountBlocks(a: InsightsAccountView, sections: Set<string>): Block[] {
  const s = a.summary
  const days = s.series.days
  const labels = days.map(dayShort)
  const out: Block[] = [
    {
      html: `<h2 class="plat">${ICONS[a.platform]}${a.platform === 'instagram' ? 'Instagram' : 'Facebook'} · ${esc(accountName(a))}</h2>${
        s.partialFrom === null
          ? ''
          : `<p class="sub">Parziale: dati dal ${esc(dayMonth(s.partialFrom))}</p>`
      }`,
      mm: s.partialFrom === null ? 9 : 14,
      keepWithNext: true,
    },
  ]
  if (a.status === 'permission_missing') {
    out.push({
      html: '<p class="sub">Manca il permesso di Meta per le statistiche di questo profilo.</p>',
      mm: 6,
    })
    return out
  }
  if (sections.has('numbers')) {
    const tiles = [
      tile('Follower', s.numbers.followers),
      tile('Visualizzazioni', s.numbers.views),
      tile('Copertura', s.numbers.reach),
      tile('Interazioni', s.numbers.interactions),
      a.platform === 'instagram'
        ? tile('Visite al profilo', s.numbers.profileVisits)
        : tile('Post pubblicati', s.posts),
      a.platform === 'instagram'
        ? tile('Tocchi sui contatti', s.numbers.contactTaps)
        : tile('Storie e post', { value: s.posts.value, previous: null, change: null }),
    ]
    out.push({ html: `<div class="tiles t3">${tiles.join('')}</div>`, mm: 46 })
  }
  const charts: string[] = []
  if (sections.has('followers'))
    charts.push(
      chartBox(
        'Follower',
        lineChart({
          title: `Follower di ${accountName(a)}, giorno per giorno`,
          labels,
          series: [{ name: 'Follower', values: s.series.followers, slot: 1 }],
          width: CHART_W,
          height: 170,
          fromMin: true,
          xLabels: 4,
        }),
        null,
      ),
    )
  if (sections.has('views'))
    charts.push(
      chartBox(
        'Visualizzazioni e copertura',
        lineChart({
          title: `Visualizzazioni e copertura di ${accountName(a)}, giorno per giorno`,
          labels,
          series: [
            { name: 'Visualizzazioni', values: s.series.views, slot: 1 },
            { name: 'Copertura', values: s.series.reach, slot: 2 },
          ],
          width: CHART_W,
          height: 170,
          xLabels: 4,
        }),
        ['Visualizzazioni', 'Copertura'],
      ),
    )
  if (charts.length > 0) out.push({ html: `<div class="two">${charts.join('')}</div>`, mm: 62 })
  const pair: string[] = []
  if (sections.has('interactions')) {
    const kinds = (
      [
        ['likes', a.platform === 'facebook' ? 'Reazioni' : 'Mi piace'],
        ['comments', 'Commenti'],
        ['shares', 'Condivisioni'],
        ['saves', 'Salvataggi'],
      ] as const
    ).filter(([k]) => s.interactions[k].value !== null)
    const max = Math.max(1, ...kinds.map(([k]) => s.interactions[k].value ?? 0))
    pair.push(
      `<section class="chart"><h3>Interazioni per tipo</h3>${
        kinds.length === 0
          ? '<p class="sub">Meta non dà le interazioni per tipo di questo periodo.</p>'
          : `<div class="bars">${kinds
              .map(([k, label]) => {
                const n = s.interactions[k]
                return `<span>${label}</span><span class="b"><svg class="bar-svg" viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true"><rect width="${(((n.value ?? 0) / max) * 100).toFixed(1)}" height="6" rx="1" fill="var(--chart-1)"/></svg><b>${esc(full(n.value ?? 0))}</b></span>${changeText(n) || '<span></span>'}`
              })
              .join('')}</div>`
      }</section>`,
    )
  }
  if (sections.has('types'))
    pair.push(
      `<section class="chart"><h3>Per tipo di post</h3>${
        s.byType.length === 0
          ? '<p class="sub">Nessun post in questo periodo.</p>'
          : `<table class="tbl"><thead><tr><th>Tipo</th><th>Post</th><th>Visual. medie</th><th>Interaz. medie</th></tr></thead><tbody>${s.byType
              .map(
                (r) =>
                  `<tr><td>${TYPES_PLURAL[r.type] ?? r.type}</td><td>${full(r.posts)}</td><td>${r.avgViews === null ? '—' : full(r.avgViews)}</td><td>${r.avgInteractions === null ? '—' : full(r.avgInteractions)}</td></tr>`,
              )
              .join('')}</tbody></table>`
      }</section>`,
    )
  if (pair.length > 0) out.push({ html: `<div class="two">${pair.join('')}</div>`, mm: 52 })
  return out
}

function bestItem(
  p: TopPostView,
  n: number,
  report: InsightsReport,
  sources: ReportSources,
): string {
  const account = report.data.accounts.find((a) => a.id === p.accountId)
  const when = p.publishedAt
    ? new Intl.DateTimeFormat('it-IT', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        timeZone: report.data.timeZone,
      }).format(new Date(p.publishedAt))
    : ''
  const meta = [p.platform === 'instagram' ? 'Instagram' : 'Facebook', TYPE[p.kind] ?? p.kind, when]
    .filter(Boolean)
    .join(' · ')
  const title = p.title ?? `${TYPE[p.kind] ?? 'Post'} di ${account ? accountName(account) : ''}`
  const img = p.thumbnail
    ? `<img src="${esc(sources.thumb(p.id))}" alt="">`
    : '<span class="noimg"></span>'
  const cell = (label: string, v: number | undefined) =>
    `<div><dt>${label}</dt><dd>${v === undefined ? '—' : esc(full(v))}</dd></div>`
  return `<li><span class="n">${String(n)}</span>${img}<div class="t"><b>${esc(title)}</b><span>${esc(meta)}</span></div><dl>${cell('Visualizzazioni', p.numbers.views)}${cell('Copertura', p.numbers.reach)}${cell('Interazioni', p.numbers.interactions)}${cell(p.platform === 'instagram' ? 'Salvataggi' : 'Commenti', p.platform === 'instagram' ? p.numbers.saves : p.numbers.comments)}</dl></li>`
}

const CSS_BASE = `
@page{size:A4;margin:0}
*{box-sizing:border-box}
:root{--chart-1:#257de0;--chart-2:#f47230;--chart-grid:#E7E3DC;--chart-surface:#fff;--text:#242321;--muted:#625E58;--border:#E7E3DC;--sunken:#F4F2EE}
body{margin:0;background:#e9e6df;color:var(--text);font:9pt/1.4 Inter,"Segoe UI",system-ui,-apple-system,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.bar{height:4px;background:var(--agency,#242321)}
.printbar{max-width:210mm;margin:6mm auto;display:flex;justify-content:space-between;align-items:center;gap:4mm}
.printbar h1{font-size:13pt;margin:0}.printbar p{margin:0;color:var(--muted)}
.btn{font:inherit;font-weight:600;font-size:10pt;padding:2.5mm 5mm;border-radius:2mm;border:0;background:#242321;color:#fff;cursor:pointer}
.sheet{width:210mm;height:297mm;padding:14mm 14mm 12mm;background:#fff;display:flex;flex-direction:column;gap:5mm;break-after:page;margin:0 auto 8mm;overflow:hidden}
@media print{body{background:#fff}.sheet{margin:0}.bar,.printbar{display:none}}
.head{display:flex;justify-content:space-between;align-items:center;padding-bottom:4mm;border-bottom:.3mm solid var(--border)}
.who{display:flex;align-items:center;gap:2.5mm;font-size:10pt}
.alogo,.clogo{width:9mm;height:9mm;border-radius:2mm;object-fit:cover}
.clogo{outline:.25mm solid rgb(0 0 0 / .1);outline-offset:-.25mm}
.small{color:var(--muted);font-size:8pt}
h1.t{font-weight:650;font-size:22pt;line-height:1.15;letter-spacing:-.025em;margin:0}
h2{font-weight:650;font-size:12.5pt;line-height:1.2;letter-spacing:-.015em;margin:2mm 0 0;display:flex;align-items:center;gap:2mm}
h2 svg{width:4.5mm;height:4.5mm}
h3{font-size:9pt;font-weight:600;margin:0 0 2mm}
.title{display:flex;flex-direction:column;gap:1.5mm;margin-top:2mm}
.sub{color:var(--muted);margin:0}
.profiles{margin:0;color:var(--muted)}.profiles b{color:var(--text)}
.note{margin:0;padding:3.5mm 4.5mm;background:var(--sunken);border-radius:2.5mm;font-size:9.5pt;line-height:1.5;white-space:pre-line}
.note .by{display:block;font-size:8pt;color:var(--muted);margin-bottom:1mm;white-space:normal}
.tiles{display:grid;gap:2.5mm}.t3{grid-template-columns:repeat(3,1fr)}
.tile{border:.3mm solid var(--border);border-radius:2.5mm;padding:3mm 3.5mm;display:flex;flex-direction:column;gap:.5mm}
.tile .l{color:var(--muted);font-size:8pt}.tile b{font-size:16pt;font-weight:600;letter-spacing:-.01em;font-variant-numeric:tabular-nums}
.d{font-size:8pt;color:var(--muted)}.d.up{color:#17693F}
.two{display:grid;grid-template-columns:1fr 1fr;gap:4mm}
.chart{border:.3mm solid var(--border);border-radius:2.5mm;padding:3mm;break-inside:avoid;min-width:0}
h2,.title{break-after:avoid}
.chart svg{width:100%;height:auto;display:block;overflow:visible}
.fw-chart .tick{font-size:9px;fill:var(--muted)}.fw-chart .end{font-size:10px;font-weight:600;fill:var(--text)}
.legend{display:flex;gap:4mm;font-size:8pt;margin-bottom:1.5mm}.legend i{display:inline-block;width:4mm;height:.6mm;border-radius:1mm;margin-right:1.5mm;vertical-align:middle}.c1{background:var(--chart-1)}.c2{background:var(--chart-2)}
.bars{display:grid;grid-template-columns:22mm 1fr 12mm;gap:3mm 2mm;align-items:center;margin-top:3mm}
.bars .b{display:grid;grid-template-columns:1fr 14mm;align-items:center;gap:1.5mm}.bars .bar-svg{width:100%;height:3mm;display:block}.bars b{font-weight:600;font-size:8.5pt}.bars .d{text-align:right}
.tbl{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}.tbl th{font-size:7.5pt;color:var(--muted);font-weight:600;text-align:left;padding:1.5mm 1mm;border-bottom:.3mm solid var(--border)}.tbl td{padding:2mm 1mm;border-bottom:.3mm solid var(--border)}.tbl tr:last-child td{border-bottom:0}
.best{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:3mm}
.best li{display:grid;grid-template-columns:5mm 22mm 1fr;gap:1.5mm 3mm;align-items:center;border:.3mm solid var(--border);border-radius:2.5mm;padding:3mm;break-inside:avoid}
.best .n{font-weight:600;color:var(--muted);text-align:center;grid-row:span 2}
.best img,.best .noimg{width:22mm;height:22mm;object-fit:cover;border-radius:1.5mm;grid-row:span 2;background:var(--sunken)}
.best .t b{display:block;font-size:10pt;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.best .t span{color:var(--muted);font-size:8pt}.best .t{min-width:0}
.best dl{grid-column:3;display:grid;grid-template-columns:repeat(4,1fr);margin:0;gap:2mm}.best dt{font-size:7.5pt;color:var(--muted)}.best dd{margin:0;font-weight:600;font-size:10pt;font-variant-numeric:tabular-nums}
.notes{margin-top:auto;color:var(--muted);font-size:8pt}.notes h3{color:var(--text)}.notes p{margin:0 0 1.5mm}
.foot{margin-top:auto;display:flex;justify-content:space-between;align-items:center;padding-top:3mm;border-top:.3mm solid var(--border);color:var(--muted);font-size:7.5pt}
.notes + .foot{margin-top:0}
.fw{display:flex;align-items:center;gap:1.5mm}.fw img{height:3.6mm}.pg{margin-left:3mm}
`

/** The usable height of a page, in millimetres: the sheet less its margins, logos and foot. */
const PAGE_MM = 297 - 14 - 12 - 17 - 11
const GAP_MM = 5

/**
 * The blocks into pages: a block that does not fit starts the next one, and so does a title
 * whose next block does not fit after it.
 */
export function packPages(blocks: readonly Block[]): Block[][] {
  const pages: Block[][] = [[]]
  let used = 0
  for (const [i, b] of blocks.entries()) {
    const next = b.keepWithNext ? blocks[i + 1] : undefined
    const need = (used === 0 ? 0 : GAP_MM) + b.mm + (next ? GAP_MM + next.mm : 0)
    const page = pages.at(-1) ?? []
    if (used + need > PAGE_MM && page.length > 0) {
      pages.push([b])
      used = b.mm
    } else {
      page.push(b)
      used += (used === 0 ? 0 : GAP_MM) + b.mm
    }
  }
  return pages
}

export function renderInsightsReport(report: InsightsReport, sources: ReportSources): SharePage {
  const { data } = report
  const sections = new Set<string>(report.sections)
  const period = spanText(data.period.from, data.period.to)
  const previous = `${dayShort(data.previous.from)} – ${dayShort(data.previous.to)}`
  const days = data.accounts[0]?.summary.series.days.length ?? 0
  const title = `Report-${report.clientName}-${data.period.from}-${data.period.to}`
    .normalize('NFKD')
    .replace(/[^\w\s.-]/g, '')
    .replace(/\s+/g, '-')

  const blocks: Block[] = [
    {
      html: `<div class="title"><h1 class="t">Statistiche di ${esc(report.clientName)}</h1><p class="sub">${esc(period)} · confronto con i ${String(days)} giorni prima (${esc(previous)})</p><p class="profiles">${data.accounts
        .map(
          (a) =>
            `<b>${esc(accountName(a))}</b> ${a.platform === 'instagram' ? 'Instagram' : 'Pagina Facebook'}`,
        )
        .join(' · ')}</p></div>`,
      mm: 22,
    },
  ]
  const note = report.note.trim()
  if (note !== '')
    blocks.push({
      html: `<blockquote class="note"><span class="by">Il commento di ${esc(report.agencyName)}</span>${esc(note)}</blockquote>`,
      mm: 12 + Math.ceil(note.length / 100 + (note.match(/\n/g)?.length ?? 0)) * 5,
    })
  if (data.accounts.length > 1 && sections.has('numbers'))
    blocks.push({
      html: `<h2>In breve</h2><div class="tiles t3">${tile('Follower, insieme', data.all.followers)}${tile('Interazioni, insieme', data.all.interactions)}${tile('Post pubblicati', data.all.posts)}</div>`,
      mm: 32,
    })
  for (const a of data.accounts) blocks.push(...accountBlocks(a, sections))
  if (sections.has('best')) {
    blocks.push({
      html: `<h2>I post migliori</h2><p class="sub">Per interazioni${data.accounts.length > 1 ? ', tutti i profili insieme' : ''}</p>`,
      mm: 14,
      keepWithNext: true,
    })
    if (data.topPosts.length === 0)
      blocks.push({ html: '<p class="sub">Nessun post pubblicato in questo periodo.</p>', mm: 6 })
    data.topPosts.slice(0, 5).forEach((p, i) =>
      blocks.push({
        html: `<ol class="best" start="${String(i + 1)}">${bestItem(p, i + 1, report, sources)}</ol>`,
        mm: 30,
      }),
    )
  }
  // what Instagram's numbers count (points 15 and 16 of the 0.20.0 test)
  const instagram = data.accounts.some((a) => a.platform === 'instagram')
  blocks.push({
    html: `<section class="notes"><h3>Come leggere i numeri</h3><p><b>Visualizzazioni:</b> quante volte i contenuti sono stati visti, anche più volte dalla stessa persona. <b>Copertura:</b> quante persone diverse li hanno visti: per questo non si somma tra giorni né tra Instagram e Facebook.</p><p><b>Interazioni:</b> mi piace, commenti, condivisioni e salvataggi. I numeri sono quelli di Meta e possono arrivare con 2 giorni di ritardo.${
      data.platformDays
        ? ' I giorni delle Pagine Facebook sono quelli di Meta, che li chiude alle 9 del mattino ora italiana.'
        : ''
    } «Prima: N» al posto della variazione: il numero del periodo prima, troppo piccolo per una percentuale.</p>${
      instagram
        ? '<p><b>Instagram:</b> le visualizzazioni sono solo quelle su Instagram; l’app di Instagram aggiunge anche quelle su Facebook, quindi lì il totale può essere più alto. <b>Tocchi sui contatti:</b> indirizzo, chiamata, email e messaggio del profilo; Meta non dà i clic sul link in biografia.</p>'
        : ''
    }</section>`,
    mm: instagram ? 40 : 30,
  })

  const pages = packPages(blocks)
  const agencyLogo = sources.agencyLogo
    ? `<img class="alogo" src="${esc(sources.agencyLogo)}" alt="">`
    : ''
  const clientLogo = sources.clientLogo
    ? `<img class="clogo" src="${esc(sources.clientLogo)}" alt="">`
    : ''
  const head = `<header class="head"><div class="who">${agencyLogo}<b>${esc(report.agencyName)}</b></div><div class="who"><span class="small">per</span>${clientLogo}<b>${esc(report.clientName)}</b></div></header>`
  const sheets = pages
    .map(
      (blocksOf, i) =>
        `<article class="sheet">${head}${blocksOf.map((b) => b.html).join('')}<footer class="foot"><span>${esc(report.clientName)} · ${esc(period)}</span><span class="fw"><span>Fatto con</span><img src="${esc(sources.mark)}" alt="Feedway"><span class="pg">${String(i + 1)} di ${String(pages.length)}</span></span></footer></article>`,
    )
    .join('')

  const brandCss =
    HEX.test(report.brand.background) && HEX.test(report.brand.text)
      ? `:root{--agency:${report.brand.background}}`
      : null
  const styles = brandCss ? [CSS_BASE, brandCss] : [CSS_BASE]
  const html = `<!doctype html>
<html lang="it">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<title>${esc(title)}</title>
${styles.map((css) => `<style>${css}</style>`).join('\n')}
</head>
<body>
<div class="bar"></div>
<div class="printbar"><div><h1>Statistiche di ${esc(report.clientName)}</h1><p>Anteprima del report: A4 verticale, ${String(pages.length)} ${pages.length === 1 ? 'pagina' : 'pagine'}. Nella finestra di stampa scegli «Salva come PDF».</p></div><button type="button" class="btn" data-print hidden>Scarica PDF</button></div>
${sheets}
<script>${PRINT_SCRIPT}</script>
</body>
</html>`
  const csp = [
    "default-src 'none'",
    "img-src 'self'",
    `style-src ${styles.map(sha256).join(' ')}`,
    `script-src ${sha256(PRINT_SCRIPT)}`,
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ')
  return { html, csp }
}
