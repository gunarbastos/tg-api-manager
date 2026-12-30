import { useState, useSyncExternalStore } from "react";
import { desktop, local, platform } from "./platform";
import type { EventLine } from "../../../common/api/scripts";
import { ConsoleLog, type ConsoleOptions } from "./console-log";
import { tr, labelText } from "./i18n";
import type { Client } from "./client";
import { Icon } from "./icons";

const logs = new Map<string, ConsoleLog>();
function consoleFor(user: string, workspace: string) {
  const key = JSON.stringify([
    "tgam-console",
    platform.server,
    user,
    workspace,
  ]);
  let log = logs.get(key);
  if (!log) {
    let pending = Promise.resolve();
    const write = (key: string, value: string | null) => {
      if (desktop) {
        pending = pending
          .then(async () => {
            if (user === platform.user)
              await local("console-write", value, workspace);
          })
          .catch(() => {
            logs.get(key)?.unavailable();
          });
      } else if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    };
    log = new ConsoleLog(key, {
      getItem: (k) => (desktop ? null : localStorage.getItem(k)),
      setItem: write,
      removeItem: (k) => {
        write(k, null);
      },
    });
    logs.set(key, log);
    if (desktop && platform.access)
      void local<string | null>("console-read", null, workspace)
        .then((data) => {
          logs.get(key)?.restore(data);
        })
        .catch(() => {
          logs.get(key)?.unavailable();
        });
  }
  return log;
}
window.addEventListener("pagehide", () => {
  for (const log of logs.values()) if (log.options.persist) log.flush();
});
if (typeof document !== "undefined")
  setInterval(() => {
    for (const log of logs.values()) log.prune();
  }, 60000);

export interface ConsoleLogger {
  event: (e: EventLine, masked?: EventLine, original?: EventLine) => void;
  finish: (error?: string) => void;
  child: (
    requestId: string | null,
    name: string,
    environment: string | null,
  ) => ConsoleLogger;
}
export function beginConsole(
  user: string,
  workspace: string,
  requestId: string | null,
  request: string,
  environment: string | null,
  send: string = crypto.randomUUID(),
): ConsoleLogger {
  const log = consoleFor(user, workspace);
  const event = (e: EventLine, masked?: EventLine, original?: EventLine) => {
    log.record(send, requestId, request, environment, e, masked, original);
  };
  event({ kind: "log", source: request, message: tr("Send"), phase: "pre" });
  return {
    event,
    finish(error) {
      event({
        kind: error ? "error" : "done",
        message: error ?? tr("Done"),
        phase: "post",
        source: request,
      });
    },
    child: (id, name, env) =>
      beginConsole(user, workspace, id, name, env, send),
  };
}
export function WorkspaceConsole({ c }: { c: Client }) {
  const [open, show] = useState(false);
  return (
    <>
      <button
        className="tool"
        aria-pressed={open}
        onClick={() => {
          show(!open);
        }}
      >
        <Icon name="terminal" />
        {tr("Console")}
      </button>
      {open && (
        <Panel
          c={c}
          close={() => {
            show(false);
          }}
        />
      )}
    </>
  );
}
function Panel({ c, close }: { c: Client; close: () => void }) {
  const log = consoleFor(c.user, c.workspace);
  useSyncExternalStore(log.subscribe, log.snapshot);
  const [filters, set] = useState({
    request: "",
    send: "",
    environment: "",
    phase: "",
    kind: "",
  });
  const [query, search] = useState("");
  const [selected, change] = useState<ConsoleOptions>();
  const options = selected ?? log.options;
  const labels = {
    request: tr("Request"),
    send: tr("Send"),
    environment: tr("Environment"),
    phase: tr("Phase"),
    kind: tr("Severity"),
  };
  const keys = Object.keys(labels) as (keyof typeof labels)[];
  const value = (row: (typeof log.rows)[number], k: keyof typeof labels) =>
    row[k] ?? tr("No environment");
  const rows = log.rows.filter(
    (r) =>
      keys.every((k) => !filters[k] || filters[k] === value(r, k)) &&
      [r.message, r.source, r.request, r.send, r.environment]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const select = (id: string, script?: EventLine["phase"]) => {
    c.run(async () => {
      await c.open(id);
      if (script && c.active)
        c.patch(c.active, {
          scriptLibrary: undefined,
          jump: { phase: script, line: 1 },
          pane: "Scripts",
        });
    });
  };
  const [exportOriginal, original] = useState(false);
  const text = () => JSON.stringify(log.output(rows, exportOriginal), null, 2);
  return (
    <section className="workspace-console">
      <div className="line">
        <strong>
          {tr("Console")} · {rows.length}
        </strong>
        <input
          type="search"
          placeholder={tr("Search console")}
          value={query}
          onChange={(e) => {
            search(e.target.value);
          }}
        />
        <label>
          <input
            type="checkbox"
            checked={exportOriginal}
            onChange={(e) => {
              original(e.target.checked);
            }}
          />
          {tr("Original")}
        </label>
        <button
          onClick={() => {
            c.run(() => navigator.clipboard.writeText(text()));
          }}
        >
          {tr("Copy")}
        </button>
        <button
          onClick={() => {
            const link = document.createElement("a");
            link.href = URL.createObjectURL(
              new Blob([text()], { type: "application/json" }),
            );
            link.download = "tgam-console.json";
            link.click();
            setTimeout(() => {
              URL.revokeObjectURL(link.href);
            }, 1000);
          }}
        >
          {tr("Export")}
        </button>
        <button
          onClick={() => {
            log.clear();
            set({
              request: "",
              send: "",
              environment: "",
              phase: "",
              kind: "",
            });
          }}
        >
          {tr("Clear")}
        </button>
        <button onClick={close}>{tr("Close")}</button>
      </div>
      <div className="line">
        {keys.map((k) => (
          <select
            key={k}
            aria-label={labels[k]}
            value={filters[k]}
            onChange={(e) => {
              set({ ...filters, [k]: e.target.value });
            }}
          >
            <option value="">
              {labels[k]} · {tr("All")}
            </option>
            {[...new Set([...log.rows.map((r) => value(r, k)), filters[k]])]
              .filter(Boolean)
              .map((v) => (
                <option key={v} value={v}>
                  {k === "send"
                    ? v.slice(0, 8)
                    : k === "phase"
                      ? v === "pre"
                        ? tr("Pre")
                        : tr("Post")
                      : v}
                </option>
              ))}
          </select>
        ))}
      </div>
      <details>
        <summary>
          {tr("Settings")} ·{" "}
          {log.options.persist ? tr("This device") : tr("Session only")}
        </summary>
        <div className="line">
          <label>
            <input
              type="checkbox"
              checked={options.persist}
              onChange={(e) => {
                change({ ...options, persist: e.target.checked });
              }}
            />
            {tr("Keep on this device")}
          </label>
          <label>
            <input
              type="checkbox"
              checked={!!options.original}
              onChange={(e) => {
                change({ ...options, original: e.target.checked });
              }}
            />
            {tr("Persist original console messages")}
          </label>
          <label>
            {tr("Retention (days)")}{" "}
            <input
              type="number"
              min={1}
              max={3650}
              value={options.days || ""}
              onChange={(e) => {
                change({ ...options, days: Number(e.target.value) });
              }}
            />
          </label>
          <label>
            {tr("Size limit (KiB)")}{" "}
            <input
              type="number"
              min={1}
              max={4096}
              value={options.kib || ""}
              onChange={(e) => {
                change({ ...options, kib: Number(e.target.value) });
              }}
            />
          </label>
          <button
            disabled={
              !Number.isInteger(options.days) ||
              !Number.isInteger(options.kib) ||
              options.days < 1 ||
              options.days > 3650 ||
              options.kib < 1 ||
              options.kib > 4096
            }
            onClick={() => {
              log.configure(options);
            }}
          >
            {tr("Apply")}
          </button>
        </div>
      </details>
      {log.failed && (
        <p className="bad">{tr("Console storage unavailable.")}</p>
      )}
      <div className="console-rows">
        {rows.map((r, i) => (
          <div key={i} className={"console-row " + r.kind}>
            <time>{new Date(r.at).toLocaleTimeString()}</time>
            <button
              className="mini"
              title={r.send}
              onClick={() => {
                set({ ...filters, send: r.send });
              }}
            >
              {r.send.slice(0, 8)}
            </button>
            <button
              className="mini"
              disabled={!r.requestId}
              onClick={() => {
                if (r.requestId) select(r.requestId);
              }}
            >
              {r.request}
            </button>
            <span>
              {r.environment ?? tr("No environment")} ·{" "}
              {r.phase === "pre" ? tr("Pre") : tr("Post")} {r.attempt ?? ""}
            </span>
            {r.sourceId ? (
              <button
                className="mini"
                onClick={() => {
                  if (r.sourceId) select(r.sourceId, r.phase);
                }}
              >
                {r.source}
              </button>
            ) : (
              r.source
            )}
            <b>{labelText(r.kind)}</b> <code>{r.message}</code>
          </div>
        ))}
      </div>
    </section>
  );
}
