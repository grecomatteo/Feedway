// Downloads from an address on the internet (spec agenti e MCP §8.6, plan 10 Task M5): https
// only, the name resolved once and the connection made to that address, private, local and
// service addresses refused also after a redirect, a cap on the bytes and on the time, no cookie
// and no header of ours. Only the worker downloads: the MCP server has no way out.

/** Why a download did not give a file; the agent reads the code. */
export type DownloadRefusal =
  /** not https, credentials or a port in the address, a name that is no host */
  | 'URL_NOT_ALLOWED'
  /** the name leads to a private, local or service address, at once or after a redirect */
  | 'ADDRESS_NOT_ALLOWED'
  | 'TOO_MANY_REDIRECTS'
  | 'FILE_TOO_LARGE'
  | 'DOWNLOAD_TIMEOUT'
  /** the server answered with an error, or the connection fell */
  | 'DOWNLOAD_FAILED'

export class DownloadError extends Error {
  constructor(
    readonly code: DownloadRefusal,
    /** for the log: never the address, which may carry a token */
    detail?: string,
  ) {
    super(detail ? `${code}: ${detail}` : code)
    this.name = 'DownloadError'
  }
}

export interface DownloadedFile {
  /** Read it to the end or stop iterating it: past `maxBytes` it throws FILE_TOO_LARGE. */
  body: AsyncIterable<Uint8Array>
  /** Ends the download at once, read or not: call it whenever the body is left unfinished. */
  close(): void
  /** as the server declared it; null when sent in chunks */
  contentLength: number | null
  /** from `Content-Disposition` or the last part of the path, if any */
  fileName: string | null
  /** the host the bytes came from, after the redirects: what a failure names */
  host: string
}

export interface UrlDownloader {
  /**
   * Opens the download; throws `DownloadError` before the body when the address is refused or the
   * server answers with an error. `timeoutMs` counts the whole download, body included.
   */
  open(url: string, opts: { maxBytes: number; timeoutMs: number }): Promise<DownloadedFile>
}
