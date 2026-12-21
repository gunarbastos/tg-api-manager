import test from "node:test";
import assert from "node:assert/strict";
import { version, decision, required } from "./release/policy.ts";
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
