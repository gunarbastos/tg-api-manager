import { soapLab } from "./soap-lab.js";
import { inventory } from "./inventory-lab.js";
import { payloadLab } from "./payload-lab.js";
import { createServer } from "node:http";

import { provider } from "./oauth-fixture.js";
export function echoService(
  executionHost = "server",
  oauth?: ReturnType<typeof provider>,
  publicOnly = false,
) {
  return createServer((req, res) => {
    if (!publicOnly && req.url?.startsWith("/payload/")) {
      payloadLab(req, res, executionHost);
      return;
    }
    const parts: Buffer[] = [];
    let size = 0;
    req.on("data", (b: Buffer) => {
      size += b.length;
      if (size > 2097152) {
        req.destroy();
        return;
      }
      parts.push(b);
    });
    req.on("end", () => {
      const path = req.url?.split("?")[0];
      if (!publicOnly && (path === "/soap" || path === "/soap/auth")) {
        soapLab(req, res, Buffer.concat(parts).toString("utf8"), executionHost);
        return;
      }
      if (
        !publicOnly &&
        path?.startsWith("/inventory/") &&
        process.env.TGAM_ENV === "development" &&
        process.env.TGAM_FIXTURE === "multi-user"
      ) {
        inventory(req, res, path, Buffer.concat(parts));
        return;
      }
      if (
        oauth &&
        (publicOnly ||
          path?.startsWith("/protected/") ||
          [
            "/token",
            "/refresh",
            "/revoke",
            "/device",
            "/authorize",
            "/activate",
          ].includes(path ?? ""))
      ) {
        oauth(req, res, Buffer.concat(parts).toString("utf8"), publicOnly);
        return;
      }
      // Public, stateless echo only. Never expose the OAuth fixture to file origins.
      if (path === "/echo" && req.headers.origin === "null") {
        res.setHeader("Access-Control-Allow-Origin", "null");
        res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
        if (req.method === "OPTIONS") {
          res.writeHead(204);
          res.end();
          return;
        }
      }
      if (path === "/redirect" || path === "/blocked") {
        res.writeHead(307, {
          Location: path === "/redirect" ? "/echo" : "http://169.254.169.254/",
        });
        res.end();
        return;
      }
      if (path === "/auth-check") {
        const denied = req.url?.endsWith("?denied") === true;
        const token = "eyJhbGciOiJub25lIn0.eyJzdWIiOiIxMjMifQ.";
        const ok = !denied && req.headers.authorization === "Bearer " + token;
        res.writeHead(ok ? 200 : 401, {
          "Content-Type": "application/json",
          "Set-Cookie": ["lab=alpha", "lab=beta"],
          Authorization: "Bearer " + token,
        });
        res.end(
          JSON.stringify({
            executionHost,
            method: req.method,
            id: 123,
            message: denied
              ? "access denied"
              : ok
                ? "accepted"
                : "token expired",
            ...(denied ? {} : { token }),
          }),
        );
        return;
      }
      const respond = () => {
        res.writeHead(path === "/error" ? 422 : 200, {
          "Content-Type": "application/json",
          "X-TGAM-Test": "echo",
        });
        res.end(
          JSON.stringify({
            ...(path === "/products" && req.method === "POST"
              ? { id: 42 }
              : {}),
            executionHost,
            method: req.method,
            url: req.url,
            headers: req.headers,
            rawHeaders: req.rawHeaders,
            body: Buffer.concat(parts).toString("utf8"),
          }),
        );
      };
      if (path === "/slow") {
        const timer = setTimeout(respond, 5000);
        res.on("close", () => {
          clearTimeout(timer);
        });
      } else respond();
    });
  });
}
