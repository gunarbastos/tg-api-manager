import { challenge, mask, tokenAddress } from "../oauth.js";
import "./rest.test.js";
import "./mcp.test.js";
import assert from "node:assert/strict";
import test from "node:test";
import { hashPassword, verifyPassword } from "../password.js";
import { loginLimiter } from "../session.js";

void test("Argon2id uses independent salts and verifies the entire password", async () => {
  const password = "a lengthy passphrase 🔐";
  const hash = await hashPassword(password);
  assert.match(hash, /^\$argon2id\$v=19\$m=65536,t=3,p=1\$/);
  assert.notEqual(hash, await hashPassword(password));
  assert.equal(await verifyPassword(password, hash), true);
  assert.equal(await verifyPassword(password + " ", hash), false);
  assert.equal(await verifyPassword(password, undefined), false);
  assert.equal(await verifyPassword(password, hash + "$invalid"), false);
});

void test("throttles repeated failures without blocking a second account", () => {
  const limiter = loginLimiter();
  for (let i = 0; i < 8; i++) {
    assert.ok(limiter.enter("alice"));
    limiter.leave("alice", false);
  }
  assert.equal(limiter.enter("alice"), false);
  assert.ok(limiter.enter("bob"));
});

void test("query placement preserves bare keys and repeats, replacing encoded token keys", () => {
  assert.equal(
    tokenAddress(
      "https://example.org/p?a=%20&bare&%61ccess_token=old&a=1&access_token=x",
      "new+=",
    ),
    "https://example.org/p?a=%20&bare&a=1&access_token=new%2B%3D",
  );
});
void test("PKCE RFC 7636 appendix B and reflected OAuth secrets", () => {
  assert.equal(
    challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
    "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
  );
  const response = mask(
    {
      status: 200,
      body: "Bearer fixture-token",
      headers: [["X-Echo", "fixture-token"]],
      elapsed: 0,
      bytes: 20,
    },
    ["fixture-token"],
  );
  assert.ok(!JSON.stringify(response).includes("fixture-token"));
});

import { validate } from "../production.js";
import { allowed } from "../execute.js";
void test("production rejects insecure exposure, invalid secrets, fixtures and unsafe limits", () => {
  const env = {
    TGAM_ENV: "production",
    TGAM_MODE: "local",
    TGAM_PUBLIC_URL: "http://127.0.0.1:9000/dev",
    TGAM_BIND_ADDRESS: "127.0.0.1",
    TGAM_DB_PASSWORD: "a".repeat(64),
    TGAM_ALLOW_PUBLIC: "true",
    TGAM_TEMP_MIB: "30",
    TGAM_REQUEST_MIB: "10",
    TGAM_RESPONSE_MIB: "20",
  };
  assert.equal(validate(env).pathname, "/dev");
  assert.equal(
    validate({
      ...env,
      TGAM_MODE: "proxy",
      TGAM_PUBLIC_URL: "http://internal.example.org",
    }).protocol,
    "http:",
  );
  for (const value of [
    { TGAM_MODE: "proxy", TGAM_PUBLIC_URL: "ftp://example.org" },
    { TGAM_BIND_ADDRESS: "0.0.0.0" },
    { TGAM_DB_PASSWORD: "" },
    { TGAM_DB_PASSWORD: "wrong" },
    { TGAM_TEMP_MIB: "0" },
    { TGAM_FIXTURE: "multi-user" },
    { TGAM_SMOKE: "1" },
    { TGAM_PRIVATE_TARGETS: "*" },
  ])
    assert.throws(() => validate({ ...env, ...value }));
  for (const ip of [
    "169.254.169.254",
    "fd20:ce::254",
    "fd00:ec2::254",
    "100.100.100.200",
  ])
    assert.equal(
      allowed(ip, "test:80", { public: true, privateTargets: ["test:80"] }),
      false,
    );
});
