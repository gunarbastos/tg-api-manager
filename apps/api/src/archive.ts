import {
  argon2,
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from "node:crypto";
import { promisify } from "node:util";
import { once } from "node:events";
const magic = Buffer.from("TGAMBA01");
async function emit(data: Buffer) {
  if (data.length && !process.stdout.write(data))
    await once(process.stdout, "drain");
}
// The caller holds decrypted output in a private scratch directory until final authentication.
async function archive() {
  const encrypt = process.argv[2] === "encrypt";
  const input = process.stdin.iterator({ destroyOnReturn: false });
  let buf = Buffer.alloc(0);
  async function more() {
    const chunk = await input.next();
    if (chunk.done) throw Error("Truncated backup");
    buf = Buffer.concat([buf, chunk.value as Buffer]);
  }
  while (!buf.includes(10)) {
    if (buf.length > 4096) throw Error("Invalid password");
    await more();
  }
  const i = buf.indexOf(10),
    password = buf.subarray(0, i);
  buf = buf.subarray(i + 1);
  if (password.length < 15 || password.length > 4096)
    throw Error("Backup passwords must be 15–4096 bytes.");
  if (!encrypt) while (buf.length < 52) await more();
  const header = encrypt
    ? Buffer.concat([magic, randomBytes(44)])
    : buf.subarray(0, 52);
  if (!header.subarray(0, 8).equals(magic)) throw Error("Unsupported archive");
  const key = await promisify(argon2)("argon2id", {
    message: password,
    nonce: header.subarray(8, 40),
    memory: 65536,
    passes: 3,
    parallelism: 1,
    tagLength: 32,
  });
  const iv = header.subarray(40);
  const cipher = encrypt
    ? createCipheriv("aes-256-gcm", key, iv)
    : createDecipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(header);
  if (encrypt) await emit(header);
  else buf = buf.subarray(52);
  for (;;) {
    const size = Math.max(0, buf.length - (encrypt ? 0 : 16));
    if (size) await emit(cipher.update(buf.subarray(0, size)));
    buf = buf.subarray(size);
    const chunk = await input.next();
    if (chunk.done) break;
    buf = Buffer.concat([buf, chunk.value as Buffer]);
  }
  if ("setAuthTag" in cipher) cipher.setAuthTag(buf);
  await emit(cipher.final());
  if ("getAuthTag" in cipher) await emit(cipher.getAuthTag());
}
archive().catch(() => {
  console.error(
    "Backup failed. Check password, file integrity and free space.",
  );
  process.exitCode = 1;
});
