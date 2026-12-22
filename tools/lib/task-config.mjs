import { randomBytes } from "node:crypto";
import { createServer } from "node:net";

export function normalizeTaskName(value) {
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  if (normalized.length === 0) {
    throw new Error("Task name must contain a letter or number");
  }

  return normalized;
}

export async function reserveAvailablePorts(count) {
  const ports = [];

  for (let index = 0; index < count; index += 1) {
    const port = await new Promise((resolve, reject) => {
      const server = createServer();
      server.unref();
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        if (address === null || typeof address === "string") {
          server.close();
          reject(new Error("Unable to allocate a local port"));
          return;
        }

        const allocatedPort = address.port;
        server.close((error) => {
          if (error === undefined) {
            resolve(allocatedPort);
          } else {
            reject(error);
          }
        });
      });
    });

    if (ports.includes(port)) {
      index--;
      continue;
    }
    ports.push(port);
  }

  return ports;
}

export function renderTaskEnvironment(
  taskName,
  ports,
  password = randomBytes(24).toString("hex"),
) {
  const [webPort, apiPort, postgresPort, desktopPort, echoPort, consentPort] =
    ports;
  if (
    webPort === undefined ||
    apiPort === undefined ||
    postgresPort === undefined
  ) {
    throw new Error("Three task ports are required");
  }

  return [
    "TGAM_ENV=development",
    `COMPOSE_PROJECT_NAME=tgam-${taskName}`,
    "BIND_ADDRESS=127.0.0.1",
    `WEB_PORT=${String(webPort)}`,
    `API_PORT=${String(apiPort)}`,
    `POSTGRES_PORT=${String(postgresPort)}`,
    ...(desktopPort && echoPort
      ? [`DESKTOP_PORT=${desktopPort}`, `TGAM_ECHO_PORT=${echoPort}`]
      : []),
    ...(consentPort
      ? [
          `TGAM_CONSENT_PORT=${String(consentPort)}`,
          `TGAM_OAUTH_PASSWORD=${randomBytes(9).toString("hex")}`,
        ]
      : []),
    "POSTGRES_DB=tgam",
    "POSTGRES_USER=tgam",
    `POSTGRES_PASSWORD=${password}`,
    "TGAM_FIXTURE=empty",
    "",
  ].join("\n");
}
