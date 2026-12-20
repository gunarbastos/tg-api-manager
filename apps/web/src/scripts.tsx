import { useState } from "react";
import {
  hook,
  scriptChain,
  type Report,
  type Rows,
} from "../../../common/api/scripts";
import type { Entry, Hook, Phase } from "../../../common/api/rest";
import type { Client, Tab } from "./client";
import { Modal } from "./controls";

function SessionEditor({ c, close }: { c: Client; close: () => void }) {
  const env = c.environment;
  const initial = c.sessions.get(env) ?? [];
  const [original] = useState(initial);
  const [value, set] = useState(() =>
    JSON.stringify(Object.fromEntries(initial), null, 2),
  );
  const [error, report] = useState("");
  function save() {
    try {
      const parsed: unknown = JSON.parse(value);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
        throw Error("Enter a JSON object.");
      const rows: Rows = Object.entries(parsed);
      if (
        rows.length > 500 ||
        rows.some(
          ([k, v]) =>
            !k ||
            k.trim() !== k ||
            k.length > 256 ||
            JSON.stringify(v).length > 65536,
        )
      )
        throw Error("Check variable names and sizes.");
      void c.commit(() => {
        if (
          JSON.stringify(original) !== JSON.stringify(c.sessions.get(env) ?? [])
        ) {
          report("Session changed. Reopen to review.");
          return;
        }
        c.sessions.set(env, rows);
        c.notify();
        close();
      });
    } catch (e) {
      report(e instanceof Error ? e.message : "Invalid JSON.");
    }
  }
  return (
    <Modal close={close}>
      <h2>Session variables</h2>
      <p className="note">
        {c.library.entries.find((e) => e.id === env)?.name ?? "No environment"}{" "}
        · This workspace tab only. Enter a JSON object.
      </p>
      <textarea
        aria-label="Session JSON"
        spellCheck={false}
        rows={10}
        value={value}
        onChange={(e) => {
          set(e.target.value);
        }}
      />
      <div role="alert" className="session-error">
        {error}
      </div>
      <footer>
        <button
          onClick={() => {
            set("{}");
          }}
        >
          Clear
        </button>
        <button onClick={close}>Cancel</button>
        <button className="primary" onClick={save}>
          Apply
        </button>
      </footer>
    </Modal>
  );
}

export function Scripts({
  c,
  t,
  parents,
}: {
  c: Client;
  t: Tab;
  parents: Entry[];
}) {
  const [phase, select] = useState<Phase>("pre");
  const [session, show] = useState(false);
  const { item } = t;
  const workspace = c.library.entries.find((e) => e.kind === "workspace");
  const chain =
    workspace && item.kind !== "workspace" ? [workspace, ...parents] : parents;
  const current = hook(item, phase);
  const update = (patch: Partial<Hook>) => {
    c.edit(t, {
      settings: {
        ...item.settings,
        scripts: {
          ...item.settings.scripts,
          [phase]: { ...current, ...patch },
        },
      },
    });
  };
  const inherited = scriptChain(chain, phase);
  return (
    <>
      <div className="tabs script-tabs">
        {(["pre", "post"] as const).map((p) => (
          <button
            key={p}
            aria-pressed={phase === p}
            onClick={() => {
              select(p);
            }}
          >
            {p === "pre" ? "Pre-request" : "Post-response"}
          </button>
        ))}
        <button
          className="mini"
          onClick={() => {
            show(true);
          }}
        >
          Session variables
        </button>
      </div>
      {session && (
        <SessionEditor
          key={c.environment}
          c={c}
          close={() => {
            show(false);
          }}
        />
      )}
      {inherited.map((s) => (
        <div className="script-parent" key={s.id}>
          <input
            type="checkbox"
            aria-label={"Run " + s.name}
            disabled={!s.enabled}
            checked={s.enabled && (current.inheritance[s.id] ?? s.allowed)}
            onChange={(e) => {
              const inheritance = { ...current.inheritance };
              if (e.target.checked === s.allowed)
                Reflect.deleteProperty(inheritance, s.id);
              else inheritance[s.id] = e.target.checked;
              update({ inheritance });
            }}
          />
          <details>
            <summary>
              {s.name}
              {!s.enabled ? " · Disabled at source" : ""}
            </summary>
            <pre>{s.code}</pre>
          </details>
          <button
            className="mini"
            onClick={() => {
              c.run(() => c.open(s.id));
            }}
          >
            Open
          </button>
        </div>
      ))}
      <label className="check script-enabled">
        <input
          type="checkbox"
          checked={current.enabled}
          onChange={(e) => {
            update({ enabled: e.target.checked });
          }}
        />{" "}
        Enabled · {item.name || "This request"}
      </label>
      <textarea
        className="payload script-source"
        aria-label={
          phase === "pre" ? "Pre-request script" : "Post-response script"
        }
        spellCheck={false}
        value={current.code}
        maxLength={131072}
        placeholder={
          phase === "pre"
            ? 'tgam.request.headers.set("X-Trace", String(Date.now()));'
            : "console.log(tgam.response?.status, tgam.error);"
        }
        onChange={(e) => {
          update({ code: e.target.value });
        }}
      />
    </>
  );
}

export function ReportView({ report }: { report: Report }) {
  const events = report.events;
  const count = (kind: string) => events.filter((e) => e.kind === kind).length;
  return (
    <div className="script-report">
      {report.firstAttempt && (
        <p className="note">
          First attempt · {report.firstAttempt.status} ·{" "}
          {report.firstAttempt.elapsed} ms
          {report.firstAttempt.reason && " · " + report.firstAttempt.reason}
        </p>
      )}
      {report.verdict && (
        <div
          className={
            "script-event " +
            (report.verdict.status === "success" ? "good" : "bad")
          }
        >
          <b>
            {report.firstAttempt ? "Retry" : "Request"} ·{" "}
            {report.verdict.status === "success" ? "Success" : "Failure"}
          </b>
          {report.verdict.reason && " — " + report.verdict.reason}
        </div>
      )}
      <div className="line">
        <b className="good">{count("pass")} passed</b>
        <b className={count("fail") ? "bad" : ""}>{count("fail")} failed</b>
        <small>{report.phase}</small>
      </div>
      <p className="note">
        {[
          ["Pre", report.pre],
          ["HTTP", report.http],
          ["Post", report.post],
          ["Total", report.total],
        ]
          .filter(([, n]) => n !== undefined)
          .map(([label, n]) => String(label) + " " + String(n) + " ms")
          .join(" · ")}
      </p>
      {events.map((e, i) => (
        <div className={"script-event " + e.kind} key={i}>
          <small>
            {e.phase === "pre" ? "Pre" : "Post"} · {e.source} · {e.kind}
          </small>
          <div>{e.message}</div>
        </div>
      ))}
    </div>
  );
}

export function SendControls({ c, t }: { c: Client; t: Tab }) {
  const [open, show] = useState(false);
  return (
    <div
      className="send-controls"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) show(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") show(false);
      }}
    >
      <button
        className="primary"
        onClick={() => {
          void c.send(t);
        }}
      >
        Send
      </button>
      <button
        className="primary send-choice"
        aria-label="Send options"
        aria-expanded={open}
        onClick={() => {
          show(!open);
        }}
      >
        ▾
      </button>
      {open && (
        <button
          className="send-once"
          onMouseDown={(e) => {
            e.preventDefault();
          }}
          onClick={() => {
            show(false);
            void c.send(t, true);
          }}
        >
          Send without scripts
        </button>
      )}
    </div>
  );
}
