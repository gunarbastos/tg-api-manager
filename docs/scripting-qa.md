# Milestone 3 · Scripting Lab

Use the local URL and disposable accounts from the handoff. Sign in as Alice
in a browser. In the standalone Linux application add a server profile using
the **same web URL** and sign in. Open **Shared Workspace** in each. The
services, examples and provider are already available. Start with **No
environment**. For collaboration use Bob in a separate browser profile.

[English reference](scripting-en-US.md) · [Referência em português](scripting-pt-BR.md) · [日本語](scripting-ja-JP.md)
· [Review decisions 51–70](scripting-decisions.md)

## First pass in each client

Open **Scripting Lab**. Inspect **Scripts → Pre-request** and
**Post-response** before sending. For HTTP responses use **Results** beside
Body, Raw and Headers. A failed transport shows the report on its own.

| Send                       | Expected result                                                                                                                                                                                                                                                      |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1 · Create a product**   | HTTP 200. JSON contains numeric ID 42. The echoed body and X-Trace use the same generated value. Results shows the inherited log, one passing test and durations. **Scripts → Session variables** contains `productId`.                                              |
| **2 · Find that product**  | QUERY to `/products/42` with body `{"id":42}` and explicit JSON Content-Type. The test passes. The original definition still uses a placeholder.                                                                                                                     |
| **3 · Expected rejection** | Deliberately incomplete JSON arrives unchanged. HTTP 422 remains inspectable. One test passes and the deliberate failure reports its expectation.                                                                                                                    |
| **4 · Timeout**            | After about one second the transport times out. The post-response test passes by checking `tgam.error.type`.                                                                                                                                                         |
| **5 · Shared variable**    | With no environment, pre-request stops before HTTP. Select **Development** and send again. Open the environment in either client. `lastTrace` equals the echoed X-Trace. Bob sees the same value.                                                                    |
| **6 · Cancel a loop**      | Use the single **Cancel** during pre-request. Expect cancellation and no HTTP result. Try again and wait for the personal script deadline. Then use the arrow beside Send → **Send without scripts** for an ordinary 200. The next standard Send runs scripts again. |

Compare `executionHost` in the echo with the collection log. Both should say
`server` on web and `desktop` in Tauri. The fixtures use the same loopback
address in separate network namespaces. Returning to **No environment**
restores the earlier ID in that tab. Another tab or the other client needs
its own first Send. Create always returns 42 for reproducibility. The
fixture echoes requests and does not maintain a product database.

## Two different 401 responses

In **3 · Expected rejection**, use the draft only. Change the URL to
`{{lab}}/auth-check` and choose **Development**. Replace **Pre-request** with

```js
tgam.local.set("loginToken", "expired");
tgam.request.auth.bearer("{{loginToken}}");
```

Replace **Post-response** with

```js
const data = tgam.response.json();
if (data.message === "token expired" && tgam.execution.attempt === 1) {
  tgam.assert(
    tgam.response.headers.get("Authorization") === "Bearer " + data.token,
  );
  tgam.assert(tgam.response.headers.getAll("Set-Cookie").length === 2);
  tgam.environment.set("labJwt", data.token);
  tgam.local.set("loginToken", data.token);
  return tgam.request.retry("Token expired");
}
if (data.message === "accepted") tgam.request.pass("Token accepted");
else tgam.request.fail(data.message);
```

1. Send once. Expect a first HTTP 401 in Results and a final HTTP 200 with
   Success. The local fixture deliberately supplies a disposable replacement
   token with the first 401. The environment now holds the complete value.
2. Change Pre-request to `tgam.request.auth.bearer("{{labJwt}}");` and send.
   Expect 200 on the first attempt, proving the shared token was reused.
3. Append `?denied` to the URL. Expect 401 and Failure with “access denied”.
   There should be no second attempt. Change the last line to
   `else tgam.request.pass("Expected denial");` and send again. Expect 401
   and Success. Named test counts are unchanged.
4. Discard the edits and remove the disposable labJwt variable from Development.

## Edit and debug without saving

Use **1 · Create a product**. Keep the original collection script enabled.
Make one change at a time and discard unsaved changes between checks.

1. Expand the inherited source. Disable it for pre-request. Its log vanishes
   and the dependent request can fail on the missing trace. Restore the
   checkbox. Disable the request's post-response script instead. HTTP still
   completes and the named test disappears.
2. Add `throw new Error("stop here")` on a new line at the end of pre-request.
   Verify the source and line and no transfer. Move it to the end of
   post-response. The response and completed test remain. Inspect the
   session after staging a different value just before the throw. The prior
   value should remain.
3. Add `tgam.test.pass("Expected 422")` and `tgam.test.fail("Schema", "Missing name")` to the post-response script of **3 · Expected rejection**. Check for two passes and two failures. The HTTP response remains visible.
4. Try the editable response clone from the reference. Change the copy and
   verify the original Body remains intact. Try assigning to
   `tgam.response.body` directly. Expect a read-only error.
5. Add `console.log(typeof fetch, typeof process, typeof window, typeof __TAURI_INTERNALS__)`.
   Expect undefined for all four. Try `return Promise.resolve(1)` and check
   the error. A fresh Send after removing the line should still work.
6. Try both layouts and resize the panes. Use Ctrl/Cmd+Enter to send.
   Save a disposable edit explicitly with Ctrl/Cmd+S and check Bob can
   inspect it. With unsaved edits in Bob's tab, save another change as
   Alice. Expect a conflict with Bob's draft intact. Restore the example.

## Authentication and lifecycle

- Follow the [OAuth Playground](oauth-qa.md) checks separately in both
  clients. **QUERY · User consent** should show a matching `x-script-host`,
  the original QUERY body, a masked bearer value and **One OAuth QUERY**
  passing. Review the Results list for a single pre-request completion
  after confirming the destination. Try the client credentials and device
  examples too.
- In Store API → Products → Find products create a disposable personal
  override for `token`. In Scripts add `console.log(tgam.variables.source("token"), tgam.variables.get("token"))`.
  Expect personal and undefined. The reflected bearer value should be
  masked on a scripted Send. Remove the override afterwards.
- For a conflict check, open **5 · Shared variable** in both clients with
  Development selected. In each draft change the URL to `{{lab}}/slow`.
  Send a second apart. Both HTTP requests should finish. Only one distinct
  value can win. The other client reports a conflict and keeps its response.
- Start another slow Send. Switch request tabs and return. It should continue.
  Change environments and check the original context receives the update.
  Try cancelling or closing the running request before completion. The
  staged change should disappear. Sign out and back in to check the session
  map has cleared.
- On desktop try [history and draft recovery](desktop-qa.md). Source should
  survive with the original definition. Opening history or restoring a draft
  must never replay code. Reports and runtime variables are transient.

## Try the #32 changes in a draft

The [decision guide](scripting-capabilities.md#implementation-progress-on-32) separates working calls from outstanding implementation. The [20 recommendations](scripting-review-32.md) have their own review list.

In **3 · Expected rejection**, replace only the draft post-response script. Send and open **Results**.

```js
const rows = [
  { id: "001", count: 10 },
  { id: "002", count: 2 },
];
tgam.result.text("Literal", "<b>422</b>");
tgam.result.table("Orders", rows);
tgam.result.json("Received", tgam.response.size());
tgam.result.chart("Time", {
  type: "line",
  labels: ["A", "B", "C"],
  unit: "ms",
  series: [{ name: "Search", values: [12, null, 0] }],
});
tgam.test("Original row order", async () => {
  await tgam.sleep(10);
  tgam.expect(rows[0].id).toBe("001");
});
```

- The markup appears literally. Sort **count** ascending and filter by **002**. **Source data** still begins with **001**. The test passes.
- Expand **Received**. The body count matches the received bytes. The server labels header sizes as estimates. The desktop client measures the response header block.
- The chart has two points separated by a gap. The final point is zero.
- In the draft pre-request script add `tgam.session.set("probe", "new"); tgam.request.skip("Local check", { rollback: true });`. Send again. The report shows **Skipped**. HTTP and the post-response script do not run. The session value stays unchanged. Discard the draft.

## Verify host boundaries and staged changes

1. On a request to a fixture that echoes JSON, add this pre-request script. A nested Send uses the same execution host and its own request ID. The original request should run once after the nested call.

   ```js
   const probe = await tgam.send({ url: tgam.request.url, method: "GET" });
   console.log(probe.status);
   let received = 0;
   tgam.onChunk("download", ({ bytes, done, error }) => {
     received += bytes.length;
     if (done) console.log({ received, error });
   });
   ```

2. Compare the final count with Received. With a large download, compare the final bytes from `tgam.response.range(-8, 8, "hex")` to the downloaded file. Try a small script memory limit and a full read. A failed full read should identify the limit. A range should still work.
3. Set a personal test key with `tgam.personal.set("probe", "fallback", "all")` and another value for the selected environment. Delete the selected override only. Check the fallback on the next Send, then remove the test key. A second account should see neither value.
4. In Server mode a database command must fail without connecting. In Desktop and Local Connector modes, test a SQLite profile using a disposable database. Verify a second user can override the path independently and cannot change a shared read-only profile to read/write through a personal override.
5. Try a generated multipart file on Server and a user-selected attachment locally. With read permission off, the attachment can be sent but script reads and upload listeners cannot inspect its contents.
6. In Account settings, prepare a package revision and lock a specific version. Verify that an unavailable version leaves the old revision active. Test a cached package again after restarting Desktop.
7. Inspect script output across two tabs in Console. Clear it and check the request report remains. Open an HTML result and verify that it can see the supplied data but cannot access the parent application or load unapproved external resources.

## Limits for this review

Use disposable data and destinations. Scripts run on Send, including edits saved by teammates. Cancelling stops pending operations. It cannot reverse a completed HTTP operation or database commit. Preparing a Send and committing shared changes require server connectivity. Use a real Windows session for SSPI checks and an appropriate service account for Kerberos. The [reference](scripting-en-US.md) lists driver requirements and local execution settings.
