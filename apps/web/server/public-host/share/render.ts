import { createHash } from 'node:crypto'
import { monthGrid } from '@app/domain'
import type {
  ClientView,
  ClientViewMonth,
  ClientViewPlanItem,
  ClientViewPost,
} from '@app/application'
import { themes, tokenNames } from '@app/ui'
import { LINK_INSIGHTS_CSS, renderLinkInsights } from './insights.js'

// The client's page (plan 10 Task 5, P1, ADR 024): HTML written by the server, no framework, the
// tokens' CSS inline and one script (the «Stampa» button), both allowed by their hash in the
// CSP. Everything works without JavaScript. Only the fields of `ClientView` reach the page, and
// every text is escaped.

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}
const esc = (value: string) => value.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c)

const sha256 = (text: string) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`

const vars = (theme: Record<string, string>) =>
  tokenNames.map((name) => `--${name}:${theme[name] ?? ''};`).join('')

const TYPE_LABELS = { photo: 'Foto', carousel: 'Carosello', reel: 'Reel', story: 'Storia' }
const STATE_LABELS = {
  scheduled: 'Programmato',
  going_out: 'In uscita',
  published: 'Pubblicato',
} as const
const PLATFORM_LABELS = { instagram: 'Instagram', facebook: 'Facebook' }

// Lucide (ISC): image, images, clapperboard, circle-dashed; drawn with the text's colour
const TYPE_ICONS: Record<keyof typeof TYPE_LABELS, string> = {
  photo:
    '<rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
  carousel:
    '<path d="M18 22H4a2 2 0 0 1-2-2V6"/><path d="m22 13-1.296-1.296a2.41 2.41 0 0 0-3.408 0L11 18"/><circle cx="12" cy="8" r="2"/><rect width="16" height="16" x="6" y="2" rx="2"/>',
  reel: '<path d="M20.2 6 3 11l-.9-2.4c-.3-1.1.3-2.2 1.3-2.5l13.5-4c1.1-.3 2.2.3 2.5 1.3Z"/><path d="m6.2 5.3 3.1 3.9"/><path d="m12.4 3.4 3.1 4"/><path d="M3 11h18v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  story:
    '<path d="M10.1 2.182a10 10 0 0 1 3.8 0"/><path d="M13.9 21.818a10 10 0 0 1-3.8 0"/><path d="M17.609 3.721a10 10 0 0 1 2.69 2.7"/><path d="M2.182 13.9a10 10 0 0 1 0-3.8"/><path d="M20.279 17.609a10 10 0 0 1-2.7 2.69"/><path d="M21.818 10.1a10 10 0 0 1 0 3.8"/><path d="M3.721 6.391a10 10 0 0 1 2.7-2.69"/><path d="M6.391 20.279a10 10 0 0 1-2.69-2.7"/>',
}

const icon = (type: keyof typeof TYPE_LABELS) =>
  `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${TYPE_ICONS[type]}</svg>`

export const SHARE_CSS = `
:root{color-scheme:light dark;--agency:var(--brand);--on-agency:var(--on-brand);${vars(themes.light)}}
@media (prefers-color-scheme:dark){:root{${vars(themes.dark)}}}
@media print{:root{color-scheme:light;${vars(themes.light)}}}
*{box-sizing:border-box}
[hidden]{display:none!important}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--text);font:15px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased}
a{color:inherit}
h1,h2{font-weight:650;letter-spacing:-.02em;margin:0}
h1{font-size:26px;line-height:1.2}
h2{font-size:19px}
p{margin:0;max-width:75ch}
.bar{height:4px;background:var(--agency)}
.wrap{max-width:1200px;margin:0 auto;padding:0 16px}
@media (min-width:640px){.wrap{padding:0 24px}}
@media (min-width:768px){.wrap{padding:0 32px}}
header.top{border-bottom:1px solid var(--border)}
header.top .wrap{display:flex;align-items:center;justify-content:space-between;gap:16px;padding-top:16px;padding-bottom:16px}
@media (max-width:639px){header.top [data-print]{display:none!important}}
.who{display:flex;align-items:center;gap:12px;min-width:0}
.logo{width:40px;height:40px;border-radius:8px;object-fit:cover;outline:1px solid var(--img-outline);outline-offset:-1px;flex:none}
.name{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:40px;padding:0 16px;border-radius:8px;border:1px solid var(--field-border);background:var(--surface);color:var(--text);font:inherit;font-weight:600;cursor:pointer;text-decoration:none}
.btn-main{background:var(--brand);border-color:var(--brand);color:var(--on-brand)}
.btn-main:hover{background:var(--brand-hover)}
:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
main{display:grid;gap:40px}
main.wrap{padding-top:32px;padding-bottom:48px}
.intro{display:flex;align-items:center;gap:16px}
.intro .logo{width:56px;height:56px;border-radius:10px}
.muted{color:var(--text-muted)}
.small{font-size:13px}
.month{display:grid;gap:16px}
.grid{display:none;border:1px solid var(--border);border-radius:10px;overflow:hidden;background:var(--surface)}
.grid table{width:100%;border-collapse:collapse;table-layout:fixed}
.grid th{font-size:12px;font-weight:600;color:var(--text-muted);text-align:left;padding:8px;border-bottom:1px solid var(--border)}
.grid td{vertical-align:top;height:112px;padding:6px;border-top:1px solid var(--border);border-left:1px solid var(--border)}
.grid td:first-child{border-left:0}
.grid td.out{background:var(--surface-sunken)}
.num{display:inline-flex;align-items:center;justify-content:center;min-width:24px;height:24px;font-size:13px;font-weight:600;color:var(--text-muted)}
.today .num{background:var(--agency);color:var(--on-agency);border-radius:12px;padding:0 6px}
.cards{list-style:none;margin:4px 0 0;padding:0;display:grid;grid-template-columns:minmax(0,1fr);gap:4px}
.card{display:flex;align-items:center;gap:6px;padding:4px 6px;border:1px solid var(--border);border-radius:6px;background:var(--surface);text-decoration:none;font-size:12px;min-width:0}
.card:hover{background:var(--nav-hover)}
.card .t{font-variant-numeric:tabular-nums;font-weight:600}
.card .w{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.card img{width:24px;height:30px;border-radius:4px;object-fit:cover;flex:none;outline:1px solid var(--img-outline);outline-offset:-1px}
.card.published{color:var(--text-muted)}
.card.going_out .w{color:var(--warning)}
.card.plan{border-style:dashed;color:var(--text-muted);align-items:flex-start}
.card.plan .w{white-space:normal;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.card .t{flex:none}
.ic{width:14px;height:14px;flex:none;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.days{list-style:none;margin:0;padding:0;display:grid;gap:24px}
.day h3{font-size:14px;font-weight:600;margin:0 0 8px}
.items{list-style:none;margin:0;padding:0;border:1px solid var(--border);border-radius:10px;background:var(--surface);overflow:hidden}
.item{border-top:1px solid var(--border)}
.item:first-child{border-top:0}
.row{display:flex;gap:12px;padding:12px;text-decoration:none;align-items:flex-start}
a.row:hover{background:var(--nav-hover)}
.thumb{width:72px;aspect-ratio:4/5;border-radius:6px;object-fit:cover;flex:none;background:var(--surface-sunken);outline:1px solid var(--img-outline);outline-offset:-1px}
.thumb.none{display:flex;align-items:center;justify-content:center;color:var(--text-muted)}
.thumb.none .ic{width:20px;height:20px}
.meta{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;font-size:13px;color:var(--text-muted)}
.meta .t{color:var(--text);font-weight:600;font-variant-numeric:tabular-nums}
.cap{margin-top:4px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.state{font-size:13px;font-weight:600}
.state.published{color:var(--success)}
.state.going_out{color:var(--warning)}
.state.scheduled{color:var(--info)}
.state.plan{color:var(--text-muted)}
.item.plan .thumb{border:1px dashed var(--border-strong);outline:0;background:transparent}
.empty{padding:24px;border:1px solid var(--border);border-radius:10px;background:var(--surface);color:var(--text-muted)}
@media (min-width:1024px){.grid{display:block}.days{display:none}}
.mark{height:22px;width:auto;flex:none}
@media (prefers-color-scheme:dark){.mark{filter:invert(1)}}
.end{display:flex;align-items:center;gap:16px;min-width:0}
.who .logo{width:32px;height:32px}
@media (max-width:639px){.who .small{display:none}}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
@media (min-width:1024px){.days-empty{display:none}}
.center{min-height:70vh;display:grid;place-items:center;padding:48px 16px}
.panel{width:100%;max-width:400px;display:grid;gap:16px;text-align:left}
.panel h1{font-size:22px}
label{font-weight:600;font-size:14px}
input[type=password]{width:100%;min-height:44px;padding:0 12px;border:1px solid var(--field-border);border-radius:8px;background:var(--surface);color:var(--text);font:inherit}
.field{display:grid;gap:6px}
.error{color:var(--danger);font-size:14px}
.back{display:inline-flex;align-items:center;gap:6px;font-weight:600;text-decoration:none}
.post{display:grid;gap:24px;max-width:720px}
.files{display:grid;gap:12px;grid-template-columns:repeat(auto-fill,minmax(220px,1fr))}
.files img,.files video{width:100%;border-radius:10px;background:var(--surface-sunken);outline:1px solid var(--img-outline);outline-offset:-1px;display:block}
.caption{white-space:pre-wrap;overflow-wrap:anywhere}
.links{display:flex;flex-wrap:wrap;gap:8px}
.sheets{display:none;color-scheme:light;${vars(themes.light)}}
@page{size:A4 landscape;margin:10mm}
.sheet{width:277mm;height:190mm;display:flex;flex-direction:column;gap:3mm;overflow:hidden;background:#fff;color:#242321;font-size:8pt;line-height:1.3;break-after:page;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.sheet:last-child{break-after:auto}
.sheet .strip{height:1.6mm;flex:none;background:var(--agency);border-radius:1mm}
.sheet .head{display:flex;align-items:center;justify-content:space-between;gap:6mm;flex:none}
.sheet .side{display:flex;align-items:center;gap:3mm;min-width:0}
.sheet .head .logo{width:11mm;height:11mm;border-radius:2mm}
.sheet .head .slogo{width:7mm;height:7mm;border-radius:1.5mm}
.sheet h2{font-size:15pt;line-height:1.15}
.sheet .sub{font-size:8.5pt;color:var(--text-muted)}
.sheet .by{font-size:8.5pt;text-align:right}
.sheet .fw{height:4.5mm;width:auto}
.sheet table{width:100%;border-collapse:collapse;table-layout:fixed;border:.25mm solid var(--border)}
.sheet th{font-size:7.5pt;font-weight:600;color:var(--text-muted);text-align:left;padding:1mm 1.5mm;border-bottom:.25mm solid var(--border);height:6mm}
.sheet td{vertical-align:top;padding:1mm;border:.25mm solid var(--border);overflow:hidden}
.sheet td.out{background:var(--surface-sunken)}
.sheet .num{min-width:0;height:4mm;font-size:7.5pt}
.sheet .today .num{border-radius:2mm;padding:0 1.5mm}
.w4 td{height:40mm}.w5 td{height:32mm}.w6 td{height:26.5mm}
.sheet .cell{overflow:hidden}.w4 .cell{height:38mm}.w5 .cell{height:30mm}.w6 .cell{height:24.5mm}
.sheet ul{list-style:none;margin:.5mm 0 0;padding:0;display:grid;gap:.8mm}
.pcard{display:flex;align-items:center;gap:1.2mm;min-width:0;border:.25mm solid var(--border);border-radius:1.2mm;padding:.6mm 1mm;background:#fff}
.pcard img{width:6mm;height:7.5mm;border-radius:.8mm;object-fit:cover;flex:none}
.pcard .t{font-variant-numeric:tabular-nums;font-weight:600;flex:none}
.pcard .w{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pcard .ic{width:3mm;height:3mm}
.pcard.prep{border-style:dashed;color:var(--text-muted)}
.pcard.full{background:var(--surface-sunken);border-color:transparent;border-left:.9mm solid var(--agency)}
.pcard.full .w,.pcard.prep .w{white-space:normal;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.sheet .more{font-size:7pt;color:var(--text-muted);padding-left:1mm}
.sheets.paper{display:grid;gap:24px;justify-content:center;padding:24px 16px 48px;overflow-x:auto}
.paper .sheet{box-sizing:content-box;padding:10mm;box-shadow:0 1px 3px rgb(36 35 33/.12),0 8px 24px rgb(36 35 33/.08);border-radius:2px}
.printbar{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;padding-top:16px;padding-bottom:16px}
@media print{
  body{background:#fff}
  .bar,[data-print],.screen,.printbar,header.top{display:none!important}
  .mark{filter:none!important}
  .sheets,.sheets.paper{display:block!important;padding:0;overflow:visible}
  .paper .sheet{padding:0;box-shadow:none;border-radius:0}
}
`

export const PRINT_SCRIPT =
  "var b=document.querySelector('[data-print]');if(b){b.hidden=false;b.addEventListener('click',function(){window.print()})}"

/** A page and the policy that lets only its own styles and its one script run. */
export interface SharePage {
  html: string
  csp: string
}

/** The agency's colour (plan 10 P7): the strip on top and the mark of today. */
export interface ShareBrand {
  background: string
  text: string
}

const HEX = /^#[0-9a-f]{6}$/i

/** Only files from this host; the styles and the script by their hash. */
function cspFor(styles: string[]): string {
  return [
    "default-src 'none'",
    "img-src 'self'",
    "media-src 'self'",
    `style-src ${styles.map(sha256).join(' ')}`,
    `script-src ${sha256(PRINT_SCRIPT)}`,
    "form-action 'self'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
  ].join('; ')
}

const WEEKDAYS = ['lun', 'mar', 'mer', 'gio', 'ven', 'sab', 'dom']
const utc = (date: string) => new Date(`${date}T00:00:00Z`)
const monthName = (month: string) =>
  new Intl.DateTimeFormat('it-IT', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
    utc(`${month}-01`),
  )
const dayName = (date: string) =>
  new Intl.DateTimeFormat('it-IT', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  }).format(utc(date))
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** Where the page asks for its files: under the token of the link (P2). */
export interface SharePaths {
  /** `/share/<token>` */
  base: string
  /** PUBLIC_URL's origin: a link's preview wants whole addresses (2.2.8) */
  origin?: string
}

const fileUrl = (paths: SharePaths, mediaId: string, ext: 'jpg' | 'mp4') =>
  `${paths.base}/f/${mediaId}.${ext}`
const postUrl = (paths: SharePaths, postId: string) => `${paths.base}/post/${postId}`
const safeLink = (url: string) => /^https:\/\//i.test(url) && URL.canParse(url)

/**
 * What a chat shows when the link is pasted (2.2.8, Meta's Debugger): the client's name and the
 * agency's logo at most, never a post, a caption or a file. The page stays `noindex`.
 */
export interface LinkPreview {
  title: string
  description: string
  /** the page's whole address */
  url?: string | null
  image?: { url: string; alt: string } | null
}

export function previewTags(preview: LinkPreview): string {
  const tags: [string, string][] = [
    ['og:site_name', 'Feedway'],
    ['og:type', 'website'],
    ['og:locale', 'it_IT'],
    ['og:title', preview.title],
    ['og:description', preview.description],
  ]
  if (preview.url) tags.push(['og:url', preview.url])
  if (preview.image) tags.push(['og:image', preview.image.url], ['og:image:alt', preview.image.alt])
  return [
    ...tags.map(([property, content]) => `<meta property="${property}" content="${esc(content)}">`),
    '<meta name="twitter:card" content="summary">',
  ].join('\n')
}

/** The preview of a client's link: «Calendario di <Cliente>» with the agency's logo. */
function clientPreview(view: ClientView, paths: SharePaths): LinkPreview {
  const origin = paths.origin ?? ''
  return {
    title: `Calendario di ${view.clientName}`,
    description: `I contenuti in programma, condivisi da ${view.agencyName}.`,
    url: origin ? `${origin}${paths.base}` : null,
    image:
      origin && view.logos.agency
        ? { url: `${origin}${paths.base}/logo/agenzia.webp`, alt: view.agencyName }
        : null,
  }
}

function page(input: {
  title: string
  body: string
  preview?: LinkPreview | null
  brand?: ShareBrand | null
  /** the styles of a section only some pages have (the statistics) */
  extraCss?: string | null
}): SharePage {
  const { brand } = input
  // a colour from the database, checked again: it goes into a style
  const brandCss =
    brand && HEX.test(brand.background) && HEX.test(brand.text)
      ? `:root{--agency:${brand.background};--on-agency:${brand.text}}`
      : null
  const styles = [SHARE_CSS, input.extraCss, brandCss].filter((css): css is string => !!css)
  const html = `<!doctype html>
<html lang="it">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<title>${esc(input.title)}</title>
${input.preview ? `${previewTags(input.preview)}\n` : ''}${styles.map((css) => `<style>${css}</style>`).join('\n')}
</head>
<body>
<div class="bar"></div>
${input.body}
<script>${PRINT_SCRIPT}</script>
</body>
</html>`
  return { html, csp: cspFor(styles) }
}

/** The platform's mark on one side, the agency that manages the client on the other (§11.10). */
function header(view: ClientView | null, paths: SharePaths, withPrint: boolean): string {
  const agency = view?.logos.agency
    ? `<img class="logo" src="${paths.base}/logo/agenzia.webp" alt="">`
    : ''
  const who = view
    ? `<div class="who"><span class="muted small">Gestito da</span>${agency}<span class="name">${esc(view.agencyName)}</span></div>`
    : ''
  const print = withPrint
    ? '<button type="button" class="btn" data-print hidden>Stampa o salva PDF</button>'
    : ''
  return `<header class="top"><div class="wrap"><img class="mark" src="/share/_/feedway.svg" alt="Feedway"><div class="end">${who}${print}</div></div></header>`
}

/** The picture of a post: a reel's cover photo, else its first file; null without one. */
const pictureOf = (post: ClientViewPost): string | null =>
  post.cover ?? post.files[0]?.mediaId ?? null

function postThumb(post: ClientViewPost, paths: SharePaths, className: string): string {
  const picture = pictureOf(post)
  return picture
    ? `<img class="${className}" src="${fileUrl(paths, picture, 'jpg')}" alt="" loading="lazy">`
    : `<span class="${className} none">${icon(post.type)}</span>`
}

const stateText = (post: ClientViewPost) =>
  `<span class="state ${post.state}">${STATE_LABELS[post.state]}</span>`

function card(post: ClientViewPost, paths: SharePaths): string {
  // «Programmato» is what the calendar expects: written only when it is something else
  const word = post.state === 'scheduled' ? TYPE_LABELS[post.type] : STATE_LABELS[post.state]
  const thumb = pictureOf(post) ? postThumb(post, paths, '') : icon(post.type)
  return `<li><a class="card ${post.state}" href="${postUrl(paths, post.id)}" aria-label="${esc(
    `${post.localTime}, ${TYPE_LABELS[post.type]}, ${STATE_LABELS[post.state]}`,
  )}">${thumb}<span class="t">${post.localTime}</span><span class="w">${word}</span></a></li>`
}

/**
 * A day's posts and contents of the plan in the order of their hours, as the panel's calendar
 * shows them; a content without an hour goes last, and the same hour keeps the posts first.
 */
function dayOf<P, I>(
  month: ClientViewMonth,
  date: string,
  ofPost: (post: ClientViewPost) => P,
  ofPlan: (item: ClientViewPlanItem) => I,
): (P | I)[] {
  const rows: { time: string; plan: number; html: P | I }[] = [
    ...month.posts
      .filter((p) => p.localDate === date)
      .map((p) => ({ time: p.localTime, plan: 0, html: ofPost(p) })),
    ...month.plan
      .filter((p) => p.localDate === date)
      .map((p) => ({ time: p.localTime ?? '99:99', plan: 1, html: ofPlan(p) })),
  ]
  // a stable sort: the server's order stays within the same hour
  return rows
    .sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : a.plan - b.plan))
    .map((r) => r.html)
}

const planCard = (item: ClientViewPlanItem) =>
  `<li><span class="card plan" title="${esc(item.title)}">${icon(item.type)}${
    item.localTime ? `<span class="t">${item.localTime}</span>` : ''
  }<span class="w">${esc(item.title)}</span></span></li>`

function grid(month: ClientViewMonth, view: ClientView, paths: SharePaths): string {
  const days = monthGrid(month.month)
  // the weeks that hold a day of the month, no trailing week of the next one
  const weeks: string[][] = []
  for (let i = 0; i < days.length; i += 7) {
    const week = days.slice(i, i + 7)
    if (week.some((d) => d.startsWith(month.month))) weeks.push(week)
  }
  const rows = weeks
    .map((week) => {
      const cells = week.map((date) => {
        const inside = date.startsWith(month.month) && date >= month.from && date <= month.to
        if (!inside) return '<td class="out"></td>'
        const items = dayOf(month, date, (p) => card(p, paths), planCard).join('')
        const day = Number(date.slice(8))
        return `<td class="${date === view.today ? 'today' : ''}"><span class="num">${String(day)}</span>${
          items ? `<ul class="cards">${items}</ul>` : ''
        }</td>`
      })
      return `<tr>${cells.join('')}</tr>`
    })
    .join('')
  const head = WEEKDAYS.map((d) => `<th scope="col">${d}</th>`).join('')
  return `<div class="grid"><table><caption class="sr">${esc(
    capital(monthName(month.month)),
  )}</caption><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`
}

/** Where it goes out, as the client knows it: «@nome · Forno Luce»; the platforms without names. */
const placesOf = (post: ClientViewPost): string =>
  esc(
    post.accounts.length
      ? [...new Set(post.accounts.map((a) => a.name))].join(' · ')
      : post.platforms.map((p) => PLATFORM_LABELS[p]).join(' · '),
  )

function listItem(post: ClientViewPost, paths: SharePaths): string {
  const places = placesOf(post)
  const caption = post.caption ? `<p class="cap">${esc(post.caption)}</p>` : ''
  return `<li class="item"><a class="row" href="${postUrl(paths, post.id)}">${postThumb(
    post,
    paths,
    'thumb',
  )}<div><div class="meta"><span class="t">${post.localTime}</span>${icon(post.type)}<span>${
    TYPE_LABELS[post.type]
  }</span>${places ? `<span>${places}</span>` : ''}${stateText(post)}</div>${caption}</div></a></li>`
}

const planListItem = (item: ClientViewPlanItem) =>
  `<li class="item plan"><div class="row"><span class="thumb none">${icon(item.type)}</span><div><div class="meta">${
    item.localTime ? `<span class="t">${item.localTime}</span>` : ''
  }<span>${TYPE_LABELS[item.type]}</span><span class="state plan">In preparazione</span></div><p class="cap">${esc(
    item.title,
  )}</p></div></div></li>`

function list(month: ClientViewMonth, view: ClientView, paths: SharePaths): string {
  const dates = [
    ...new Set([...month.posts.map((p) => p.localDate), ...month.plan.map((p) => p.localDate)]),
  ].sort()
  if (dates.length === 0) return ''
  const days = dates.map((date) => {
    const items = dayOf(month, date, (p) => listItem(p, paths), planListItem).join('')
    const label = date === view.today ? `Oggi, ${dayName(date)}` : capital(dayName(date))
    return `<li class="day${date < view.today ? ' past' : ''}"><h3>${esc(label)}</h3><ul class="items">${items}</ul></li>`
  })
  return `<ol class="days">${days.join('')}</ol>`
}

/** The calendar of the client: the months of the view, a grid on a computer, a list on a phone. */
export function renderClientCalendar(view: ClientView, paths: SharePaths): SharePage {
  const clientLogo = view.logos.client
    ? `<img class="logo" src="${paths.base}/logo/cliente.webp" alt="">`
    : ''
  const empty = view.months.every((m) => m.posts.length === 0 && m.plan.length === 0)
  const months = empty
    ? '<p class="empty">Per ora non ci sono contenuti in programma. Torna a guardare più avanti.</p>'
    : view.months
        .map(
          (m) =>
            `<section class="month" aria-label="${esc(capital(monthName(m.month)))}"><h2>${esc(
              capital(monthName(m.month)),
            )}</h2>${grid(m, view, paths)}${list(m, view, paths) || '<p class="empty days-empty">Nessun contenuto in questo mese.</p>'}</section>`,
        )
        .join('')
  const stats = view.insights
    ? renderLinkInsights(view.insights, (id) => `${paths.base}/insights/${id}.webp`, paths.base)
    : ''
  const body = `${header(view, paths, true)}
<main class="wrap screen"><section class="intro">${clientLogo}<div><h1>${esc(view.clientName)}</h1><p class="muted">Calendario dei contenuti condiviso da ${esc(
    view.agencyName,
  )}</p></div></section>${stats}${months}</main>
${printSheets(view, linkSources(view, paths), 'calendar')}`
  return page({
    title: `${view.clientName} · Calendario`,
    body,
    preview: clientPreview(view, paths),
    brand: view.brand,
    extraCss: stats ? LINK_INSIGHTS_CSS : null,
  })
}

// ---------------------------------------------------------------- the print (plan 10 Task 7)

/** Where the sheets take their pictures: under the link's token, or the panel's routes (P5). */
export interface PrintSources {
  /** Feedway's mark */
  mark: string
  /** the JPEG thumbnail of a file */
  thumb: (mediaId: string) => string
  /** null: no logo, the name alone */
  agencyLogo: string | null
  clientLogo: string | null
}

const linkSources = (view: ClientView, paths: SharePaths): PrintSources => ({
  mark: '/share/_/feedway.svg',
  thumb: (id) => fileUrl(paths, id, 'jpg'),
  agencyLogo: view.logos.agency ? `${paths.base}/logo/agenzia.webp` : null,
  clientLogo: view.logos.client ? `${paths.base}/logo/cliente.webp` : null,
})

/**
 * How many cards a day holds on paper, by the weeks of the month (the rows share the page's
 * height): all of them up to `cards`; past it, `withMore` cards and «e altri N». Measured in
 * Chromium on the sizes of the sheet's CSS (a card about 9.2 mm, two lines of a plan's title
 * too, «e altri» 4 mm with its gap): a day of five weeks has 25.5 mm, two cards and the line;
 * one of six 20 mm, two cards or one and the line (controllo B, 29/12). The cell is cut at its
 * height besides, so a row never pushes the last week off the page.
 */
const FIT_BY_WEEKS = {
  4: { cards: 3, withMore: 2 },
  5: { cards: 2, withMore: 2 },
  6: { cards: 2, withMore: 1 },
} as const

function printCard(post: ClientViewPost, sources: PrintSources): string {
  const picture = pictureOf(post)
  const img = picture ? `<img src="${sources.thumb(picture)}" alt="">` : icon(post.type)
  const word = post.state === 'scheduled' ? TYPE_LABELS[post.type] : STATE_LABELS[post.state]
  return `<li class="pcard ${post.state}">${img}<span class="t">${post.localTime}</span><span class="w">${word}</span></li>`
}

const printPlanCard = (item: ClientViewPlanItem, kind: 'calendar' | 'plan') =>
  `<li class="pcard ${kind === 'plan' ? 'full' : 'prep'}">${icon(item.type)}${
    item.localTime ? `<span class="t">${item.localTime}</span>` : ''
  }<span class="w">${esc(item.title)}</span></li>`

function printSheet(
  month: ClientViewMonth,
  view: ClientView,
  sources: PrintSources,
  kind: 'calendar' | 'plan',
): string {
  // the calendar keeps only what comes from today on (§11.10); the plan its month whole
  const from = kind === 'calendar' && view.today > month.from ? view.today : month.from
  const days = monthGrid(month.month)
  const weeks: string[][] = []
  for (let i = 0; i < days.length; i += 7) {
    const week = days.slice(i, i + 7)
    if (week.some((d) => d.startsWith(month.month))) weeks.push(week)
  }
  const fit = FIT_BY_WEEKS[weeks.length as 4 | 5 | 6]
  const rows = weeks
    .map((week) => {
      const cells = week.map((date) => {
        const ofMonth = date.startsWith(month.month)
        const day = ofMonth ? `<span class="num">${String(Number(date.slice(8)))}</span>` : ''
        if (!ofMonth || date < from || date > month.to)
          return `<td class="out"><div class="cell">${day}</div></td>`
        const items = dayOf(
          month,
          date,
          (p) => printCard(p, sources),
          (p) => printPlanCard(p, kind),
        )
        const shown = items.length > fit.cards ? items.slice(0, fit.withMore) : items
        const more =
          items.length > fit.cards
            ? `<li class="more">e altri ${String(items.length - shown.length)}</li>`
            : ''
        const today = kind === 'calendar' && date === view.today ? ' class="today"' : ''
        return `<td${today}><div class="cell">${day}${items.length > 0 ? `<ul>${shown.join('')}${more}</ul>` : ''}</div></td>`
      })
      return `<tr>${cells.join('')}</tr>`
    })
    .join('')
  const head = WEEKDAYS.map((d) => `<th scope="col">${d}</th>`).join('')
  const clientLogo = sources.clientLogo
    ? `<img class="logo" src="${sources.clientLogo}" alt="">`
    : ''
  const agencyLogo = sources.agencyLogo
    ? `<img class="slogo" src="${sources.agencyLogo}" alt="">`
    : ''
  const what = kind === 'plan' ? 'Piano editoriale' : 'Calendario dei contenuti'
  return `<section class="sheet"><div class="strip"></div><div class="head"><div class="side">${clientLogo}<div><h2>${esc(
    capital(monthName(month.month)),
  )}</h2><p class="sub">${esc(view.clientName)} · ${what}</p></div></div><div class="side"><div class="by"><span class="sub">Gestito da</span> <strong>${esc(
    view.agencyName,
  )}</strong></div>${agencyLogo}<img class="fw" src="${sources.mark}" alt="Feedway"></div></div><table class="w${String(
    weeks.length,
  )}"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></section>`
}

/** The pages of the print: one a month, A4 landscape; on the screen only with `paper`. */
function printSheets(
  view: ClientView,
  sources: PrintSources,
  kind: 'calendar' | 'plan',
  paper = false,
): string {
  const months = kind === 'calendar' ? view.months.filter((m) => m.to >= view.today) : view.months
  return `<div class="sheets${paper ? ' paper' : ''}">${months
    .map((m) => printSheet(m, view, sources, kind))
    .join('')}</div>`
}

/** The page the panel opens in a new tab: the sheets on the screen, and the button to print. */
function printPage(view: ClientView, sources: PrintSources, kind: 'calendar' | 'plan'): SharePage {
  const what = kind === 'plan' ? 'Piano editoriale' : 'Calendario'
  const body = `<div class="wrap printbar"><div><h1>${esc(view.clientName)} · ${what}</h1><p class="muted small">Anteprima di stampa: A4 orizzontale, un mese per pagina.</p></div><button type="button" class="btn btn-main" data-print hidden>Stampa o salva PDF</button></div>
${printSheets(view, sources, kind, true)}`
  return page({
    title: `${view.clientName} · ${what} da stampare`,
    body,
    brand: view.brand,
  })
}

/** The client's calendar from the panel (§11.10): the view of a link, never the panel's. */
export const renderClientPrint = (view: ClientView, sources: PrintSources) =>
  printPage(view, sources, 'calendar')

/** The editorial plan from the panel (§11.12): full cards with type, title and time. */
export const renderPlanPrint = (view: ClientView, sources: PrintSources) =>
  printPage(view, sources, 'plan')

/** One post, on a page of its own: the files, the text and the links the link shows. */
export function renderClientPost(
  view: ClientView,
  post: ClientViewPost,
  paths: SharePaths,
): SharePage {
  const files = post.files
    .map((f, i) =>
      f.playable
        ? `<video controls preload="none" playsinline poster="${fileUrl(paths, i === 0 && post.cover ? post.cover : f.mediaId, 'jpg')}"><source src="${fileUrl(paths, f.mediaId, 'mp4')}" type="video/mp4"></video>`
        : `<img src="${fileUrl(paths, f.mediaId, 'jpg')}" alt="">`,
    )
    .join('')
  const links = post.links
    .filter((l) => safeLink(l.url))
    .map(
      (l) =>
        `<a class="btn" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">Vedi su ${PLATFORM_LABELS[l.platform]}</a>`,
    )
    .join('')
  const places = placesOf(post)
  const when = `${capital(dayName(post.localDate))}, ${post.localTime}`
  const body = `${header(view, paths, false)}
<main class="wrap"><div class="post"><a class="back" href="${paths.base}">← Calendario di ${esc(
    view.clientName,
  )}</a><div><h1>${TYPE_LABELS[post.type]} · ${esc(when)}</h1><div class="meta">${stateText(post)}${places ? `<span>${places}</span>` : ''}</div></div>${files ? `<div class="files">${files}</div>` : ''}${
    post.caption ? `<p class="caption">${esc(post.caption)}</p>` : ''
  }${links ? `<div class="links">${links}</div>` : ''}</div></main>`
  // the preview is the calendar's: a post's text or picture never travels with the link
  return page({
    title: `${view.clientName} · ${TYPE_LABELS[post.type]}`,
    body,
    preview: clientPreview(view, paths),
    brand: view.brand,
  })
}

/** The form of a link with a password; `error` after a wrong one or too many. */
export function renderPasswordForm(
  paths: SharePaths,
  error: 'wrong' | 'limited' | null,
): SharePage {
  const message =
    error === 'wrong'
      ? '<p class="error" id="pw-error" role="alert">La password non è giusta.</p>'
      : error === 'limited'
        ? '<p class="error" id="pw-error" role="alert">Troppi tentativi. Riprova tra qualche minuto.</p>'
        : ''
  const described = error ? ' aria-describedby="pw-error" aria-invalid="true"' : ''
  const body = `${header(null, paths, false)}<main class="center"><form class="panel" method="post" action="${paths.base}"><h1>Questo calendario è protetto</h1><p class="muted">Scrivi la password che ti ha dato l'agenzia.</p><div class="field"><label for="pw">Password</label><input id="pw" name="password" type="password" autocomplete="current-password" required maxlength="128" autofocus${described}></div>${message}<button class="btn btn-main" type="submit">Apri il calendario</button></form></main>`
  // behind a password nothing of the client, not even the name
  return page({
    title: 'Calendario protetto',
    body,
    preview: {
      title: 'Calendario protetto',
      description: 'Un calendario di contenuti condiviso con Feedway. Serve la password.',
    },
  })
}

/** The same page for an unknown, revoked or expired link, an archived client, a suspended agency. */
export function renderGone(): SharePage {
  const body = `${header(null, { base: '' }, false)}<main class="center"><div class="panel"><h1>Questo link non è più attivo</h1><p class="muted">Chiedi all'agenzia che te l'ha mandato un link nuovo.</p></div></main>`
  return page({ title: 'Link non più attivo', body })
}
