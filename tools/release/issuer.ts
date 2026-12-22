// Disposable test network only. Never copied into a distribution.
import { readFileSync } from "node:fs";
import { createServer } from "node:https";
import { createServer as http } from "node:http";
import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  sign,
} from "node:crypto";
const issuer = "https://issuer:8443";
const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const encode = (data: object) =>
  Buffer.from(JSON.stringify(data)).toString("base64url");
const codes = new Map<string, URLSearchParams>();
const options = {
  key: readFileSync("/qa/key.pem"),
  cert: readFileSync("/qa/ca.pem"),
};
createServer(options, (req, res) => {
  void (async () => {
    const url = new URL(req.url ?? "/", issuer);
    const p = url.searchParams;
    const json = (data: object) =>
      res
        .writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify(data));
    switch (url.pathname) {
      case "/.well-known/openid-configuration":
        json({
          issuer,
          authorization_endpoint:
            "https://127.0.0.1:" + String(process.env.QA_PORT) + "/authorize",
          token_endpoint: issuer + "/token",
          jwks_uri: issuer + "/keys",
          response_types_supported: ["code"],
          subject_types_supported: ["public"],
          id_token_signing_alg_values_supported: ["RS256"],
          code_challenge_methods_supported: ["S256"],
        });
        return;
      case "/keys":
        json({
          keys: [
            {
              ...publicKey.export({ format: "jwk" }),
              use: "sig",
              kid: "qa",
              alg: "RS256",
            },
          ],
        });
        return;
      case "/authorize": {
        if (
          p.get("redirect_uri") !== process.env.QA_CALLBACK ||
          p.get("client_id") !== "local-qa" ||
          !p.get("code_challenge") ||
          !p.get("nonce")
        )
          break;
        const code = randomBytes(24).toString("hex");
        const callback = new URL(process.env.QA_CALLBACK);
        codes.set(code, p);
        callback.searchParams.set("code", code);
        callback.searchParams.set("state", p.get("state") ?? "");
        res.writeHead(302, { location: callback.href }).end();
        return;
      }
      case "/token": {
        let body = "";
        for await (const chunk of req) body += String(chunk);
        const data = new URLSearchParams(body),
          code = data.get("code") ?? "",
          original = codes.get(code);
        codes.delete(code);
        if (
          !original ||
          data.get("client_secret") !== process.env.QA_SECRET ||
          original.get("code_challenge") !==
            createHash("sha256")
              .update(data.get("code_verifier") ?? "")
              .digest("base64url")
        )
          break;
        const iat = Math.floor(Date.now() / 1000);
        const payload =
          encode({ alg: "RS256", kid: "qa" }) +
          "." +
          encode({
            iss: issuer,
            aud: "local-qa",
            sub: "qa-user",
            iat,
            exp: iat + 60,
            nonce: original.get("nonce"),
          });
        json({
          token_type: "Bearer",
          access_token: randomBytes(32).toString("hex"),
          id_token:
            payload +
            "." +
            sign("sha256", Buffer.from(payload), privateKey).toString(
              "base64url",
            ),
        });
        return;
      }
    }
    res.writeHead(400).end();
  })().catch(() => res.destroy());
}).listen(8443);
http((req, res) => {
  void (async () => {
    let body = "";
    for await (const chunk of req) body += String(chunk);
    res
      .writeHead(200, { "content-type": "application/json" })
      .end(JSON.stringify({ method: req.method, body }));
  })().catch(() => res.destroy());
}).listen(8888);
