/**
 * Android's share sheet posts the shared files to `/condividi` (plan 10, Task 9). The service
 * worker takes that POST; when it does not run (site data cleared, first start) the POST reaches
 * the panel, which must never receive a share directly (P9). It answers at once, without reading
 * the body, with the page, which then says there is nothing to upload.
 */
export default defineEventHandler((event) => {
  if (event.method !== 'POST' || (event.path.split('?')[0] ?? '') !== '/condividi') return
  // the body stays unread: the socket closes after the answer instead of draining it
  setResponseHeader(event, 'connection', 'close')
  return sendRedirect(event, '/condividi', 303)
})
