// Ephemeral self-signed loopback fixture. The key never leaves this process.
import { execFileSync } from "node:child_process";
import { createServer } from "node:https";
const pem = execFileSync(
  "openssl",
  [
    "req",
    "-newkey",
    "ec",
    "-pkeyopt",
    "ec_paramgen_curve:prime256v1",
    "-x509",
    "-nodes",
    "-days",
    "1",
    "-subj",
    "/CN=localhost",
    "-keyout",
    "-",
    "-out",
    "-",
  ],
  { stdio: ["ignore", "pipe", "ignore"] },
);
const requestCert = process.argv[2] === "mtls";
const server = createServer(
  { key: pem, cert: pem, requestCert, rejectUnauthorized: false },
  (request, response) => {
    if (requestCert && !request.socket.getPeerCertificate().subject)
      response.statusCode = 403;
    request.resume();
    request.on("end", () => response.end(request.method));
  },
);
server.listen(0, "127.0.0.1", () =>
  console.log("https://127.0.0.1:" + server.address().port),
);
process.stdin.resume();
process.stdin.on("end", () => server.close());
