import assert from "node:assert/strict";
import test from "node:test";
import {
  defaults,
  geometry,
  handle,
  keyboardPosition,
  parseLayout,
} from "../apps/web/src/layout.ts";

test("layout settings recover from missing, malformed and partially invalid values", () => {
  for (const raw of [
    null,
    "bad",
    "null",
    '{"mode":"bad","side":2,"footer":"50","stack":0,"sidebar":-1}',
  ])
    assert.deepEqual(parseLayout(raw), defaults);
  const layout = {
    mode: "stack",
    sidebar: 290,
    footer: 84,
    side: 0.62,
    stack: 0.41,
  };
  assert.deepEqual(parseLayout(JSON.stringify(layout)), layout);
  assert.deepEqual(parseLayout('{"stack":0.62,"side":1}'), {
    ...defaults,
    stack: 0.62,
  });
});
test("width and footer height persist in pixels while both pane ratios scale independently", () => {
  const saved = {
    sidebar: geometry("sidebar", 1500, defaults.sidebar).stored(300),
    footer: geometry("footer", 600 + handle, defaults.footer).stored(525),
    side: geometry("side", 1000 + handle, defaults.side).stored(600),
    stack: geometry("stack", 500 + handle, defaults.stack).stored(225),
  };
  assert.equal(geometry("sidebar", 1300, saved.sidebar).position, 300);
  assert.equal(geometry("footer", 700 + handle, saved.footer).position, 625);
  assert.equal(geometry("side", 1200 + handle, saved.side).position, 720);
  assert.equal(geometry("stack", 600 + handle, saved.stack).position, 270);
});
test("temporary bounds keep the editor usable and restore the preferred size when space returns", () => {
  assert.equal(geometry("sidebar", 800 + handle, 500).position, 360);
  assert.equal(geometry("sidebar", 1400, 500).position, 500);
  const footer = geometry("footer", 500 + handle, 300, true);
  const height = footer.position;
  assert.equal(footer.limit(900), 460);
  const stacked = geometry("stack", height, 0.2);
  assert.ok(stacked.position >= 160);
  assert.ok(height - handle - stacked.position >= 160);
  assert.equal(geometry("footer", 500 + handle, 300, false).position, 200);
  assert.equal(geometry("side", 1000 + handle, 0.95).position, 720);
  assert.equal(geometry("side", 1000 + handle, 0.05).position, 330);
});
test("separator keys respect orientation and clamp to each edge", () => {
  const key = (value, vertical = true) =>
    keyboardPosition(value, vertical, 40, 35, 70);
  assert.equal(key("ArrowLeft"), 35);
  assert.equal(key("ArrowRight"), 50);
  assert.equal(key("ArrowUp"), null);
  assert.equal(key("ArrowDown", false), 50);
  assert.equal(key("ArrowLeft", false), null);
  assert.equal(key("Home"), 35);
  assert.equal(key("End", false), 70);
});
