/**
 * The timeouts of a listener internet reaches (listen-entry.ts). `requestTimeout` is the whole
 * request, body included: Node answers 408 to one not received in time even while its bytes keep
 * coming, so it must outlast a piece of the client's upload page (16 MiB) on a weak phone line;
 * 30 s asked for 4.5 Mbit/s (review of the 0.20.0). A client that stops sending is let go by the
 * idle timeout instead, and a slow start by `headersTimeout`.
 */
export const ENTRY_SERVER_OPTIONS = {
  headersTimeout: 20_000,
  requestTimeout: 10 * 60_000,
} as const

/** A socket with nothing coming or going for this long is closed. */
export const ENTRY_IDLE_MS = 60_000
