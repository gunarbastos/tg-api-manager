// Stand in for the external browser in the disposable desktop WebView test.
// Accept only this fixture and its one-time loopback callback.
import { readFile, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
const { primary } = JSON.parse(process.env.TGAM_SMOKE);
const url = new URL(process.argv[2]);
if (
  url.origin !== "http://localhost:" + primary.port ||
  url.username ||
  url.password
)
  throw Error("Unexpected provider");
function consent(fields) {
  return fetch(url, {
    method: "POST",
    redirect: "manual",
    body: new URLSearchParams({
      ...fields,
      decision: "allow",
      username: "olivia",
      password: primary.oauth,
    }),
  });
}
if (url.pathname === "/activate") {
  let code;
  for (let i = 0; i < 50 && !code; i++) {
    await delay(150);
    code = (await readFile(process.env.HOME + "/output", "utf8")).match(
      /TGAM-device-([A-F0-9]{8})/,
    )?.[1];
  }
  if (!code || !(await consent({ code })).ok)
    throw Error("Device approval failed");
} else if (url.pathname === "/authorize") {
  const page = await (await fetch(url, { redirect: "error" })).text();
  const ticket = page.match(/name="ticket" value="([^"]+)"/)?.[1];
  if (!ticket) throw Error("Missing consent ticket");
  const answer = await consent({ ticket });
  const cb = new URL(answer.headers.get("location"));
  if (
    cb.protocol !== "http:" ||
    cb.hostname !== "127.0.0.1" ||
    !cb.port ||
    !/^\/oauth\/callback\/[a-f0-9]{32}$/.test(cb.pathname) ||
    cb.origin + cb.pathname !== url.searchParams.get("redirect_uri") ||
    (cb.hash ? new URLSearchParams(cb.hash.slice(1)) : cb.searchParams).get(
      "state",
    ) !== url.searchParams.get("state")
  )
    throw Error("Invalid callback");
  const body = cb.hash.slice(1);
  cb.hash = "";
  let result = await fetch(cb, { redirect: "error" });
  if (body) {
    if (!result.ok || !(await result.text()).includes("location.hash"))
      throw Error("Missing fragment callback");
    result = await fetch(cb, {
      method: "POST",
      body,
      headers: { Origin: cb.origin },
      redirect: "error",
    });
  }
  await writeFile(process.env.HOME + "/callback", String(result.status));
} else throw Error("Unexpected endpoint");
