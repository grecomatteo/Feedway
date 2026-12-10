/**
 * Pages and static files are read, never written (the ZAP scan of the 0.19.0 test): `TRACE`,
 * `PUT`, `DELETE` and the rest answer 405 instead of the page. The `/api` routes answer for
 * themselves; the one POST a page takes is Android's share to `/condividi` (02.share-target).
 */
export default defineEventHandler((event) => {
  if ((PAGE_METHODS as readonly string[]).includes(event.method)) return
  const path = event.path.split('?')[0] ?? '/'
  if (path === '/api' || path.startsWith('/api/')) return
  if (event.method === 'POST' && path === '/condividi') return
  setResponseHeader(event, 'allow', PAGE_METHODS.join(', '))
  throw createError({ statusCode: 405, statusMessage: 'Method Not Allowed' })
})
