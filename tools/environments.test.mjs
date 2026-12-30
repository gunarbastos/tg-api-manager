import test from "node:test";
import assert from "node:assert/strict";
import { environmentContext } from "../dist/api/common/api/environments.js";

test("nested requests inherit one selection without leaking sibling or parent values", () => {
  const tree = [
    ["collection", "apis", null],
    ["folder", "a", "apis"],
    ["folder", "auth", "a"],
    ["folder", "b", "apis"],
    ["environment", "global", null],
    ["environment", "shared", "apis"],
    ["environment", "first", "a"],
    ["environment", "second", "b"],
  ].map(([kind, id, parent]) => ({ id, parent, kind }));
  const choices = { ws: "global", apis: "shared", a: "first", b: "second" };
  const pick = (parent, settings = choices) =>
    environmentContext(tree, "ws", settings, parent);
  assert.equal(pick("auth").scope, "a");
  assert.equal(pick("auth").environment, "first");
  assert.equal(pick("b").environment, "second");
  assert.equal(pick("auth", { ...choices, a: "shared" }).environment, "shared");
  assert.equal(pick("auth", { ...choices, a: "global" }).environment, "global");
  assert.equal(pick("auth", { ...choices, a: "second" }).environment, null);
  assert.equal(pick("auth", { ...choices, auth: null }).environment, null);
  assert.equal(pick("auth", { ws: "global" }).environment, null);
  assert.equal(pick("auth", { ...choices, a: "deleted" }).environment, null);
  assert.equal(pick(null).environment, "global");
});
