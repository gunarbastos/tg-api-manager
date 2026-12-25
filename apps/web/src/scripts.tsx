import { invalid, problem, toast } from "./feedback";
import { Icon } from "./icons";
import { Code } from "./edit/Code";
import { Scope } from "./edit/journal";
import { useState, useContext } from "react";
import {
  hook,
  scriptChain,
  type Report,
  type Rows,
} from "../../../common/api/scripts";
import {
  lineage,
  type Entry,
  type Hook,
  type Phase,
} from "../../../common/api/rest";
import type { Client, Tab } from "./client";
import { Modal } from "./controls";

function SessionEditor({ c, close }: { c: Client; close: () => void }) {
  const env = c.environment;
  const initial = c.sessions.get(env) ?? [];
  const [original] = useState(initial);
  const [value, set] = useState(() =>
    JSON.stringify(Object.fromEntries(initial), null, 2),
  );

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
          problem(
            "Reopen session variables to review the changes.",
            "Session changed",
          );
          return;
        }
        c.sessions.set(env, rows);
        c.notify();
        close();
      });
    } catch (e) {
      invalid(e instanceof Error ? e.message : "Invalid JSON.", ".cm-content");
    }
  }
  return (
    <Modal close={close}>
      <h2>Session variables</h2>
      <p className="note">
        <code>tgam.session</code> · This workspace tab ·{" "}
        {c.library.entries.find((e) => e.id === env)?.name ??
          "No environment"}{" "}
      </p>
      <Code label="Session JSON" lang="JSON" value={value} set={set} />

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
  const [phase, select] = useState<Phase>(t.jump?.phase ?? "pre");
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
        <span className="pane-actions">
          <button
            className="mini"
            title="Edit temporary tgam.session values shared between sends in this tab and environment"
            onClick={() => {
              show(true);
            }}
          >
            <Icon name="database" /> Session variables
          </button>
          <button
            className="mini"
            onClick={() => window.dispatchEvent(new CustomEvent("tgam-help"))}
          >
            <Icon name="book" /> Reference
          </button>
        </span>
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
            <Code
              value={s.code}
              label={s.name + " inherited"}
              lang="JavaScript"
              fixed
            />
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
      <Code
        key={phase}
        id={"script:" + phase}
        label={phase === "pre" ? "Pre-request script" : "Post-response script"}
        value={current.code}
        set={(code) => {
          update({ code });
        }}
        lang="JavaScript"
        phase={phase}
        line={t.jump?.phase === phase ? t.jump.line : undefined}
      />
    </>
  );
}

export function ReportView({ report }: { report: Report }) {
  const scope = useContext(Scope);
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
          {scope && e.kind === "error" && /line \d+/.test(e.message) && (
            <button
              onClick={() => {
                const { c, t } = scope;
                const line = Number(/line (\d+)/.exec(e.message)?.[1]);
                const sources = scriptChain(
                  [
                    ...c.library.entries.filter((x) => x.kind === "workspace"),
                    ...lineage(c.library.entries, t.item.parent),
                    t.item,
                  ],
                  e.phase,
                ).filter((x) => x.name === e.source);
                const origin = sources[0];
                if (!origin || sources.length !== 1) {
                  toast("Couldn’t locate this line in the current script.");
                  return;
                }
                c.run(async () => {
                  if (origin.id !== t.item.id) await c.open(origin.id);
                  if (c.active)
                    c.patch(c.active, {
                      jump: { phase: e.phase, line },
                      pane: "Scripts",
                    });
                });
              }}
            >
              Open source · line at execution
            </button>
          )}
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
