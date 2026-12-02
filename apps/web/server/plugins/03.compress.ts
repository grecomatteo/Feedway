/**
 * The panel's answers compressed (plan 11 Task 7): the page, the translations and the JSON, when
 * the browser asks for it. See server/utils/compress.ts for what is left as it is.
 */
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('beforeResponse', (event, response) => {
    if (event.method === 'HEAD' || event.node.res.headersSent) return
    // a request from the server itself (the error page's localFetch, server/error.ts) reads the
    // body as text: it is compressed, if at all, when the outer answer leaves
    if ((event.node.req as { __unenv__?: unknown }).__unenv__ !== undefined) return
    const status = event.node.res.statusCode
    if (status === 204 || status === 304) return
    const done = compressBody(response.body, {
      acceptEncoding: getRequestHeader(event, 'accept-encoding'),
      contentType: event.node.res.getHeader('content-type')?.toString(),
      contentEncoding: event.node.res.getHeader('content-encoding')?.toString(),
    })
    if (done === null) return
    setResponseHeader(event, 'content-type', done.contentType)
    setResponseHeader(event, 'content-encoding', done.encoding)
    appendResponseHeader(event, 'vary', 'accept-encoding')
    event.node.res.removeHeader('content-length')
    response.body = done.body
  })
})
