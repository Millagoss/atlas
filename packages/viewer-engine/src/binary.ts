// @atlas/viewer-engine/binary — Shared binary asset byte extraction helpers.

export type BinaryByteInput = Uint8Array | ArrayBuffer | readonly number[];

export function extractBinaryAndUrl(
  meta: Readonly<Record<string, unknown>>,
  bytesKey: string,
  urlKey: string,
): { readonly bytes: BinaryByteInput | null; readonly url: string | null } | null {
  const rawBytes = meta[bytesKey];
  const rawUrl = meta[urlKey];
  const bytes =
    rawBytes instanceof Uint8Array || rawBytes instanceof ArrayBuffer || Array.isArray(rawBytes)
      ? (rawBytes as BinaryByteInput)
      : null;
  const url = typeof rawUrl === "string" && rawUrl.length > 0 ? rawUrl : null;
  if (!bytes && !url) return null;
  return { bytes, url };
}

export function toArrayBuffer(bytes: BinaryByteInput): ArrayBuffer {
  if (bytes instanceof ArrayBuffer) {
    return bytes;
  }
  if (bytes instanceof Uint8Array) {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return copy.buffer;
  }
  return new Uint8Array(bytes).buffer;
}
