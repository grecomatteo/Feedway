/** Bytes from the system's secure random generator: tokens are built from these in the domain. */
export interface RandomSource {
  bytes(length: number): Uint8Array
}
