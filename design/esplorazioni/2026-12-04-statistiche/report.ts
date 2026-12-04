// Esplorazione delle statistiche (Task S0, 4/12/2026): il report A4 e la sezione del link del
// cliente, con numeri finti, dagli stessi grafici del pannello (apps/web/shared/charts).
// `node report.ts` scrive report.html e link-section.html qui accanto.
import { writeFileSync } from 'node:fs'
import { lineChart } from '../../../apps/web/shared/charts/index.ts'

const here = new URL('./', import.meta.url)
const DAYS = Array.from({ length: 28 }, (_, i) => new Date(Date.UTC(2026, 9, 22 + i)))
const labels = DAYS.map((d) =>
  new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(d),
)
const wave = (base: number, amp: number, seed: number) =>
  DAYS.map((_, i) =>
    Math.round(
      base +
        amp * Math.sin(i * 0.9 + seed) +
        amp * 0.6 * Math.sin(i * 2.3 + seed * 2) +
        (i % 7 === 5 ? amp * 1.4 : 0),
    ),
  )
const igFollowers = DAYS.map((_, i) => Math.round(4902 + i * 11.56 + 6 * Math.sin(i * 1.1) - (i === 27 ? 6 * Math.sin(27 * 1.1) : 0)))
const fbFollowers = DAYS.map((_, i) => Math.round(1271 + i * 1.37 + (i === 27 ? 0 : 2 * Math.sin(i * 1.3))))

const IMG = '../../feedway-ui-assets/'
const LOGO = '../../assets/'

const tile = (label: string, value: string, delta: string, up = true) =>
  `<div class="tile"><span class="l">${label}</span><b>${value}</b><span class="d ${up ? 'up' : ''}">${up ? '↗' : '↘'} ${delta}</span></div>`

const bars = (rows: [string, number, string, boolean][]) => {
  const max = Math.max(...rows.map((r) => r[1]))
  return `<div class="bars">${rows
    .map(
      ([l, v, d, up]) =>
        `<span>${l}</span><span class="b"><i style="width:${((v / max) * 80).toFixed(1)}%"></i><b>${v.toLocaleString('it-IT', { useGrouping: 'always' } as Intl.NumberFormatOptions)}</b></span><span class="d ${up ? 'up' : ''}">${d}</span>`,
    )
    .join('')}</div>`
}

const chart = (title: string, svg: string, legend = '') =>
  `<section class="chart"><h3>${title}</h3>${legend}${svg}</section>`
const legend2 = (a: string, b: string) =>
  `<div class="legend"><span><i class="c1"></i>${a}</span><span><i class="c2"></i>${b}</span></div>`

const W = 330
const igFollowersSvg = lineChart({ title: 'Follower', labels, series: [{ name: 'Follower', values: igFollowers, slot: 1 }], width: W, height: 170, fromMin: true, xLabels: 4 })
const igViewsSvg = lineChart({ title: 'Visualizzazioni e copertura', labels, series: [{ name: 'Visualizzazioni', values: wave(1720, 520, 1), slot: 1 }, { name: 'Copertura', values: wave(640, 160, 1.4), slot: 2 }], width: W, height: 170, xLabels: 4 })
const fbFollowersSvg = lineChart({ title: 'Follower', labels, series: [{ name: 'Follower', values: fbFollowers, slot: 1 }], width: W, height: 150, fromMin: true, xLabels: 4 })
const fbViewsSvg = lineChart({ title: 'Visualizzazioni e copertura', labels, series: [{ name: 'Visualizzazioni', values: wave(340, 110, 2), slot: 1 }, { name: 'Copertura', values: wave(140, 40, 2.4), slot: 2 }], width: W, height: 150, xLabels: 4 })

const best: [string, string, string, string, string, string, string, string][] = [
  ['adbaa4719c5d6833.jpg', '50% 50%', 'Il pane del lunedì è appena uscito dal forno', 'Instagram · Carosello · lun 16 nov', '6.120', '4.870', '412', '45'],
  ['47a5e2c5a89af42c.jpg', '50% 50%', 'Dietro il banco: come nasce la sfoglia', 'Instagram · Reel · mer 11 nov', '9.840', '6.210', '388', '61'],
  ['85eaab7ce7e4bb91.jpg', '40% 30%', 'Grazie per i 5.000 follower', 'Instagram · Foto · mer 18 nov', '3.940', '3.020', '301', '12'],
  ['adbaa4719c5d6833.jpg', '50% 70%', 'Pane di segale, solo il mercoledì', 'Facebook · Foto · mar 17 nov', '2.210', '1.480', '174', '—'],
  ['85eaab7ce7e4bb91.jpg', '50% 80%', 'Sabato siamo aperti fino alle 20', 'Instagram · Carosello · sab 7 nov', '2.870', '2.110', '149', '23'],
]

const PERIOD = '22 ottobre – 18 novembre 2026'
const head = `<header class="head">
  <div class="who"><span class="alogo">SR</span><span><b>Studio Riva</b></span></div>
  <div class="who"><span class="small">per</span><img class="clogo" src="${IMG}adbaa4719c5d6833.jpg" alt=""><b>Forno Luce</b></div>
</header>`
const foot = (n: number, of: number) => `<footer class="foot">
  <span>Forno Luce · ${PERIOD}</span>
  <span class="fw"><span>Fatto con</span><img src="${LOGO}feedway-horizontal-carbone.svg" alt="Feedway"><span class="pg">${n} di ${of}</span></span>
</footer>`

const pages = [
  `<article class="sheet">${head}
  <div class="title">
    <h1>Statistiche di Forno Luce</h1>
    <p class="sub">${PERIOD} · confronto con i 28 giorni prima (24 set – 21 ott)</p>
    <p class="profiles"><span>${'@fornoluce'}</span> Instagram · <span>Forno Luce</span> Pagina Facebook</p>
  </div>
  <blockquote class="note"><span class="by">Il commento di Studio Riva</span>Novembre è partito bene: il reel sulla sfoglia è il post più visto dell’anno e i salvataggi sono cresciuti di un terzo. A dicembre puntiamo sui caroselli dei dolci di Natale e su due reel in laboratorio.</blockquote>
  <h2>In breve</h2>
  <div class="tiles t3">
    ${tile('Follower, insieme', '6.522', '+349')}
    ${tile('Interazioni, insieme', '2.406', '+9%')}
    ${tile('Post pubblicati', '24', '+5')}
  </div>
  <h2 class="plat"><img src="ig.svg" alt="">Instagram · @fornoluce</h2>
  <div class="tiles t3">
    ${tile('Follower', '5.214', '+312')}
    ${tile('Visualizzazioni', '48.120', '+18%')}
    ${tile('Copertura', '12.430', '+9%')}
    ${tile('Interazioni', '1.982', '+11%')}
    ${tile('Visite al profilo', '640', '−4%', false)}
    ${tile('Clic sul link', '86', '+12%')}
  </div>
  <div class="two">
    ${chart('Follower', igFollowersSvg)}
    ${chart('Visualizzazioni e copertura', igViewsSvg, legend2('Visualizzazioni', 'Copertura'))}
  </div>
  ${foot(1, 3)}</article>`,
  `<article class="sheet">${head}
  <h2 class="plat"><img src="ig.svg" alt="">Instagram · @fornoluce, continua</h2>
  <div class="two">
    <section class="chart"><h3>Interazioni per tipo</h3>${bars([['Mi piace', 1412, '+9%', true], ['Salvataggi', 242, '+31%', true], ['Commenti', 186, '−6%', false], ['Condivisioni', 142, '+22%', true]])}</section>
    <section class="chart"><h3>Per tipo di post</h3><table class="tbl"><thead><tr><th>Tipo</th><th>Post</th><th>Visual. medie</th><th>Interaz. medie</th></tr></thead><tbody>
      <tr><td>Reel</td><td>4</td><td>4.870</td><td>182</td></tr><tr><td>Carosello</td><td>6</td><td>2.940</td><td>121</td></tr><tr><td>Foto</td><td>5</td><td>1.610</td><td>64</td></tr><tr><td>Storie</td><td>12</td><td>410</td><td>—</td></tr></tbody></table></section>
  </div>
  <h2 class="plat"><img src="fb.svg" alt="">Facebook · Forno Luce</h2>
  <div class="tiles t3">
    ${tile('Follower', '1.308', '+37')}
    ${tile('Visualizzazioni', '9.460', '+6%')}
    ${tile('Copertura', '3.910', '+2%')}
    ${tile('Interazioni', '424', '+4%')}
    ${tile('Clic sul link', '41', '−8%', false)}
    ${tile('Post pubblicati', '9', '+1')}
  </div>
  <div class="two">
    ${chart('Follower', fbFollowersSvg)}
    ${chart('Visualizzazioni e copertura', fbViewsSvg, legend2('Visualizzazioni', 'Copertura'))}
  </div>
  ${foot(2, 3)}</article>`,
  `<article class="sheet">${head}
  <h2>I post migliori</h2>
  <p class="sub">Per interazioni, Instagram e Facebook insieme</p>
  <ol class="best">${best
    .map(
      ([img, pos, t, m, v, r, i, s], n) =>
        `<li><span class="n">${n + 1}</span><img src="${IMG}${img}" style="object-position:${pos}" alt=""><div class="t"><b>${t}</b><span>${m}</span></div><dl><div><dt>Visualizzazioni</dt><dd>${v}</dd></div><div><dt>Copertura</dt><dd>${r}</dd></div><div><dt>Interazioni</dt><dd>${i}</dd></div><div><dt>Salvataggi</dt><dd>${s}</dd></div></dl></li>`,
    )
    .join('')}</ol>
  <section class="notes"><h3>Come leggere i numeri</h3>
  <p><b>Visualizzazioni:</b> quante volte i contenuti sono stati visti, anche più volte dalla stessa persona. <b>Copertura:</b> quante persone diverse li hanno visti. Per questo la copertura di Instagram e di Facebook non si somma.</p>
  <p><b>Interazioni:</b> mi piace, commenti, condivisioni e salvataggi. I giorni sono quelli di Meta, che li chiude alle 9 del mattino ora italiana.</p></section>
  ${foot(3, 3)}</article>`,
]

const css = `
@font-face{font-family:Sora;src:url(../2026-11-19-nuova-direzione/Sora-Variable.ttf);font-weight:100 900}
@page{size:A4;margin:0}
*{box-sizing:border-box}
:root{--chart-1:#257de0;--chart-2:#f47230;--chart-grid:#E7E3DC;--chart-surface:#fff;--text:#242321;--muted:#625E58;--border:#E7E3DC;--sunken:#F4F2EE}
body{margin:0;background:#e9e6df;color:var(--text);font:9pt/1.4 Inter,system-ui,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.sheet{width:210mm;height:297mm;padding:14mm 14mm 12mm;background:#fff;display:flex;flex-direction:column;gap:5mm;break-after:page;margin:0 auto 8mm;overflow:hidden;position:relative}
@media print{body{background:#fff}.sheet{margin:0}}
.head{display:flex;justify-content:space-between;align-items:center;padding-bottom:4mm;border-bottom:.3mm solid var(--border)}
.who{display:flex;align-items:center;gap:2.5mm;font-size:10pt}
.alogo{width:9mm;height:9mm;border-radius:2mm;background:#242321;color:#fff;display:flex;align-items:center;justify-content:center;font-weight:600;font-size:9pt}
.clogo{width:9mm;height:9mm;border-radius:2mm;object-fit:cover;outline:.25mm solid rgb(0 0 0 / .1);outline-offset:-.25mm}
.small{color:var(--muted);font-size:8pt}
h1{font:650 22pt/1.15 Sora,sans-serif;letter-spacing:-.025em;margin:0}
h2{font:650 12.5pt/1.2 Sora,sans-serif;letter-spacing:-.015em;margin:2mm 0 0;display:flex;align-items:center;gap:2mm}
h2 img{width:4.5mm;height:4.5mm}
h3{font-size:9pt;font-weight:600;margin:0 0 2mm}
.title{display:flex;flex-direction:column;gap:1.5mm;margin-top:2mm}
.sub{color:var(--muted);margin:0}
.profiles{margin:0;color:var(--muted)}.profiles span{color:var(--text);font-weight:600}
.note{margin:0;padding:3.5mm 4.5mm;background:var(--sunken);border-radius:2.5mm;font-size:9.5pt;line-height:1.5}
.note .by{display:block;font-size:8pt;color:var(--muted);margin-bottom:1mm}
.tiles{display:grid;gap:2.5mm}.t3{grid-template-columns:repeat(3,1fr)}
.tile{border:.3mm solid var(--border);border-radius:2.5mm;padding:3mm 3.5mm;display:flex;flex-direction:column;gap:.5mm}
.tile .l{color:var(--muted);font-size:8pt}.tile b{font-size:16pt;font-weight:600;letter-spacing:-.01em}
.d{font-size:8pt;color:var(--muted)}.d.up{color:#17693F}
.two{display:grid;grid-template-columns:1fr 1fr;gap:4mm}
.chart{border:.3mm solid var(--border);border-radius:2.5mm;padding:3mm;break-inside:avoid}
.chart svg{width:100%;height:auto;display:block;overflow:visible}
.fw-chart .tick{font-size:9px;fill:var(--muted)}.fw-chart .end{font-size:10px;font-weight:600;fill:var(--text)}
.legend{display:flex;gap:4mm;font-size:8pt;margin-bottom:1.5mm}.legend i{display:inline-block;width:4mm;height:.6mm;border-radius:1mm;margin-right:1.5mm;vertical-align:middle}.c1{background:var(--chart-1)}.c2{background:var(--chart-2)}
.bars{display:grid;grid-template-columns:22mm 1fr 10mm;gap:3mm 2mm;align-items:center;margin-top:3mm}
.bars .b{display:flex;align-items:center;gap:1.5mm}.bars i{height:3mm;background:var(--chart-1);border-radius:0 1mm 1mm 0}.bars b{font-weight:600;font-size:8.5pt}.bars .d{text-align:right}
.tbl{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}.tbl th{font-size:7.5pt;color:var(--muted);font-weight:600;text-align:left;padding:1.5mm 1mm;border-bottom:.3mm solid var(--border)}.tbl td{padding:2mm 1mm;border-bottom:.3mm solid var(--border)}.tbl tr:last-child td{border-bottom:0}
.best{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:3mm}
.best li{display:grid;grid-template-columns:5mm 22mm 1fr;gap:3mm;align-items:center;border:.3mm solid var(--border);border-radius:2.5mm;padding:3mm;break-inside:avoid}
.best .n{font-weight:600;color:var(--muted);text-align:center}
.best img{width:22mm;height:22mm;object-fit:cover;border-radius:1.5mm;grid-row:span 2}
.best .t b{display:block;font-size:10pt}.best .t span{color:var(--muted);font-size:8pt}
.best dl{grid-column:3;display:grid;grid-template-columns:repeat(4,1fr);margin:0;gap:2mm}.best dt{font-size:7.5pt;color:var(--muted)}.best dd{margin:0;font-weight:600;font-size:10pt}
.notes{margin-top:auto;color:var(--muted);font-size:8pt}.notes h3{color:var(--text)}.notes p{margin:0 0 1.5mm;max-width:none}
.foot{margin-top:auto;display:flex;justify-content:space-between;align-items:center;padding-top:3mm;border-top:.3mm solid var(--border);color:var(--muted);font-size:7.5pt}
.notes + .foot{margin-top:0}
.fw{display:flex;align-items:center;gap:1.5mm}.fw img{height:3.6mm}.pg{margin-left:3mm}
`
const icon = (d: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#242321" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`
writeFileSync(new URL('ig.svg', here), icon('<rect width="20" height="20" x="2" y="2" rx="5" ry="5"/><path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"/><line x1="17.5" x2="17.51" y1="6.5" y2="6.5"/>'))
writeFileSync(new URL('fb.svg', here), icon('<path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z"/>'))
writeFileSync(
  new URL('report.html', here),
  `<!doctype html><html lang="it"><head><meta charset="utf-8"><title>Report-Forno-Luce-2026-10-22-2026-11-18</title><style>${css}</style></head><body>${pages.join('')}</body></html>`,
)

// The section of the client's link (D-150.2): the sections chosen for the report, 28 days.
const linkSvg = (width: number, height: number, xLabels: number) =>
  lineChart({
    title: 'Follower di @fornoluce',
    labels,
    series: [{ name: 'Follower', values: igFollowers, slot: 1 }],
    width,
    height,
    fromMin: true,
    xLabels,
  })
writeFileSync(
  new URL('link-section.html', here),
  `<section class="fw-stats" aria-labelledby="fw-stats-h">
  <h2 id="fw-stats-h">Statistiche</h2>
  <p class="small fw-sub">Ultimi 28 giorni · 22 ott – 18 nov · <a href="#">Ottobre</a></p>
  <h3 class="fw-plat">@fornoluce · Instagram</h3>
  <div class="fw-tiles">${[['Follower', '5.214', '+312'], ['Visualizzazioni', '48.120', '+18%'], ['Copertura', '12.430', '+9%'], ['Interazioni', '1.982', '+11%']].map(([l, v, d]) => `<div class="fw-tile"><span>${l}</span><b>${v}</b><em>↗ ${d}</em></div>`).join('')}</div>
  <div class="fw-two">
  <div><h4 class="fw-h4">Follower</h4><div class="fw-chart-card"><span class="fw-narrow">${linkSvg(318, 170, 3)}</span><span class="fw-wide">${linkSvg(510, 210, 5)}</span></div></div>
  <div><h4 class="fw-h4">I post migliori</h4>
  <ol class="fw-best">${best
    .slice(0, 3)
    .map(
      ([img, pos, t, m, , , i]) =>
        `<li><img src="/share/_/proto/${img}" style="object-position:${pos}" alt=""><span><b>${t}</b><small>${m.replace('Instagram · ', '')} · ${i} interazioni</small></span></li>`,
    )
    .join('')}</ol></div>
  </div>
  <p class="small fw-sub">Numeri di Meta, aggiornati ogni mattina.</p>
</section>`,
)
console.log('ok')
