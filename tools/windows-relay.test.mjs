import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { relay } from "./release/windows-relay.ts";

async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server.address().port;
}

test("Windows RC relay keeps concurrent binary HTTP exchanges separate", async (t) => {
  // The real host and VM share a port number but have separate loopbacks.
  const dir = mkdtempSync(join(tmpdir(), "tgam-relay-"));
  const origin = createServer((request, response) => request.pipe(response));
  const probe = createServer();
  const errors = [];
  const fail = (error) => errors.push(error);
  let stopHost, stopGuest;
  t.after(() => {
    stopGuest?.();
    stopHost?.();
    origin.closeAllConnections();
    origin.close();
    probe.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const target = await listen(origin);
  const port = await listen(probe);
  probe.close();
  // A stale empty SMB probe must not consume the first response.
  writeFileSync(join(dir, "response-0"), "");
  stopHost = await relay(dir, target, false, fail);
  stopGuest = await relay(dir, port, true, fail);
  await Promise.all(
    [1, 64000, 150000].map(async (size) => {
      const body = Buffer.alloc(size, Buffer.from([0, 255, 127, size % 255]));
      const response = await fetch("http://127.0.0.1:" + port, {
        method: "POST",
        body,
        signal: AbortSignal.timeout(10000),
      });
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), body);
    }),
  );
  assert.deepEqual(errors, []);
});
