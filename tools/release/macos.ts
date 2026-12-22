import assert from "node:assert/strict";

// Inspect a universal Mach-O without executing it on the release host.
// llvm-lipo emits a big-endian fat_arch table with little-endian 64-bit slices.
export function macExecutables(bytes: Buffer) {
  assert.equal(
    bytes.readUInt32BE(0),
    0xcafebabe,
    "Expected a universal binary",
  );
  assert.equal(bytes.readUInt32BE(4), 2);
  const expected = new Set([0x01000007, 0x0100000c]); // x86_64, arm64
  const slices: Buffer[] = [];
  for (const index of [8, 28]) {
    const cpu = bytes.readUInt32BE(index);
    assert.ok(expected.delete(cpu), "Missing or duplicate CPU architecture");
    const start = bytes.readUInt32BE(index + 8);
    const end = start + bytes.readUInt32BE(index + 12);
    assert.ok(start >= 48 && end <= bytes.length);
    const slice = bytes.subarray(start, end);
    assert.equal(slice.readUInt32LE(0), 0xfeedfacf);
    assert.equal(slice.readUInt32LE(4), cpu);
    assert.equal(slice.readUInt32LE(12), 2, "Expected MH_EXECUTE");
    slices.push(slice);
  }
  return slices;
}
