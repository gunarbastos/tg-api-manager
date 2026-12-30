import test from "node:test";
import assert from "node:assert/strict";
import {
  version,
  decision,
  required,
  requiredForVersion,
} from "./release/policy.ts";
test("release eligibility requires conclusive results for every check and never publishes", () => {
  const ok = Object.fromEntries(required.map((name) => [name, "success"]));
  assert.equal(decision(ok), "manual-review");
  assert.equal(decision({}, []), "draft");
  assert.equal(decision({ failed: "failed" }, []), "blocked");
  for (const name of required) {
    const missing = { ...ok };
    delete missing[name];
    assert.equal(decision(missing), "blocked");
    for (const state of [
      "failed",
      "cancelled",
      "skipped",
      "missing",
      "inconclusive",
      "unknown",
    ])
      assert.equal(decision({ ...ok, [name]: state }), "blocked");
  }
});
test("one version format works across artifacts and metadata", () => {
  for (const n of ["1.0.0", "0.1.0-dev.1", "1.0.0-rc.3"])
    assert.equal(version(n), n);
  for (const n of [
    "",
    "../build",
    "1.0",
    "01.2.3",
    "0.0.0-rc.01",
    "123456.0.0",
    "v1.2.3",
    "0.1.0+foo",
  ])
    assert.throws(() => version(n));
});

import { macExecutables } from "./release/macos.ts";
test("macOS package requires both matching executable slices", () => {
  const fat = Buffer.alloc(112);
  fat.writeUInt32BE(0xcafebabe);
  fat.writeUInt32BE(2, 4);
  for (const [index, cpu, offset] of [
    [8, 0x01000007, 48],
    [28, 0x0100000c, 80],
  ]) {
    fat.writeUInt32BE(cpu, index);
    fat.writeUInt32BE(offset, index + 8);
    fat.writeUInt32BE(32, index + 12);
    fat.writeUInt32LE(0xfeedfacf, offset);
    fat.writeUInt32LE(cpu, offset + 4);
    fat.writeUInt32LE(2, offset + 12);
  }
  assert.equal(macExecutables(fat).length, 2);
  assert.throws(() => macExecutables(fat.subarray(0, 111)));
  fat.writeUInt32BE(0x01000007, 28);
  assert.throws(() => macExecutables(fat));
  fat.writeUInt32BE(0x0100000c, 28);
  fat.writeUInt32LE(0x01000007, 84);
  assert.throws(() => macExecutables(fat));
});

test("only RC verification requires successful Windows guest evidence", () => {
  const ok = Object.fromEntries(required.map((name) => [name, "success"]));
  for (const v of ["2.0.0", "2.0.0-dev.1", "2.0.0-alpha.1", "2.0.0-beta.1"])
    assert.equal(decision(ok, requiredForVersion(v)), "manual-review");
  const rc = requiredForVersion("2.0.0-rc.1");
  assert.equal(decision(ok, rc), "blocked");
  assert.equal(decision({ ...ok, windows: "skipped" }, rc), "blocked");
  assert.equal(decision({ ...ok, windows: "success" }, rc), "manual-review");
});
