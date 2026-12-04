// Only in the tests: the client's address as the panel counts it (ADR 029, the tunnel's port).
export default defineEventHandler((event) => {
  assertTestRoutes()
  return { ip: getRequestHeader(event, 'x-app-client-ip') ?? null }
})
