import { createServer } from "node:http";

import { provider } from "./oauth-fixture.js";
export function echoService(
  executionHost = "server",
  oauth?: ReturnType<typeof provider>,
  publicOnly = false,
) {
  return createServer((req, res) => {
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
      if (
        oauth &&
        (publicOnly ||
          path?.startsWith("/protected/") ||
          ["/token", "/revoke", "/device", "/authorize", "/activate"].includes(
            path ?? "",
          ))
      ) {
        oauth(req, res, Buffer.concat(parts).toString("utf8"), publicOnly);
        return;
      }
      if (path === "/redirect" || path === "/blocked") {
        res.writeHead(307, {
          Location: path === "/redirect" ? "/echo" : "http://169.254.169.254/",
        });
        res.end();
        return;
      }
      const respond = () => {
        res.writeHead(path === "/error" ? 422 : 200, {
          "Content-Type": "application/json",
          "X-TGAM-Test": "echo",
        });
        res.end(
          JSON.stringify({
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
