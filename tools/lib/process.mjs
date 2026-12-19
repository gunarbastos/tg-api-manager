import { spawn } from "node:child_process";

export async function run(command, arguments_, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, arguments_, {
      stdio: "inherit",
      ...options,
    });

    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0) {
        resolve();
        return;
      }

      reject(
        new Error(
          signal === null
            ? `${command} exited with code ${String(code)}`
            : `${command} exited after signal ${signal}`,
        ),
      );
    });
  });
}

export async function capture(command, arguments_, options = {}) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const child = spawn(command, arguments_, {
      stdio: ["ignore", "pipe", "inherit"],
      ...options,
    });

    child.stdout.on("data", (chunk) => chunks.push(chunk));
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0) {
        resolve(Buffer.concat(chunks).toString("utf8").trim());
        return;
      }

      reject(
        new Error(
          signal === null
            ? `${command} exited with code ${String(code)}`
            : `${command} exited after signal ${signal}`,
        ),
      );
    });
  });
}
