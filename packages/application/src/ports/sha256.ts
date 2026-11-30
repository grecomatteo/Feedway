/** An incremental SHA-256: the digest of a file as it streams, never held whole in memory. */
export interface Sha256 {
  update(bytes: Uint8Array): void
  /** the digest of every byte given, as hex; once */
  hex(): string
}

export type NewSha256 = () => Sha256
