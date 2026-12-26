import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import { generateKeyPairSync, createHmac } from "node:crypto";
import {
  aws,
  digest,
  signPrepared,
  oauth1,
  oauthOverride,
  ntlmHeader,
} from "../dist/api/apps/api/src/signing.js";
import { cryptoOperation } from "../dist/api/apps/api/src/script-crypto.js";
import { execute } from "../dist/api/apps/api/src/execute.js";
import { prepare } from "../dist/api/common/api/prepare.js";
import { newItem, field } from "../dist/api/common/api/rest.js";

function get(address) {
  return { method: "GET", address, body: "", headers: [] };
}
const header = (req) => req.headers.find(([k]) => k === "Authorization")?.[1];
const b64 = (value) => Buffer.from(value).toString("base64");
test("AWS IAM SigV4 and S3 query signing", () => {
  const req = get(
    "https://iam.amazonaws.com/?Action=ListUsers&Version=2010-05-08",
  );
  req.headers.push([
    "Content-Type",
    "application/x-www-form-urlencoded; charset=utf-8",
  ]);
  const options = {
    accessKey: "AKIDEXAMPLE",
    secretKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
    service: "iam",
    region: "us-east-1",
    timestamp: "20150830T123600Z",
  };
  assert.equal(
    aws(req, options),
    "5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7",
  );
  const s3 = get("https://examplebucket.s3.amazonaws.com/test.txt");
  aws(s3, {
    ...options,
    accessKey: "AKIAIOSFODNN7EXAMPLE",
    secretKey: options.secretKey.replace("+", "/"),
    service: "s3",
    timestamp: "20130524T000000Z",
    expires: 86400,
    placement: "query",
  });
  assert.match(
    s3.address,
    /X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404/,
  );
});
test("Digest MD5 reference example and auth-int session variants", () => {
  const req = get("http://www.example.com/dir/index.html");
  const options = {
    username: "Mufasa",
    password: "Circle Of Life",
    realm: "testrealm@host.com",
    nonce: "dcd98b7102dd2f0e8b11d0f600bfb0c093",
    cnonce: "0a4f113b",
  };
  digest(req, options);
  assert.match(header(req), /response="6629fae49393a05397450978507c4ef1"/);
  for (const algorithm of ["MD5-sess", "SHA-256-sess", "SHA-512-256-sess"]) {
    digest(req, { ...options, algorithm, qop: "auth-int" });
    assert.match(header(req), /qop=auth-int/);
  }
});
test("Digest presents both exchanges and stops at one challenge retry", async (t) => {
  let count = 0;
  const server = createServer((request, response) => {
    count++;
    response.writeHead(401, {
      "WWW-Authenticate":
        'Digest realm="test", nonce="abc", algorithm=SHA-256, qop="auth,auth-int"',
    });
    response.end(request.headers.authorization ?? "missing");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const host = "127.0.0.1:" + String(server.address().port);
  const req = get("http://" + host + "/demo");
  req.signing = {
    mode: "Digest",
    options: { username: "test", password: "abc" },
  };
  signPrepared(req, false, new Set());
  const response = await execute(req, 5, new AbortController().signal, {
    public: false,
    privateTargets: [host],
  });
  assert.match(response.body, /^Digest /);
  assert.deepEqual(
    response.transfers.map((x) => x.status),
    [401, 401],
  );
  assert.equal(count, 2);
});
test("OAuth 1.0a canonicalizes repeated and encoded form and query parameters", () => {
  const req = get("http://example.com/request?b5=%3D%253D&a3=a&c%40=&a2=r%20b");
  req.method = "POST";
  req.body = "c2&a3=2+q";
  req.headers.push(["Content-Type", "application/x-www-form-urlencoded"]);
  const options = {
    consumerKey: "9djdj82h48djs9d2",
    consumerSecret: "j49sk3j29djd",
    token: "kkk9d7dh3k39sjv7",
    tokenSecret: "dh893hdasih9",
    timestamp: 137131201,
    nonce: "7d8f3e4a",
    version: false,
  };
  assert.equal(oauth1(req, options), "r6/TJjbCOr97/+UU0NsvSne7s5g=");
  oauth1(req, { ...options, callback: "oob", placement: "form" });
  assert.match(req.body, /oauth_callback=oob/);
  assert.deepEqual(oauthOverride('{"prefix":"","placement":"query"}'), {
    prefix: "",
    placement: "query",
  });
  assert.throws(() => oauthOverride('{"prefix":"a\\nb"}'));
});
test("JWT resolves a quoted secret and claim after request substitution", () => {
  const item = newItem("request");
  item.request.base = "https://api.example";
  item.settings.auth = {
    mode: "JWT",
    value: JSON.stringify({
      key: "{{secret}}",
      timestamps: false,
      claims: { sub: "{{user}}" },
    }),
    key: "",
    query: false,
  };
  const req = prepare(
    item,
    [],
    [field("user", "A")],
    [field("secret", 'secret"\n')],
  );
  signPrepared(req, false, new Set());
  assert.equal(req.signing, undefined);
  const [metadata, claims, mac] = header(req).slice(7).split(".");
  assert.equal(
    mac,
    createHmac("sha256", 'secret"\n')
      .update(metadata + "." + claims)
      .digest("base64url"),
  );
  assert.deepEqual(JSON.parse(Buffer.from(claims, "base64url")), { sub: "A" });
});
test("NTLM and integrated authentication separate explicit credentials from system identity", () => {
  for (const [mode, options] of [
    ["Negotiate", {}],
    ["NTLM", { current: true }],
  ]) {
    assert.throws(
      () =>
        signPrepared(
          { ...get("http://test"), signing: { mode, options } },
          false,
          new Set(),
        ),
      /Desktop/,
    );
  }
  assert.match(
    ntlmHeader({
      negotiate: {
        mode: "NTLM",
        options: { username: "user", domain: "DOMAIN" },
      },
    }),
    /^NTLM /,
  );
});
test("AES-GCM known answer and authenticated decrypt", () => {
  const p = {
    algorithm: "AES-GCM",
    action: "encrypt",
    key: b64(Buffer.alloc(16)),
    iv: b64(Buffer.alloc(12)),
    data: b64(Buffer.alloc(16)),
  };
  const encrypted = cryptoOperation(p);
  assert.equal(
    Buffer.from(encrypted.data, "base64").toString("hex"),
    "0388dace60b6a392f328c2b971b2fe78",
  );
  assert.equal(
    Buffer.from(encrypted.tag, "base64").toString("hex"),
    "ab6e47d42cec13bdf53a67b21257bddf",
  );
  assert.equal(
    cryptoOperation({ ...p, action: "decrypt", ...encrypted }).data,
    p.data,
  );
  assert.throws(() =>
    cryptoOperation({ ...p, action: "decrypt", ...encrypted, tag: p.data }),
  );
});
test("Script signing with RSA, PSS, ECDSA and EdDSA keys", () => {
  for (const [type, settings, algorithms] of [
    ["rsa", { modulusLength: 2048 }, ["RS256", "PS256"]],
    ["ec", { namedCurve: "prime256v1" }, ["ES256"]],
    ["ed25519", {}, ["EdDSA"]],
  ]) {
    const { privateKey, publicKey } = generateKeyPairSync(type, settings);
    const key = b64(privateKey.export({ format: "pem", type: "pkcs8" })),
      pub = b64(publicKey.export({ format: "pem", type: "spki" }));
    for (const algorithm of algorithms) {
      const options = {
        algorithm,
        data: b64("payload"),
        signatureFormat: "ieee-p1363",
      };
      const { data: signature } = cryptoOperation({
        ...options,
        key,
        action: "sign",
      });
      assert.equal(
        cryptoOperation({ ...options, action: "verify", signature, key: pub }),
        true,
      );
      assert.equal(
        cryptoOperation({
          ...options,
          action: "verify",
          signature,
          key: pub,
          data: b64("changed"),
        }),
        false,
      );
    }
  }
});

test("Dedicated NTLM connection completes a single challenge using either explicit version", async (t) => {
  const challenge = Buffer.alloc(52);
  challenge.write("NTLMSSP");
  challenge.writeUInt32LE(2, 8);
  challenge.writeUInt32LE(0x00880201, 20);
  challenge.writeUInt16LE(4, 40);
  challenge.writeUInt16LE(4, 42);
  challenge.writeUInt32LE(48, 44);
  const sockets = new Set();
  const server = createServer((request, response) => {
    sockets.add(request.socket);
    const msg = Buffer.from(request.headers.authorization.slice(5), "base64");
    if (msg.readUInt32LE(8) === 1) {
      response.writeHead(401, {
        "WWW-Authenticate": "NTLM " + challenge.toString("base64"),
      });
      response.end();
    } else response.end(String(msg.readUInt16LE(20)));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const host = "127.0.0.1:" + String(server.address().port);
  for (const version of [1, 2]) {
    const req = get("http://" + host + "/demo");
    req.signing = {
      mode: "NTLM",
      options: {
        username: "test",
        password: "fixture",
        workstation: "test",
        domain: "test",
        version,
      },
    };
    signPrepared(req, false, new Set());
    const response = await execute(req, 5, new AbortController().signal, {
      public: false,
      privateTargets: [host],
    });
    assert.equal(response.status, 200);
    assert.equal(Number(response.body) === 24, version === 1);
    assert.deepEqual(
      response.transfers.map((x) => x.status),
      [401, 200],
    );
  }
  assert.equal(sockets.size, 2);
});

test("File signing separates local bytes from the API and matches generated payloads", () => {
  const options = {
    accessKey: "demo",
    secretKey: "testing",
    service: "s3",
    region: "us-east-1",
    timestamp: "20150830T123600Z",
  };
  const file = {
    ...get("https://api.example/object"),
    method: "PUT",
    payload: { segments: [{ file: "binary" }] },
    signing: { mode: "AWS Signature v4", options },
  };
  const local = structuredClone(file);
  signPrepared(local, true, new Set());
  assert.equal(local.fileAuth.mode, "aws");
  assert.ok(header(local).includes(local.fileAuth.signature));
  assert.ok(!JSON.stringify(local.fileAuth).includes(options.secretKey));
  signPrepared(file, false, new Set(), {
    files: { binary: { name: "file", size: 3, generated: b64("abc") } },
  });
  const direct = {
    ...get("https://api.example/object"),
    method: "PUT",
    body: "abc",
    signing: { mode: "AWS Signature v4", options },
  };
  signPrepared(direct, false, new Set());
  assert.deepEqual(file.headers, direct.headers);
});

import { run } from "./lib/guest.mjs";
test("Guest digest streams preserve embedded zeroes and script auth stays per Send", () => {
  const [pre] = run(`
   const binary=new Uint8Array([65,0,66]);
   const stream=tgam.crypto.digest('SHA3-256');
   stream.update(binary.slice(0,2)).update(binary.slice(2));
   console.log(stream.finish()===tgam.crypto.hash('SHA3-256',binary));
   console.log(tgam.crypto.hash('SHA-256','abc'));
   tgam.request.auth.jwt({algorithm:'none',timestamps:false,claims:{sub:'42'}});
 `);
  assert.equal(pre.auth.mode, "JWT");
  assert.equal(JSON.parse(pre.auth.value).claims.sub, "42");
  assert.equal(pre.events[0].message, "true");
  assert.equal(
    pre.events[1].message,
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  );
});

import { scriptAuth } from "../dist/api/common/api/script-auth.js";
test("Patching JWT claims preserves the saved signing configuration", () => {
  const config = {
    mode: "JWT",
    value: JSON.stringify({
      key: "{{key}}",
      claims: { user: "a", role: "user" },
    }),
  };
  let chosen;
  const auth = scriptAuth(
    () => {},
    () => config,
    (_mode, value) => {
      chosen = JSON.parse(value);
    },
    [],
  );
  auth.jwt({ claims: { role: "support" } });
  assert.deepEqual(chosen, {
    key: "{{key}}",
    claims: { user: "a", role: "support" },
  });
  assert.equal(JSON.parse(config.value).claims.role, "user");
});

import { scriptUtilities } from "../dist/api/common/api/script-auth.js";
import * as hashes from "../dist/api/common/api/script-hash.js";
test("Crypto helpers round-trip binary data and keep opaque key references outside the guest", () => {
  const key = new Uint8Array(16);
  const bytes = new Uint8Array([0, 255, 7]);
  const { crypto, jwt } = scriptUtilities(
    (operation, payload) => {
      if (operation === "personalCrypto") {
        assert.equal(payload.personal, "private");
        assert.equal(Object.hasOwn(payload, "key"), false);
        return cryptoOperation({ ...payload, key: b64("test-secret") });
      }
      return cryptoOperation(payload);
    },
    () => hashes,
  );
  for (const algorithm of ["AES-GCM", "AES-CBC", "AES-CTR"]) {
    const opts = {
      algorithm,
      key,
      ...(algorithm === "AES-GCM" ? { aad: "metadata" } : {}),
    };
    const result = crypto.encrypt(opts, bytes);
    assert.deepEqual(
      crypto.decrypt({ ...opts, iv: result.iv, tag: result.tag }, result.data),
      bytes,
    );
    if (algorithm === "AES-GCM")
      assert.throws(() =>
        crypto.decrypt(
          { ...opts, aad: "different", iv: result.iv, tag: result.tag },
          result.data,
        ),
      );
  }
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const publicPem = publicKey.export({ format: "pem", type: "spki" });
  const privatePem = privateKey.export({ format: "pem", type: "pkcs8" });
  const data = crypto.encrypt(
    { key: publicPem, algorithm: "RSA-OAEP", aad: "label" },
    bytes,
  );
  assert.deepEqual(
    crypto.decrypt(
      { key: privatePem, algorithm: "RSA-OAEP", aad: "label" },
      data,
    ),
    bytes,
  );
  const token = jwt({
    key: { personal: "private" },
    timestamps: false,
    claims: { sub: "demo" },
  });
  const [header, claims, signature] = token.split(".");
  assert.equal(
    signature,
    createHmac("sha256", "test-secret")
      .update(header + "." + claims)
      .digest("base64url"),
  );
});
