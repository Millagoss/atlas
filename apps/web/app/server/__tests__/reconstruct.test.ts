import { describe, it, expect } from "vitest";
import { base64ToUint8Array, uint8ArrayToBase64 } from "../reconstruct";

describe("reconstruct server serialization helpers", () => {
  it("round-trips binary GLB bytes cleanly through base64", () => {
    const original = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 0x02, 0x00, 0x00, 0x00, 0xff, 0x80]);
    const encoded = uint8ArrayToBase64(original);
    const decoded = base64ToUint8Array(encoded);
    expect(decoded).toEqual(original);
  });
});
