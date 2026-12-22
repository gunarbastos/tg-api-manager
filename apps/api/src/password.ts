import { argon2, randomBytes, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const derive = promisify(argon2);
const parameters = { memory: 65536, passes: 3, parallelism: 1, tagLength: 32 };
const prefix =
  "$argon2id$v=19$m=" +
  String(parameters.memory) +
  ",t=" +
  String(parameters.passes) +
  ",p=" +
  String(parameters.parallelism);

function encode(value: Buffer) {
  return value.toString("base64").replace(/=+$/, "");
}

async function hash(password: string, salt: Buffer) {
  return derive("argon2id", { ...parameters, message: password, nonce: salt });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const result = await hash(password, salt);
  return [prefix, encode(salt), encode(result)].join("$");
}

export async function verifyPassword(
  password: string,
  stored: string | undefined,
): Promise<boolean> {
  const parts = stored?.split("$");
  // Perform the same work for an unknown username.
  const salt = Buffer.from(parts?.[4] ?? "", "base64");
  const expected = Buffer.from(parts?.[5] ?? "", "base64");
  const actual = await hash(
    password,
    salt.length === 16 ? salt : Buffer.alloc(16),
  );
  return (
    expected.length === actual.length &&
    timingSafeEqual(expected, actual) &&
    parts?.length === 6 &&
    parts.slice(0, 4).join("$") === prefix &&
    salt.length === 16
  );
}
