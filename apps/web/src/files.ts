import { locale, labelText, formatNumber } from "./i18n";
import { account } from "./account-preferences";
import { invoke } from "@tauri-apps/api/core";
import type { Client, Tab } from "./client";
import { desktop, platform } from "./platform";
import { slots } from "../../../common/api/payload";
import type { Definition, Execution, Result } from "../../../common/api/rest";
export class Cancelled extends Error {}
export class InputFailure extends Error {
  constructor(
    message: string,
    readonly pane: string,
    readonly target = "",
  ) {
    super(message);
  }
}
export interface Binding {
  generated?: string;
  name: string;
  size: number;
  modified: string;
  token?: string;
  file?: File;
  origin?: string;
}
export interface Progress {
  phase: string;
  bytes: number;
  total: number;
}
export function native<T = void>(
  c: Client,
  op: string,
  token = "",
  value: object = {},
  record = "",
) {
  return invoke<T>("local", {
    data: {
      action: "payload",
      server: platform.server,
      user: c.user,
      workspace: c.workspace,
      record,
      value: { op, token, ...value },
    },
  });
}
const record = (t: Tab, id: string) => (t.item.id || t.key) + ":" + id;
export async function remember(c: Client, t: Tab, id: string, b?: Binding) {
  if (desktop && platform.access && !t.alternative)
    await native(
      c,
      "remember",
      b?.token,
      { revision: t.item.revision, origin: b?.origin },
      record(t, id),
    );
}
export async function restoreBindings(c: Client, t: Tab) {
  if (!desktop || t.example || t.historical || t.conflict || !platform.access)
    return;
  for (const slot of slots(t.item.request, true)) {
    const b = await native<Binding | null>(
      c,
      "restore",
      "",
      { revision: t.item.revision },
      record(t, slot),
    );
    if (b && !t.files.has(slot)) t.files.set(slot, b);
  }
}
export function release(c: Client, id?: string, uploads = false) {
  if (!id) return;
  if (desktop) {
    if (!uploads) void native(c, "release", id).catch(() => undefined);
    return;
  }
  void c.call("/payload/" + id, { uploads }, "DELETE").catch(() => undefined);
}
export function clearFiles(c: Client, t: Tab) {
  if (desktop)
    for (const b of [...t.files.values(), ...t.next.values()])
      if (b.token) void native(c, "forget", b.token).catch(() => undefined);
  t.files.clear();
  t.next.clear();
}
export function filename(r: Result) {
  const header =
    r.headers.find(([k]) => k.toLowerCase() === "content-disposition")?.[1] ??
    "";
  let value =
    /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header)?.[1] ??
    /filename\s*=\s*(?:"([^"]+)"|([^;]+))/i
      .exec(header)
      ?.slice(1)
      .find(Boolean) ??
    r.trace?.at(-1)?.url.split(/[?#]/)[0]?.split("/").pop() ??
    "";
  try {
    value = decodeURIComponent(value);
  } catch {
    /* literal */
  }
  value = (value.split(/[/\\]/).pop() ?? "")
    .replace(/[<>:"|?*\p{Cc}\p{Cf}]/gu, "_")
    .trim()
    .replace(/^\.+|[ .]+$/g, "")
    .slice(0, 128);
  if (!value || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(value))
    return "response.bin";
  return /\.(exe|bat|cmd|com|scr|sh|desktop|ps1|lnk|url|js|vbs|msi|hta)$/i.test(
    value,
  )
    ? value + ".bin"
    : value;
}
export async function download(c: Client, r: Result) {
  if (!r.download) return;
  const name = filename(r);
  if (desktop) return native(c, "save", r.download, { name });
  const a = document.createElement("a");
  a.href = c.base + "/payload/" + r.download + "?download=1";
  a.download = name;
  a.click();
}
export function choice(
  c: Client,
  t: Tab,
  signal: AbortSignal,
  message: string,
  accept: string,
  other?: string,
  optOut?: "warnFileChange" | "warnDestination",
) {
  if (c.automation)
    return c.automation.review(
      message + " · " + accept,
      !!other && other === "Trust this destination",
    );
  if (optOut && !account[optOut]) return Promise.resolve(1);
  return new Promise<number>((resolve) => {
    signal.throwIfAborted();
    const cancel = () => {
      finish(0);
    };
    function finish(n: number) {
      signal.removeEventListener("abort", cancel);
      c.patch(t, { filePrompt: undefined });
      resolve(n);
    }
    signal.addEventListener("abort", cancel, { once: true });
    c.patch(t, { filePrompt: { message, accept, other, finish, optOut } });
  });
}
async function upload(
  c: Client,
  id: string,
  slot: string,
  file: File,
  signal: AbortSignal,
  progress: (p: Progress) => void,
) {
  await new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const xhr = new XMLHttpRequest();
    xhr.open(
      "POST",
      c.base + "/payload/" + id + "?slot=" + encodeURIComponent(slot),
    );
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.setRequestHeader("X-TGAM-User", c.user);
    const cancel = () => {
      xhr.abort();
    };
    signal.addEventListener("abort", cancel, { once: true });
    xhr.onloadend = () => {
      signal.removeEventListener("abort", cancel);
    };
    xhr.upload.onprogress = (e) => {
      progress({
        phase: "Uploading to TGAM",
        bytes: e.loaded,
        total: file.size,
      });
    };
    xhr.onerror = () => {
      reject(Error("Upload failed. Check file access and connection."));
    };
    xhr.onabort = () => {
      reject(Error("Upload cancelled or timed out."));
    };
    xhr.onload = () => {
      if (xhr.status === 204) resolve();
      else {
        try {
          reject(
            Error((JSON.parse(xhr.responseText) as { error: string }).error),
          );
        } catch {
          reject(Error("Upload failed."));
        }
      }
    };
    xhr.send(file);
  });
}
export function fileSend(c: Client, t: Tab, id: string, signal: AbortSignal) {
  const bindings = new Map([...t.files, ...t.next]),
    overrides = new Map(t.next),
    initial = t.alternative ?? t.item.request;
  if (t.next.size) t.generation = (t.generation ?? 0) + 1;
  t.next.clear();
  const transfer: NonNullable<Execution["transfer"]> = { id, files: {} };
  const trace: NonNullable<Result["trace"]> = [];
  const started = performance.now();
  let phase = "",
    at = started;
  function show(p: Progress) {
    if (signal.aborted) return;
    const now = performance.now();
    if (phase !== p.phase) {
      phase = p.phase;
      at = now;
    }
    const rate = p.bytes / Math.max(0.1, (now - at) / 1000);
    c.patch(t, {
      progress:
        labelText(p.phase) +
        " · " +
        formatNumber(p.bytes) +
        " B" +
        (p.total
          ? " / " +
            formatNumber(p.total) +
            " B (" +
            String(Math.floor((p.bytes / p.total) * 100)) +
            "%)"
          : "") +
        " · " +
        formatNumber(rate / 1048576, 1) +
        " MiB/s · " +
        formatNumber((now - started) / 1000, 1) +
        " s",
    });
  }
  let poll = false,
    stopped = false;
  let lastPoll = started;
  const timer = window.setInterval(() => {
    // Keep an active worker alive across long uploads and confirmation dialogs.
    if (signal.aborted || (!poll && performance.now() - lastPoll < 60000))
      return;
    lastPoll = performance.now();
    const request = desktop
      ? native<Progress | null>(c, "progress", id)
      : c.call<Progress>("/payload/" + id);
    void request
      .then((p) => {
        if (!stopped && poll && p && p.phase !== "Done") show(p);
      })
      .catch(() => undefined);
  }, 400);
  let uploaded = false;
  const allowed = new Set(slots(initial));
  return {
    transfer,
    trace,
    metadata: Object.fromEntries(
      [...allowed].map((k) => [
        k,
        { available: bindings.has(k), size: bindings.get(k)?.size ?? 0 },
      ]),
    ),
    async prepare(d: Definition) {
      const ids = slots(d);
      for (const slot of ids) {
        if (!allowed.has(slot))
          throw Error("Scripts cannot select local files.");
        let b = bindings.get(slot);
        if (!b)
          throw new InputFailure(
            "Choose a file for the missing attachment.",
            "Body",
            '[data-file-slot="' + CSS.escape(slot) + '"]',
          );
        if (desktop && b.generated === undefined) {
          const changed = await native<Binding | null>(c, "check", b.token);
          if (changed) {
            if (uploaded)
              throw Error("File changed. Cannot replay this request.");
            const answer = await choice(
              c,
              t,
              signal,
              b.name +
                " changed from " +
                String(b.size) +
                " B to " +
                String(changed.size) +
                " B. " +
                new Date(Number(b.modified) / 1e6).toLocaleString(locale()) +
                " → " +
                new Date(Number(changed.modified) / 1e6).toLocaleString(
                  locale(),
                ),
              "Use current file",
              "Choose another",
              "warnFileChange",
            );
            if (!answer) throw new Cancelled("File changed. Send cancelled.");
            const selected: Binding | undefined =
              answer === 1
                ? await native<Binding>(c, "accept", b.token, {
                    modified: changed.modified,
                    size: changed.size,
                  })
                : (await native<Binding[]>(c, "pick"))[0];
            if (!selected) throw new Cancelled("Selection cancelled.");
            if (b.token) await native(c, "forget", b.token);
            b = selected;
            bindings.set(slot, b);
            if (overrides.has(slot)) overrides.set(slot, b);
            if (!overrides.has(slot)) {
              t.files.set(slot, b);
              await remember(c, t, slot, b);
            }
          }
        }
        transfer.files[slot] = {
          name: b.name,
          size: b.size,
          ...(b.generated !== undefined ? { generated: b.generated } : {}),
          ...(b.token ? { token: b.token } : {}),
        };
      }
      poll = true;
    },
    async destination(origin: string, timeout: number) {
      poll = false;
      const files = Object.keys(transfer.files);
      if (!files.length || transfer.origin === origin)
        throw Error("Unexpected file destination.");
      const changed = files.filter(
        (k) =>
          bindings.get(k)?.generated === undefined &&
          bindings.get(k)?.origin !== origin,
      );
      if (changed.length) {
        const answer = await choice(
          c,
          t,
          signal,
          "Send " +
            files.map((k) => bindings.get(k)?.name).join(", ") +
            " to " +
            origin +
            "? Previous destination: " +
            (bindings.get(changed[0] ?? "")?.origin ?? "none"),
          "Send once",
          "Trust this destination",
          changed.every((k) => bindings.get(k)?.origin)
            ? "warnDestination"
            : undefined,
        );
        if (!answer) throw new Cancelled("File transfer cancelled.");
        if (answer === 2)
          for (const k of changed) {
            const b = bindings.get(k);
            if (b && !overrides.has(k)) {
              b.origin = origin;
              await remember(c, t, k, b);
            }
          }
      }
      signal.throwIfAborted();
      transfer.origin = origin;
      if (!desktop && !uploaded) {
        const deadline = AbortSignal.any([
          signal,
          AbortSignal.timeout(timeout * 1000),
        ]);
        for (const slot of files) {
          const f = bindings.get(slot)?.file;
          if (!f) throw Error("File unavailable. Select it again.");
          await upload(c, id, slot, f, deadline, show);
        }
      }
      uploaded = true;
      poll = true;
    },
    finish() {
      stopped = true;
      clearInterval(timer);
      if (desktop)
        for (const b of overrides.values())
          if (b.token) void native(c, "forget", b.token).catch(() => undefined);
      release(c, id, t.result?.download === id && !signal.aborted);
      c.patch(t, { progress: "", filePrompt: undefined });
    },
  };
}

export function binary(r: Result) {
  const type =
    r.headers.find(([k]) => k.toLowerCase() === "content-type")?.[1] ?? "";
  return (
    r.raw !== undefined &&
    (/\0|\uFFFD/.test(r.body) ||
      (!!type &&
        !/^(text\/|application\/(?:[\w.-]+\+)?(?:json|xml|javascript|x-www-form-urlencoded)\b)/i.test(
          type,
        )))
  );
}
