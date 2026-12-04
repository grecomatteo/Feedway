import { MCP_APP_VIEWS, type McpAppView, type McpTool } from '@app/application'
import type { McpServer } from '@modelcontextprotocol/server'
import page from './views.html?raw'

// The previews of Feedway in a chat (MCP Apps, plan 10 Task M11, spec agenti e MCP §6.9): one
// `ui://` resource per view, our own HTML and CSS with the redesign's tokens, no script or file
// from outside. A tool with a view names its resource in `_meta`; a chat without MCP Apps ignores
// it and reads the answer as text.

/** The extension of MCP Apps, as clients declare it in their capabilities. */
export const UI_EXTENSION = 'io.modelcontextprotocol/ui'
export const VIEW_MIME_TYPE = 'text/html;profile=mcp-app'
/** Where the view's data travels in a result: `_meta`, which the model does not read. */
export const VIEW_DATA_KEY = 'feedway/view'

export const viewUri = (view: McpAppView) => `ui://feedway/${view}.html`

/** The page of one view: the same file, told which view it draws. */
export const viewHtml = (view: McpAppView) => page.replace('__VIEW__', view)

/** What the tool's definition says about its view, for MCP Apps and for ChatGPT. */
export function viewMetaOf(tool: McpTool): Record<string, unknown> {
  if (!tool.view) return {}
  const uri = viewUri(tool.view.app)
  return {
    ui: { resourceUri: uri },
    'openai/outputTemplate': uri,
    'openai/widgetAccessible': true,
  }
}

/** Whether the client draws the views: it declared the extension of MCP Apps. */
export function drawsViews(capabilities: unknown): boolean {
  const extensions = (capabilities as { extensions?: Record<string, unknown> } | undefined)
    ?.extensions
  return extensions?.[UI_EXTENSION] !== undefined
}

/** The views on the server of one request: those its tools use. */
export function registerViews(server: McpServer, tools: readonly McpTool[]): void {
  const used = new Set(tools.flatMap((t) => (t.view ? [t.view.app] : [])))
  for (const view of MCP_APP_VIEWS) {
    if (!used.has(view)) continue
    const uri = viewUri(view)
    // nothing from outside: no address the page may load or call
    const csp = { connectDomains: [], resourceDomains: [] }
    server.registerResource(
      `view-${view}`,
      uri,
      {
        title: VIEW_TITLES[view],
        description: `Anteprima di Feedway: ${VIEW_TITLES[view].toLowerCase()}.`,
        mimeType: VIEW_MIME_TYPE,
        _meta: { ui: { csp, prefersBorder: false } },
      },
      () =>
        Promise.resolve({
          contents: [
            {
              uri,
              mimeType: VIEW_MIME_TYPE,
              text: viewHtml(view),
              _meta: {
                ui: { csp, prefersBorder: false },
                'openai/widgetCSP': { connect_domains: [], resource_domains: [] },
                'openai/widgetDescription': VIEW_TITLES[view],
                'openai/widgetPrefersBorder': false,
              },
            },
          ],
        }),
    )
  }
}

const VIEW_TITLES: Readonly<Record<McpAppView, string>> = {
  post: 'Il post come uscirà',
  calendar: 'Il calendario del cliente',
  bulk: 'La programmazione in blocco',
  upload: 'Il caricamento dei file',
  insights: 'Le statistiche del cliente',
}
