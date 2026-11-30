/** 0 when the MCP server answers its health check on MCP_PORT, otherwise 1. */
const port = process.env['MCP_PORT'] ?? '3100'
fetch(`http://127.0.0.1:${port}/health`).then(
  (r) => process.exit(r.ok ? 0 : 1),
  () => process.exit(1),
)
