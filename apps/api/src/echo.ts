import { createServer } from "node:http";

export function echoService(executionHost = "server") {
  return createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on("data", (b: Buffer) => {
      parts.push(b);
    });
    req.on("end", () => {
      const path = req.url?.split("?")[0];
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
