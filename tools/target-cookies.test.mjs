import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { execute } from "../dist/api/apps/api/src/execute.js";
import { TargetJar } from "../dist/api/common/api/target-cookies.js";

test("Cookie domain permissions, HttpOnly, Secure, path priority and deletion", () => {
  const jar = new TargetJar();
  const url = "https://api.example.org/private/detail";
  const current = "api.example.org";
  const call = (payload) =>
    jar.call({ access: "current", domains: [] }, current, { url, ...payload });
  call({ op: "set", line: "a=first; Path=/; HttpOnly; SameSite=Lax" });
  call({ op: "set", line: "a=private; Secure; Path=/private" });
  assert.equal(call({ op: "get", name: "a" }).value, "private");
  assert.equal(call({ op: "get", name: "a", path: "/" }).httpOnly, true);
  assert.equal(call({ op: "list" }).length, 2);
  assert.equal(jar.header(url.replace("https", "http")), "a=first");
  assert.equal(
    new TargetJar(jar.serialize()).header(url),
    "a=private; a=first",
  );
  assert.throws(() => call({ op: "list", url: "https://other.example.org/" }));
  assert.throws(() =>
    call({ op: "set", line: "other=value; Domain=example.org" }),
  );
  assert.throws(() =>
    jar.call({ access: "selected", domains: ["web.example.org"] }, current, {
      op: "clear",
      url,
    }),
  );
  assert.equal(call({ op: "delete", name: "a", path: "/private" }), 1);
  call({ op: "set", line: "a=expired; Path=/; Max-Age=0" });
  assert.equal(call({ op: "list" }).length, 0);
  jar.call({ access: "all", domains: [] }, current, {
    op: "set",
    line: "b=okay; Domain=example.org; Path=/",
    url,
  });
  assert.equal(jar.header("https://other.example.org/"), "b=okay");
  assert.equal(
    jar.call({ access: "selected", domains: ["example.org"] }, current, {
      op: "clear",
      url: "https://example.org/",
    }),
    1,
  );
});
test("Cookie jar captures redirect and final response, respecting manual headers", async (t) => {
  const server = createServer((request, response) => {
    if (request.url === "/next") {
      response.setHeader("Set-Cookie", "session=; Path=/next; Max-Age=0");
      response.end(request.headers.cookie);
    } else {
      response.writeHead(307, {
        Location: "/next",
        "Set-Cookie": [
          "session=2; Path=/next",
          "id=1; Path=/first",
          "secure=only; Path=/; Secure",
        ],
      });
      response.end();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const host = "127.0.0.1:" + String(server.address().port);
  const jar = new TargetJar();
  const send = (headers) =>
    execute(
      {
        method: "GET",
        body: "",
        headers,
        address: "http://" + host + "/first",
      },
      5,
      new AbortController().signal,
      { public: false, privateTargets: [host] },
      true,
      true,
      undefined,
      undefined,
      jar,
    );
  const response = await send([]);
  assert.equal(response.body, "session=2");
  assert.equal(response.cookieUpdates.length, 3);
  assert.equal(jar.header("http://" + host + "/next"), "");
  assert.equal(jar.header("http://" + host + "/first"), "id=1");
  assert.equal((await send([["Cookie", "manual=3"]])).body, "manual=3");
});
