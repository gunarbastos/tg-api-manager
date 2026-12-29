import { provider } from "./oauth-fixture.js";
import { echoService } from "./echo.js";
if (
  process.env.TGAM_ENV !== "development" ||
  process.env.TGAM_FIXTURE !== "multi-user"
)
  throw new Error("Requires a development multi-user fixture.");
const port = Number(process.env.TGAM_ECHO_PORT ?? 9081);
const host = process.platform === "win32" ? "windows" : "desktop";
export const server = echoService(host, provider("desktop", "", port)).listen(
  port,
  "127.0.0.1",
  () => {
    console.log("Desktop fixture on http://127.0.0.1:" + String(port));
  },
);
