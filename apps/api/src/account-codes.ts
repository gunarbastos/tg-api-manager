import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { PoolClient } from "pg";
import { digest } from "./session.js";
import { Problem } from "./library.js";
export const token = () => randomBytes(32).toString("base64url");
export function seal(key: Buffer, label: string, value: string) {
  const nonce = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from(label));
  return Buffer.concat([
    nonce,
    cipher.update(value),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
}
export function unseal(key: Buffer, label: string, bytes: Buffer) {
  const d = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
  d.setAAD(Buffer.from(label));
  d.setAuthTag(bytes.subarray(-16));
  return Buffer.concat([
    d.update(bytes.subarray(12, -16)),
    d.final(),
  ]).toString();
}
export async function issueCode(
  db: PoolClient,
  id: string,
  purpose: "activate" | "reset" | "recover",
  base: string,
) {
  const code = token();
  await db.query("DELETE FROM account_codes WHERE user_id=$1 AND purpose=$2", [
    id,
    purpose,
  ]);
  await db.query(
    "INSERT INTO account_codes VALUES ($1,$2,$3,CASE WHEN $3='recover' THEN NULL ELSE now()+ interval '30 minutes' END)",
    [digest(code), id, purpose],
  );
  return { code, url: base + "/#reset=" + code };
}
export async function revoke(db: PoolClient, id: string) {
  await db.query("UPDATE users SET generation=generation+1 WHERE id=$1", [id]);
  await db.query("DELETE FROM sessions WHERE user_id=$1", [id]);
}
export function required(value: unknown, max = 256) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.includes("\0") ||
    value.length > max
  )
    throw new Problem("Missing or invalid field.");
  return value;
}
export function deny(): never {
  throw new Problem("Access denied or expired.", 403);
}
