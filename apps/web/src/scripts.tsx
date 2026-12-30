import { account } from "./account-preferences";
import { api } from "./api";
import { ResultView } from "./script-results";
import { ScriptLibraries } from "./script-libraries";
import { tr, labelText, formatNumber, notice } from "./i18n";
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
  isSoap,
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
            tr("Reopen session variables to review the changes."),
            tr("Session changed"),
          );
          return;
        }
        c.sessions.set(env, rows);
        c.notify();
        close();
      });
    } catch (e) {
      invalid(
        e instanceof Error ? e.message : tr("Invalid JSON."),
        ".cm-content",
      );
    }
  }
  return (
    <Modal close={close}>
      <h2>{tr("Session variables")}</h2>
      <p className="note">
        <code>tgam.session</code>
        {" " + tr("· This workspace tab ·")}{" "}
        {c.library.entries.find((e) => e.id === env)?.name ??
          tr("No environment")}{" "}
      </p>
      <Code label={tr("Session JSON")} lang="JSON" value={value} set={set} />

      <footer>
        <button
          onClick={() => {
            set("{}");
          }}
        >
          {tr("Clear")}
        </button>
        <button onClick={close}>{tr("Cancel")}</button>
        <button className="primary" onClick={save}>
          {tr("Apply")}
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
  const libraries = t.scriptLibrary !== undefined;
  const datasets = t.scriptLibrary?.startsWith("dataset:") ?? false;
  const manage = (open: boolean) => {
    c.patch(t, { scriptLibrary: open ? "" : undefined });
  };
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
        {(isSoap(item)
          ? (["pre", "transmit", "post"] as const)
          : (["pre", "post"] as const)
        ).map((p) => (
          <button
            key={p}
            aria-pressed={!libraries && phase === p}
            onClick={() => {
              manage(false);
              select(p);
            }}
          >
            {p === "transmit"
              ? tr("Pre-transmission")
              : p === "pre"
                ? tr("Pre-request")
                : tr("Post-response")}
          </button>
        ))}
        <button
          aria-pressed={libraries && !datasets}
          onClick={() => {
            manage(true);
          }}
        >
          {tr("Script Libraries")}
        </button>
        <button
          aria-pressed={datasets}
          onClick={() => {
            c.patch(t, { scriptLibrary: "dataset:" });
          }}
        >
          {tr("Datasets")}
        </button>
        <span className="pane-actions">
          <button
            className="mini"
            title={tr(
              "Edit temporary tgam.session values shared between sends in this tab and environment",
            )}
            onClick={() => {
              show(true);
            }}
          >
            <Icon name="database" />
            {" " + tr("Session variables")}
          </button>
          <button
            className="mini"
            onClick={() => window.dispatchEvent(new CustomEvent("tgam-help"))}
          >
            <Icon name="book" />
            {" " + tr("Reference")}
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
      {libraries ? (
        <ScriptLibraries
          key={String(datasets)}
          dataset={datasets}
          c={c}
          t={t}
          parents={chain}
        />
      ) : (
        <>
          {inherited.map((s) => (
            <div className="script-parent" key={s.id}>
              <input
                type="checkbox"
                aria-label={tr("Run") + " " + s.name}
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
                  {!s.enabled ? " " + tr("· Disabled at source") : ""}
                </summary>
                <Code
                  value={s.code}
                  label={s.name + " " + tr("inherited")}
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
                {tr("Open")}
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
            {tr("Enabled ·") + " "}
            {item.name || tr("This request")}
          </label>
          <Code
            key={phase}
            id={"script:" + phase}
            label={
              phase === "transmit"
                ? tr("Pre-transmission")
                : phase === "pre"
                  ? tr("Pre-request script")
                  : tr("Post-response script")
            }
            value={current.code}
            set={(code) => {
              update({ code });
            }}
            lang="JavaScript"
            phase={phase}
            line={t.jump?.phase === phase ? t.jump.line : undefined}
          />
        </>
      )}
    </>
  );
}

export function ReportView({ report }: { report: Report }) {
  const scope = useContext(Scope);
  const events = report.events;
  const count = (kind: string) => events.filter((e) => e.kind === kind).length;
  return (
    <div className="script-report">
      {report.responses?.length ? (
        <details>
          <summary>
            {tr("Responses")} ({report.responses.length})
          </summary>
          {report.responses.map((row) => (
            <div key={row.id}>
              HTTP {row.status} · <code>{row.id}</code>
              {row.requestId && (
                <>
                  {" "}
                  · {tr("Request")} <code>{row.requestId}</code>
                </>
              )}
            </div>
          ))}
        </details>
      ) : null}
      {report.firstAttempt && (
        <p className="note">
          {tr("First attempt ·") + " "}
          {labelText(report.firstAttempt.status)} ·{" "}
          {formatNumber(report.firstAttempt.elapsed)} ms
          {report.firstAttempt.reason && " · " + report.firstAttempt.reason}
        </p>
      )}
      {report.skipped && (
        <div className="script-event">
          <b>
            {tr("Request")} · {tr("Skipped")}
          </b>
          {report.skipped.reason && " — " + report.skipped.reason}
        </div>
      )}
      {report.verdict && (
        <div
          className={
            "script-event " +
            (report.verdict.status === "success" ? "good" : "bad")
          }
        >
          <b>
            {report.firstAttempt ? tr("Retry") : tr("Request")} ·{" "}
            {report.verdict.status === "success"
              ? tr("Success")
              : tr("Failure")}
          </b>
          {report.verdict.reason && " — " + report.verdict.reason}
        </div>
      )}
      <div className="line">
        <b className="good">
          {count("pass")}
          {" " + tr("passed")}
        </b>
        <b className={count("fail") ? "bad" : ""}>
          {count("fail")}
          {" " + tr("failed")}
        </b>
        {count("skipped") > 0 && (
          <b>
            {count("skipped")} {tr("skipped")}
          </b>
        )}
        <small>{labelText(report.phase)}</small>
      </div>
      <p className="note">
        {[
          ["Pre", report.pre],
          ["HTTP", report.http],
          ["Post", report.post],
          ["Total", report.total],
        ]
          .filter(([, n]) => n !== undefined)
          .map(
            ([label, n]) =>
              labelText(String(label)) + " " + formatNumber(Number(n)) + " ms",
          )
          .join(" · ")}
      </p>
      {events.map((e, i) => (
        <div className={"script-event " + e.kind} key={i}>
          <small>
            {e.phase === "transmit"
              ? tr("Pre-transmission")
              : e.phase === "pre"
                ? tr("Pre")
                : tr("Post")}{" "}
            · {e.source} ·{" "}
            {e.result
              ? tr("Attempt") + " " + String(e.attempt)
              : labelText(e.kind)}
          </small>
          <div>{e.kind === "error" ? notice(e.message) : e.message}</div>
          {e.result && (
            <ResultView
              key={JSON.stringify(e.result)}
              result={e.result}
              name={e.message}
            />
          )}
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
                ).filter((x) =>
                  e.sourceId === undefined
                    ? x.name === e.source
                    : (x.id || null) === e.sourceId,
                );
                const origin = sources[0];
                if (!origin || sources.length !== 1) {
                  toast(tr("Couldn’t locate this line in the current script."));
                  return;
                }
                c.run(async () => {
                  if (origin.id !== t.item.id) await c.open(origin.id);
                  if (c.active)
                    c.patch(c.active, {
                      scriptLibrary: undefined,
                      jump: { phase: e.phase, line },
                      pane: "Scripts",
                    });
                });
              }}
            >
              {tr("Open source · line at execution")}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

export function SendControls({ c, t }: { c: Client; t: Tab }) {
  const collection = lineage(c.library.entries, t.item.parent).find(
    (e) => e.kind === "collection",
  );
  const targets = [
    [c.workspace, tr("Skip workspace scripts")],
    ...(collection
      ? [[collection.id, tr("Skip collection scripts")] as const]
      : []),
  ] as const;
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
        {tr("Send")}
      </button>
      <button
        className="primary send-choice"
        aria-label={tr("Send options")}
        aria-expanded={open}
        onClick={() => {
          show(!open);
        }}
      >
        ▾
      </button>
      {open && (
        <div className="send-once">
          <button
            onMouseDown={(e) => {
              e.preventDefault();
            }}
            onClick={() => {
              show(false);
              void c.send(t, true);
            }}
          >
            {tr("Send without scripts")}
          </button>
          {targets.map(([key, label]) => (
            <label key={key}>
              <input
                type="checkbox"
                checked={!!account.skipScopes[key]}
                onChange={(e) => {
                  const skipScopes = {
                    ...account.skipScopes,
                    [key]: e.target.checked,
                  };
                  c.run(async () => {
                    await api("/settings", { preferences: { skipScopes } });
                    account.skipScopes = skipScopes;
                    show(false);
                  });
                }}
              />
              {label}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
