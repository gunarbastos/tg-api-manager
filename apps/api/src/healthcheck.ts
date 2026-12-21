import * as http from "node:http";
import * as https from "node:https";
const url = new URL(process.env.TGAM_PUBLIC_URL ?? "");
const direct = process.env.TGAM_MODE === "direct";
// Only the local readiness probe uses loopback with no public hostname verification.
(direct ? https : http)
  .get(
    {
      hostname: "127.0.0.1",
      port: 3000,
      path: url.pathname.replace(/\/$/, "") + "/api/health",
      rejectUnauthorized: false,
    },
    (r) => {
      r.resume();
      process.exitCode = r.statusCode === 200 ? 0 : 1;
    },
  )
  .on("error", () => {
    process.exitCode = 1;
  });
