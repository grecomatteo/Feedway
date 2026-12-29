import { createHash } from 'node:crypto'
import type { UploadPageView } from '@app/application'
import { SHARE_CSS } from '../share/render.js'
import { previewTags } from '../share/render.js'
import type { LinkPreview, SharePage } from '../share/render.js'

// The page of an upload link (plan 10 Task M5, spec agenti e MCP §6.3): the person opens it from
// the chat, on the phone or the computer, picks photos and videos, and each one goes with a `PUT`
// to the link's address. HTML written by the server in the style of the client's page (the same
// tokens and CSS), one script allowed by its hash; every text escaped.

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}
const esc = (value: string) => value.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c)
const sha256 = (text: string) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`

const UPLOAD_CSS = `
.up{width:100%;max-width:560px;margin:0 auto;padding:32px 16px 48px;display:grid;gap:24px}
.up h1{font-size:24px}
.lead{display:grid;gap:8px}
.drop{display:grid;justify-items:center;gap:12px;padding:32px 16px;border:1.5px dashed var(--border-strong);border-radius:12px;background:var(--surface);text-align:center;cursor:pointer}
.drop.over{border-color:var(--brand);background:var(--nav-hover)}
.drop .ic{width:28px;height:28px;color:var(--text-muted)}
.drop input{position:absolute;width:1px;height:1px;opacity:0}
.drop:focus-within{outline:2px solid var(--focus);outline-offset:2px}
.drop .drag{display:none}
@media (hover:hover) and (pointer:fine){.drop .drag{display:block}}
.hint{font-size:13px;color:var(--text-muted)}
.queue{list-style:none;margin:0;padding:0;border:1px solid var(--border);border-radius:10px;background:var(--surface);overflow:hidden}
.queue:empty{display:none}
.queue li{display:grid;grid-template-columns:1fr auto;gap:4px 12px;align-items:center;padding:12px;border-top:1px solid var(--border)}
.queue li:first-child{border-top:0}
.fname{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;min-width:0}
.fstate{font-size:13px;color:var(--text-muted);font-variant-numeric:tabular-nums;text-align:right}
.fstate.ok{color:var(--success)}
.fstate.ko{color:var(--danger)}
.ferr{grid-column:1/-1;font-size:13px;color:var(--danger)}
.meter{grid-column:1/-1;height:4px;border-radius:2px;background:var(--surface-sunken);overflow:hidden}
.meter span{display:block;height:100%;width:0;background:var(--brand);transition:width .2s ease}
.done{padding:12px 16px;border-radius:10px;background:var(--surface-sunken)}
@media (prefers-reduced-motion:reduce){.meter span{transition:none}}
`

/**
 * Sends the files one at a time, with the progress of each; the answer of the server says
 * what arrived or why not. No library: XMLHttpRequest gives the upload's progress. A file above
 * 16 MiB goes in pieces with `Content-Range` (Cloudflare refuses a request above 100 MB, ADR
 * 029); a piece lost on the way is sent again, from where the server says it stopped: when the
 * network is back, or after a wait that grows to 30 s, up to 8 times (2.2.9). Leaving the page
 * while a file goes asks first.
 */
export const UPLOAD_SCRIPT = `(function(){
var main=document.querySelector('[data-upload]');if(!main)return;
var input=main.querySelector('input[type=file]'),drop=main.querySelector('.drop'),list=main.querySelector('.queue'),count=main.querySelector('[data-count]'),done=main.querySelector('[data-done]');
var max=+main.getAttribute('data-max'),got=+main.getAttribute('data-received'),waiting=[],busy=false,PIECE=16777216;
var target=location.pathname.replace(/\\/+$/,'')+'/file';
main.querySelector('[data-js]').hidden=false;main.querySelector('[data-nojs]').hidden=true;
function mb(n){return n<1e6?Math.max(1,Math.round(n/1e3))+' KB':(n/1e6).toFixed(n<1e7?1:0).replace('.',',')+' MB'}
function show(){count.textContent=got+' di '+max;done.hidden=got===0}
function row(f){var li=document.createElement('li'),n=document.createElement('span'),s=document.createElement('span'),m=document.createElement('div'),b=document.createElement('span');
n.className='fname';n.textContent=f.name;s.className='fstate';s.textContent=mb(f.size)+' · in attesa';m.className='meter';m.appendChild(b);li.appendChild(n);li.appendChild(s);li.appendChild(m);list.appendChild(li);return{li:li,s:s,m:m,b:b}}
function fail(r,text){r.s.className='fstate ko';r.s.textContent='Non caricato';r.m.remove();var e=document.createElement('p');e.className='ferr';e.textContent=text;r.li.appendChild(e)}
function next(){if(busy)return;var item=waiting.shift();if(!item)return;busy=true;var f=item.f,r=item.r,big=f.size>PIECE,tries=0,waits=0,id=window.crypto&&crypto.randomUUID?crypto.randomUUID():String(Math.random()).slice(2)+Date.now();
if(got>=max){fail(r,'Il link ha già tutti i file che può ricevere.');busy=false;return next()}
function end(){busy=false;next()}
function send(from){var to=Math.min(from+PIECE,f.size),x=new XMLHttpRequest();x.open('PUT',target);x.setRequestHeader('x-file-name',encodeURIComponent(f.name));
if(big){x.setRequestHeader('content-range','bytes '+from+'-'+(to-1)+'/'+f.size);x.setRequestHeader('x-upload-id',id)}
x.upload.onprogress=function(e){if(e.lengthComputable){var p=Math.round((big?from+e.loaded:e.loaded)/(big?f.size:e.total)*100);r.b.style.width=p+'%';r.s.textContent=p+'%'}};
x.onload=function(){var body={};try{body=JSON.parse(x.responseText)}catch(e){}
if(x.status===202&&typeof body.received==='number'){tries=0;return send(body.received)}
if(x.status===409&&body.received===0&&from>0){fail(r,'Il caricamento si è interrotto: ricarica la pagina per vedere se il file è arrivato, altrimenti riprova.');return end()}
if(x.status===409&&typeof body.received==='number'&&tries<3){tries++;return send(body.received)}
if(x.status===201){got=body.received||got+1;r.s.className='fstate ok';r.s.textContent='Caricato';r.m.remove();show();return end()}
if((x.status===408||x.status===429||(big&&x.status>=502&&x.status<=504))&&waits<24){waits++;var after=parseInt(x.getResponseHeader('retry-after')||'',10);if(!(after>0))after=2;r.s.textContent='In attesa: riprende da solo';setTimeout(function(){send(from)},Math.min(Math.max(after,2),60)*1000);return}
fail(r,body.message||'Non è stato possibile caricarlo. Riprova.');end()};
x.onerror=function(){if(big&&tries<8){tries++;r.s.textContent='Senza rete: riprende da solo';var again=function(){send(from)};if(navigator.onLine===false)window.addEventListener('online',again,{once:true});else setTimeout(again,Math.min(2000*Math.pow(2,tries-1),30000));return}fail(r,'La connessione si è interrotta. Riprova.');end()};
x.send(big?f.slice(from,to):f)}
r.s.textContent='0%';send(0)}
function add(files){for(var i=0;i<files.length;i++){waiting.push({f:files[i],r:row(files[i])})}next()}
window.addEventListener('beforeunload',function(e){if(busy||waiting.length){e.preventDefault();e.returnValue=''}});
input.addEventListener('change',function(){add(input.files);input.value=''});
['dragenter','dragover'].forEach(function(t){drop.addEventListener(t,function(e){e.preventDefault();drop.classList.add('over')})});
['dragleave','drop'].forEach(function(t){drop.addEventListener(t,function(){drop.classList.remove('over')})});
drop.addEventListener('drop',function(e){e.preventDefault();if(e.dataTransfer)add(e.dataTransfer.files)});
show()})()`

const UPLOAD_ICON =
  '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V4m0 0-4 4m4-4 4 4"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/></svg>'

const time = (at: Date, timeZone: string) =>
  new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit', timeZone }).format(at)
/** «giovedì 13 dicembre alle 18:30»: a link from the panel stays open for days */
const dayAndTime = (at: Date, timeZone: string) =>
  `${new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long', timeZone }).format(at)} alle ${time(at, timeZone)}`

const mb = (bytes: number) => `${String(Math.floor(bytes / 1_000_000))} MB`

function cspFor(styles: string[]): string {
  return [
    "default-src 'none'",
    "img-src 'self'",
    `style-src ${styles.map(sha256).join(' ')}`,
    `script-src ${sha256(UPLOAD_SCRIPT)}`,
    "connect-src 'self'",
    "form-action 'none'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
  ].join('; ')
}

function page(
  title: string,
  body: string,
  script: boolean,
  preview: LinkPreview | null = null,
): SharePage {
  const styles = [SHARE_CSS, UPLOAD_CSS]
  const html = `<!doctype html>
<html lang="it">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<title>${esc(title)}</title>
${preview ? `${previewTags(preview)}\n` : ''}${styles.map((css) => `<style>${css}</style>`).join('\n')}
</head>
<body>
<div class="bar"></div>
<header class="top"><div class="wrap"><img class="mark" src="/share/_/feedway.svg" alt="Feedway"></div></header>
${body}
${script ? `<script>${UPLOAD_SCRIPT}</script>` : ''}
</body>
</html>`
  return { html, csp: cspFor(styles) }
}

/** Where the page answers: `/carica/<token>`, and the public origin (empty when not set). */
export interface UploadPaths {
  base: string
  origin: string
}

export function renderUploadPage(view: UploadPageView, paths: UploadPaths): SharePage {
  return view.fromPanel ? clientPage(view, paths) : chatPage(view, paths)
}

/**
 * The preview in a chat (2.2.8): who asks, for which client, and the agency's logo, or Feedway's
 * icon without one (prova 0.20.0, punto 12); never a file. A crawler needs whole addresses.
 */
const uploadPreview = (view: UploadPageView, paths: UploadPaths): LinkPreview => ({
  title: view.agencyName ? `${view.agencyName} ti chiede dei file` : 'Ti chiedono dei file',
  description: `Carica foto e video per ${view.clientName}.`,
  url: paths.origin ? `${paths.origin}${paths.base}` : null,
  image: !paths.origin
    ? null
    : view.agencyLogo
      ? { url: `${paths.origin}${paths.base}/logo.webp`, alt: view.agencyName }
      : { url: `${paths.origin}/share/_/feedway.png`, alt: 'Feedway' },
})

/** The limits and the end of the link, the same on both pages. */
const limitsLine = (view: UploadPageView, until: string) =>
  `<p class="hint">Fino a ${String(view.maxFiles)} file. Foto fino a ${mb(view.limits.maxImageBytes)}, video fino a ${mb(view.limits.maxVideoBytes)}. Il link scade ${until}.</p>`

const picker = `<div data-js hidden>
<label class="drop">${UPLOAD_ICON}<span class="btn btn-main">Scegli foto e video</span><span class="hint drag">oppure trascinali qui</span><input type="file" multiple accept="image/*,video/*"></label>
</div>
<p class="error" data-nojs>Per caricare i file serve JavaScript attivo nel browser.</p>
<ul class="queue" aria-live="polite"></ul>`

/**
 * «Chiedi file al cliente» (2.2.7): the client opens it, so it speaks of the agency that asks
 * and never of the library, its folders or a chat.
 */
function clientPage(view: UploadPageView, paths: UploadPaths): SharePage {
  const received = view.received.length
  const asks = view.agencyName
    ? `<strong>${esc(view.agencyName)}</strong> ti chiede`
    : 'Ti chiedono'
  const body = `<main class="up" data-upload data-max="${String(view.maxFiles)}" data-received="${String(received)}">
<div class="lead"><h1>Carica foto e video</h1><p class="muted">${asks} foto e video per <strong>${esc(view.clientName)}</strong>. Scegli i file da qui: arrivano direttamente all’agenzia.</p></div>
${picker}
<p class="done" data-done hidden>File arrivati: <strong data-count>${String(received)} di ${String(view.maxFiles)}</strong>. Puoi aggiungerne altri o chiudere la pagina.</p>
${limitsLine(view, dayAndTime(view.expiresAt, view.timeZone))}
</main>`
  return page(`Carica per ${view.clientName}`, body, true, uploadPreview(view, paths))
}

function chatPage(view: UploadPageView, paths: UploadPaths): SharePage {
  const where = view.folderName
    ? `nella libreria di <strong>${esc(view.clientName)}</strong>, cartella «${esc(view.folderName)}»`
    : `nella libreria di <strong>${esc(view.clientName)}</strong>`
  const received = view.received.length
  const body = `<main class="up" data-upload data-max="${String(view.maxFiles)}" data-received="${String(received)}">
<div class="lead"><h1>Carica foto e video</h1><p class="muted">Vanno ${where}. Li hai chiesti da ${esc(view.agentName)}: quando hai finito, torna nella chat.</p></div>
${picker}
<p class="done" data-done hidden>File arrivati: <strong data-count>${String(received)} di ${String(view.maxFiles)}</strong>. Puoi aggiungerne altri o tornare nella chat.</p>
${limitsLine(view, `alle ${time(view.expiresAt, view.timeZone)}`)}
</main>`
  return page(`Carica per ${view.clientName}`, body, true, uploadPreview(view, paths))
}

/** The same page for a link unknown, expired, full or of a person who can no longer upload. */
export function renderUploadGone(): SharePage {
  const body = `<main class="center"><div class="panel"><h1>Questo link di caricamento non è più attivo</h1><p class="muted">È scaduto o ha già ricevuto tutti i file. Chiedine uno nuovo a chi te l’ha mandato.</p></div></main>`
  return page('Link non più attivo', body, false)
}
