// Local RC host only. The dedicated VM must auto-sign-in and already have
// authenticated access to this user's transfer share. No guest installation.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { relay } from "./windows-relay.ts";

function setting(name: string) {
  const value = process.env["TGAM_RC_" + name];
  if (!value) throw Error("Missing TGAM_RC_" + name);
  return value;
}
function virsh(...args: string[]) {
  return execFileSync("virsh", ["-c", "qemu:///system", ...args], {
    encoding: "utf8",
    env: { ...process.env, LC_ALL: "C" },
    timeout: 30000,
  }).trim();
}

// The guest has no management agent. Wait for its Run dialog to appear on
// the dark desktop before typing. Inspect only a disposable, private capture.
async function launch(id: string, command: string) {
  const scratch = mkdtempSync(join(tmpdir(), "tgam-rc-"));
  const shot = join(scratch, "screen.png");
  const light = () => {
    virsh("screenshot", id, shot);
    const pixels = execFileSync("magick", [
      shot,
      "-gravity",
      "SouthWest",
      "-crop",
      "560x350+0+0",
      "+repage",
      "-resize",
      "140x88!",
      "-depth",
      "8",
      "gray:-",
    ]);
    return pixels.filter((pixel) => pixel > 185).length;
  };
  const deadline = Date.now() + 240000;
  let baseline = Infinity;
  try {
    while (Date.now() < deadline) {
      baseline = Math.min(baseline, light());
      virsh("send-key", id, "--holdtime", "180", "KEY_LEFTMETA", "KEY_R");
      for (let retry = 0; retry < 4; retry++) {
        await sleep(1000);
        const difference = light() - baseline;
        if (difference < 1300 || difference > 6000) continue;
        const keys: Record<string, string> = {
          " ": "SPACE",
          "-": "MINUS",
          ".": "DOT",
          "\\": "BACKSLASH",
        };
        for (const ch of command) {
          virsh(
            "send-key",
            id,
            "--holdtime",
            "25",
            "KEY_" + (keys[ch] ?? ch.toUpperCase()),
          );
          await sleep(20);
        }
        await sleep(450);
        virsh("send-key", id, "KEY_ENTER");
        return;
      }
      await sleep(4000);
    }
    throw Error("Windows did not open its Run dialog.");
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

async function stop(id: string) {
  const stopped = () => !virsh("list", "--id").split(/\s+/).includes(id);
  // The guest requests a normal shutdown once its cleanup is complete.
  for (let i = 0; i < 45 && !stopped(); i++) await sleep(1000);
  if (stopped()) return;
  virsh("shutdown", id);
  for (let i = 0; i < 15 && !stopped(); i++) await sleep(1000);
  if (stopped()) return;
  // Some Windows installations ignore the emulated ACPI power button.
  await launch(id, "shutdown -s -t 0");
  for (let i = 0; i < 60 && !stopped(); i++) await sleep(1000);
  if (!stopped()) throw Error("Windows did not shut down. Check its console.");
}

export async function runVm(
  folder: string,
  port: number,
  signal: AbortSignal,
): Promise<void> {
  const vm = setting("VM"),
    root = setting("SHARE"),
    unc = setting("UNC"),
    node = setting("NODE");
  if (
    !isAbsolute(root) ||
    !isAbsolute(node) ||
    !isAbsolute(folder) ||
    !/^\\\\[a-z0-9.-]+\\[a-z0-9.-]+$/.test(unc) ||
    !/^[a-zA-Z0-9][a-zA-Z0-9.-]*$/.test(vm)
  )
    throw Error("Check the Windows RC VM and transfer paths.");
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw Error("Invalid web port");
  const tag = "tgamrc" + randomBytes(12).toString("hex");
  const share = join(root, tag),
    remote = unc + "\\" + tag;
  const command =
    "powershell -nop -w hidden -c " +
    remote +
    "\\node.exe " +
    remote +
    "\\windows-bootstrap.ts " +
    String(port);
  if (command.length >= 255) throw Error("Use a shorter transfer share name.");
  signal.throwIfAborted();
  if (virsh("domstate", vm) !== "shut off")
    throw Error("Windows RC requires a shut-off VM.");
  const mac = virsh("domiflist", vm).match(
    /(?:[0-9a-f]{2}:){5}[0-9a-f]{2}/i,
  )?.[0];
  if (!mac) throw Error("Missing Windows VM network adapter.");
  execFileSync("magick", ["-version"]);
  mkdirSync(share, { mode: 0o700 });
  try {
    const file = (name: string) => join(share, name);
    mkdirSync(file("payload"));
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (
        !entry.isFile() ||
        /[\\:]/.test(entry.name) ||
        entry.name.toLowerCase() === "node.exe"
      )
        throw Error("Supply flat Windows RC inputs without node.exe.");
      copyFileSync(
        join(folder, entry.name),
        join(share, "payload", entry.name),
      );
    }
    if (!existsSync(file("payload/run.ts")))
      throw Error("Missing guest run.ts");
    for (const name of ["windows-bootstrap.ts", "windows-relay.ts"])
      copyFileSync(join(import.meta.dirname, name), file(name));
    copyFileSync(node, file("node.exe"));
    writeFileSync(file("mac"), mac.toLowerCase());
    signal.throwIfAborted();
    console.log("Starting the Windows RC VM.");
    virsh("start", vm);
    const id = virsh("domid", vm);
    if (!/^\d+$/.test(id)) throw Error("Windows VM stopped during startup");
    let close: (() => void) | undefined;
    try {
      let failure: Error | undefined;
      close = await relay(share, port, false, (error) => {
        failure = error;
      });
      const boot = Date.now();
      while (!virsh("domifaddr", id).includes(mac)) {
        if (Date.now() - boot > 200000)
          throw Error("Windows did not obtain a DHCP lease.");
        await sleep(2000);
      }
      await sleep(12000);
      console.log("Waiting for the Windows desktop.");
      await launch(id, command);
      const start = Date.now();
      let cancel = 0,
        offset = 0;
      for (;;) {
        if (existsSync(file("output"))) {
          const data = readFileSync(file("output"));
          if (data.length > offset) process.stdout.write(data.subarray(offset));
          offset = data.length;
        }
        if (existsSync(file("status"))) {
          signal.throwIfAborted();
          if (failure) throw failure;
          if (readFileSync(file("status"), "utf8") !== "pass")
            throw Error("Windows RC tests failed.");
          return;
        }
        if (Date.now() - start > 120000 && !existsSync(file("started")))
          throw Error(
            "Windows guest launcher did not start. Check the transfer share and guest Node executable.",
          );
        if (Date.now() - start > 30 * 60 * 1000)
          failure ??= Error("Windows checks timed out.");
        if ((signal.aborted || failure) && !cancel) {
          writeFileSync(file("abort"), "");
          cancel = Date.now();
        }
        if (cancel && Date.now() - cancel > 120000)
          throw Error("Windows guest did not finish cancellation.");
        if (virsh("domid", vm) !== id)
          throw Error("Windows stopped without reporting results.");
        await sleep(500);
      }
    } finally {
      close?.();
      console.log("Waiting for Windows to shut down.");
      await stop(id);
    }
  } finally {
    rmSync(share, { recursive: true, force: true });
  }
}
