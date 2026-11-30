// Draws the link preview (Open Graph, 1200×630 PNG) from the brand kit's social template
// (design/brief-feedway/brand/Feedway-Brand-Kit-v1.0/05-Social), with the site's motto in place of
// the kit's. Run it again when the motto changes:
//   pnpm --filter @app/site og-image
import { readFile } from 'node:fs/promises'
import { chromium } from '@playwright/test'

const pub = new URL('../public/', import.meta.url)
const logo = await readFile(new URL('brand/feedway-horizontal-carbone.svg', pub), 'utf8')
const font = (await readFile(new URL('fonts/Sora-Variable.ttf', pub))).toString('base64')

const html = `<!doctype html>
<html lang="it"><head><meta charset="utf-8"><style>
@font-face { font-family: Sora; src: url(data:font/ttf;base64,${font}); font-weight: 100 800; }
* { margin: 0; box-sizing: border-box; }
body { width: 1200px; height: 630px; background: #FF762E; color: #242321; font-family: Sora; }
.logo { position: absolute; left: 64px; top: 56px; height: 86px; }
.logo svg { height: 100%; width: auto; }
h1 { position: absolute; left: 64px; right: 64px; top: 248px; font-weight: 650;
  font-size: 76px; line-height: 1.12; letter-spacing: -0.03em; }
p { position: absolute; left: 66px; bottom: 76px; font-weight: 450; font-size: 28px; }
</style></head><body>
<div class="logo">${logo}</div>
<h1>Tutta la tua agenzia,<br>in un solo posto.</h1>
<p>Clienti, team, piano editoriale e pubblicazioni.</p>
</body></html>`

const browser = await chromium.launch(
  process.env.PLAYWRIGHT_CHROMIUM_PATH
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH }
    : {},
)
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } })
await page.setContent(html)
await page.evaluate(() => document.fonts.ready)
await page.screenshot({ path: new URL('brand/og-feedway.png', pub).pathname })
await browser.close()
console.log('public/brand/og-feedway.png')
