import "./rest.test.js";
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
