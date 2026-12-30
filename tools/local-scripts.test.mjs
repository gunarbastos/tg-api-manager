import { test } from "node:test";
import assert from "node:assert/strict";
import { run } from "./lib/guest.mjs";
test("server rejects local-only commands at the point of use", () => {
  for (const code of [
    'tgam.database.query("Orders","SELECT 1")',
    'tgam.request.proxy("Office")',
    'tgam.request.certificate("Billing")',
  ]) {
    assert.match(run(code)[0].failure, /Local Connector/);
    assert.equal(run("if(false){" + code + "}")[0].failure, undefined);
  }
  const [, after] = run(
    "",
    'try {tgam.database.query("Orders","SELECT 1")}catch(e){tgam.assert(e.message.includes("Local Connector"));tgam.assert(tgam.response.status===422)}',
  );
  assert.equal(after.failure, undefined);
});
test("multipart in-memory generation, duplicate and replacement preserve independent bytes", () => {
  const [pre] = run(`
 const m=tgam.request.body.multipart;
 m.addFile("item","bytes.bin",new Uint8Array([0,255,1]));
 m.duplicate(0);
 m.replace(0,"hello","text.txt");
 tgam.assert(m.rows()[0].file.text(1,2)==="el");
 tgam.assert(m.rows()[1].file.bytes(1,1)[0]===255);
 m.remove(0);
 `);
  assert.equal(pre.failure, undefined);
  const parts = pre.request.payload.parts;
  assert.equal(parts.length, 1);
  assert.deepEqual(pre.attachments[parts[0].id], {
    name: "bytes.bin",
    hex: "00ff01",
  });
});
