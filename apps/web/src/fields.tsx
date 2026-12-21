import { ReportView } from "./scripts";
import type { Report } from "../../../common/api/scripts";
import { formatJson } from "../../../common/api/json";
import { useMemo, useState } from "react";
import {
  field,
  bodyModes,
  authModes,
  type Field,
  type Definition,
  type Settings,
  type Item,
  type Entry,
  type Result,
} from "../../../common/api/rest";
import { effective } from "../../../common/api/prepare";
import { Icon } from "./icons";

export function Rows({
  reorder = false,
  rows,
  change,
  params = false,
  variables = false,
}: {
  reorder?: boolean;
  rows: Field[];
  change: (rows: Field[]) => void;
  params?: boolean;
  variables?: boolean;
}) {
  const update = (i: number, patch: Partial<Field>) => {
    change(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  };
  return (
    <>
      <div className="pairs">
        <div className="pair heading">
          <span />
          <span>Key</span>
          <span>Value</span>
          <span>Description</span>
          <span />
        </div>
        {rows.map((r, i) => (
          <div key={i} className={"pair" + (!r.enabled ? " muted" : "")}>
            <input
              aria-label={"Enabled " + String(i + 1)}
              type="checkbox"
              checked={r.enabled}
              onChange={(e) => {
                update(i, { enabled: e.target.checked });
              }}
            />
            <input
              aria-label={"Key " + String(i + 1)}
              placeholder="Key"
              value={r.key}
              onChange={(e) => {
                update(i, { key: e.target.value });
              }}
            />
            {r.suppress ? (
              <small>Suppressed</small>
            ) : (
              <div className="value-cell">
                <input
                  aria-label={"Value " + String(i + 1)}
                  placeholder={r.bare ? "Bare flag" : "Value"}
                  value={r.value}
                  onChange={(e) => {
                    update(i, {
                      value: e.target.value,
                      ...(params ? { bare: false } : {}),
                    });
                  }}
                />
                {params && !r.value && (
                  <button
                    className="mini"
                    title="Toggle bare flag or empty value"
                    onClick={() => {
                      update(i, { bare: !r.bare });
                    }}
                  >
                    {r.bare ? "flag" : "="}
                  </button>
                )}
              </div>
            )}
            <input
              aria-label={"Description " + String(i + 1)}
              placeholder="Optional"
              value={r.description}
              onChange={(e) => {
                update(i, { description: e.target.value });
              }}
            />
            <button
              className="icon"
              title={
                reorder ? "Remove row · Alt+Up or Alt+Down to move" : undefined
              }
              onKeyDown={(e) => {
                if (
                  reorder &&
                  e.altKey &&
                  ["ArrowUp", "ArrowDown"].includes(e.key)
                ) {
                  e.preventDefault();
                  const next = [...rows];
                  next.splice(i, 1);
                  next.splice(
                    Math.max(0, i + (e.key === "ArrowUp" ? -1 : 1)),
                    0,
                    r,
                  );
                  change(next);
                }
              }}
              aria-label={"Remove row " + String(i + 1)}
              onClick={() => {
                change(rows.filter((_, j) => i !== j));
              }}
            >
              <Icon name="close" />
            </button>
          </div>
        ))}
        <button
          className="mini add-row"
          onClick={() => {
            change([...rows, field()]);
          }}
        >
          <Icon name="add" /> Add {variables ? "variable" : "row"}
        </button>
      </div>
    </>
  );
}
export function Headers({
  item,
  parents,
  change,
  viewAuth,
}: {
  item: Item;
  parents: Entry[];
  change: (s: Partial<Settings>) => void;
  viewAuth: () => void;
}) {
  const d = item.request;
  const payload = ["Binary", "Multipart"].includes(d.mode)
    ? d.payload
    : undefined;
  const content = "content-type";
  const suppress = [...parents, item].some((x) =>
    x.settings.headers.some(
      (h) => h.enabled && h.suppress && h.key.toLowerCase() === content,
    ),
  );
  const local = item.settings.headers;
  const inherited = effective(parents).headers;
  const { headers, auth } = effective([...parents, item]);
  const a = auth?.config;
  const generated =
    a && a.mode !== "No Auth" && !(a.mode === "API key" && a.query)
      ? a.mode === "API key"
        ? a.key
        : "Authorization"
      : "";
  const set = (rows: Field[]) => {
    change({ headers: rows });
  };
  const hidden = new Set(
    local.filter((f) => f.enabled).map((f) => f.key.toLowerCase()),
  );
  return (
    <>
      <h3>Effective headers</h3>
      <div className="pairs">
        <div className="effective heading">
          <span>Key</span>
          <span>Value</span>
          <span>Source</span>
          <span />
        </div>
        {headers
          .filter(
            (h) =>
              h.row.key.toLowerCase() !== generated.toLowerCase() &&
              !(
                payload?.content === "Omit" &&
                h.row.key.toLowerCase() === content
              ),
          )
          .map(({ row, source }, i) => (
            <div className="effective" key={i}>
              <span>{row.key}</span>
              <code>{row.value}</code>
              <small>{source}</small>
              {!hidden.has(row.key.toLowerCase()) ? (
                <div className="actions">
                  <button
                    className="mini"
                    onClick={() => {
                      set([
                        ...local,
                        ...inherited
                          .filter(
                            (h) =>
                              h.row.key.toLowerCase() === row.key.toLowerCase(),
                          )
                          .map((h) => h.row),
                      ]);
                    }}
                  >
                    Override
                  </button>
                  <button
                    className="mini"
                    onClick={() => {
                      set([...local, { ...field(row.key), suppress: true }]);
                    }}
                  >
                    Suppress
                  </button>
                </div>
              ) : (
                <span />
              )}
            </div>
          ))}
        {payload?.content === "Automatic" &&
          !suppress &&
          !headers.some((h) => h.row.key.toLowerCase() === content) && (
            <div className="effective">
              <span>Content-Type</span>
              <code>
                {d.mode === "Binary"
                  ? "application/octet-stream"
                  : "multipart/form-data; boundary=" +
                    (payload.custom ? payload.boundary : "(generated on Send)")}
              </code>
              <small>Body</small>
              <button
                className="mini"
                onClick={() => {
                  set([
                    ...local,
                    field(
                      "Content-Type",
                      d.mode === "Binary"
                        ? "application/octet-stream"
                        : "multipart/form-data",
                    ),
                  ]);
                }}
              >
                Override
              </button>
            </div>
          )}
        {generated && (
          <div className="effective">
            <span>{generated}</span>
            <code>
              {a?.mode === "Bearer token" || a?.mode === "OAuth 2.0"
                ? "Bearer "
                : ""}
              ••••••
            </code>
            <small>{auth?.source} · Auth</small>
            <button className="mini" onClick={viewAuth}>
              View auth
            </button>
          </div>
        )}
      </div>
      <h3>Local headers</h3>
      <Rows rows={local} change={set} />
      <p className="note">
        Remove a local override or suppression to restore inheritance. Use
        personal variables for secrets.
      </p>
    </>
  );
}
export function Auth({
  settings,
  parents,
  change,
  collection,
}: {
  settings: Settings;
  parents: Entry[];
  change: (s: Partial<Settings>) => void;
  collection: boolean;
}) {
  const a = settings.auth;
  const inherited = effective(parents).auth;
  const patch = (values: Partial<typeof a>) => {
    change({ auth: { ...a, ...values } });
  };
  return (
    <div className="narrow">
      <label>
        Auth type
        <select
          value={a.mode}
          onChange={(e) => {
            patch({
              mode: e.target.value as typeof a.mode,
              key: "",
              value: "",
              query: false,
            });
          }}
        >
          {authModes
            .filter((m) => !collection || m !== "Inherit")
            .map((mode) => (
              <option key={mode}>{mode}</option>
            ))}
        </select>
      </label>
      {a.mode === "Inherit" && (
        <p className="note">
          {inherited
            ? inherited.config.mode + " from " + inherited.source
            : "No authentication inherited."}
        </p>
      )}
      {a.mode === "API key" && (
        <label>
          Add to
          <select
            value={a.query ? "Query" : "Header"}
            onChange={(e) => {
              patch({ query: e.target.value === "Query" });
            }}
          >
            <option>Header</option>
            <option>Query</option>
          </select>
        </label>
      )}
      {(a.mode === "Basic" || a.mode === "API key") && (
        <label>
          {a.mode === "Basic" ? "Username" : "Key"}
          <input
            value={a.key}
            onChange={(e) => {
              patch({ key: e.target.value });
            }}
          />
        </label>
      )}
      {a.mode !== "OAuth 2.0" &&
        a.mode !== "Inherit" &&
        a.mode !== "No Auth" && (
          <>
            <label>
              {a.mode === "Basic"
                ? "Password"
                : a.mode === "API key"
                  ? "Value"
                  : "Token"}
              <input
                type={a.value.startsWith("{{") ? "text" : "password"}
                value={a.value}
                autoComplete="new-password"
                spellCheck={false}
                placeholder="{{token}}"
                onChange={(e) => {
                  patch({ value: e.target.value });
                }}
              />
            </label>
            <p className="note">
              These fields are shared. Reference a personal override such as{" "}
              {"{{token}}"} to keep its value private.
            </p>
          </>
        )}
    </div>
  );
}
import { PayloadEditor } from "./payload";
import type { Client, Tab } from "./client";
import { binary, hexDump, download } from "./files";
import { emptyPayload } from "../../../common/api/payload";
export function Body({
  context,
  d,
  change,
}: {
  context?: { c: Client; t: Tab };
  d: Definition;
  change: (d: Partial<Definition>) => void;
}) {
  const json = useMemo(
    () => (d.mode === "JSON" ? formatJson(d.body) : null),
    [d.mode, d.body],
  );
  return (
    <>
      <div className="line body-mode">
        <select
          aria-label="Body type"
          value={d.mode}
          onChange={(e) => {
            const mode = e.target.value as Definition["mode"];
            change({
              mode,
              ...(!d.payload && ["Multipart", "Binary"].includes(mode)
                ? { payload: emptyPayload() }
                : {}),
            });
          }}
        >
          {bodyModes.map((mode) => (
            <option key={mode} value={mode}>
              {mode === "Multipart"
                ? "multipart/form-data"
                : mode === "Form"
                  ? "x-www-form-urlencoded"
                  : mode}
            </option>
          ))}
        </select>
        {d.mode === "JSON" && (
          <button
            className="mini"
            disabled={!json}
            onClick={() => {
              if (json) change({ body: json });
            }}
          >
            Format JSON
          </button>
        )}
      </div>
      {d.mode === "Multipart" || d.mode === "Binary" ? (
        <PayloadEditor d={d} change={change} context={context} />
      ) : d.mode === "None" ? (
        <p className="note">This request has no active body.</p>
      ) : d.mode === "Form" ? (
        <Rows
          rows={d.form}
          change={(form) => {
            change({ form });
          }}
        />
      ) : (
        <textarea
          className="payload"
          spellCheck={false}
          aria-label="Request body"
          value={d.body}
          onChange={(e) => {
            change({ body: e.target.value });
          }}
        />
      )}
    </>
  );
}
export function ResponseView({
  client,
  result,
  capture,
  report,
}: {
  client?: Client;
  result: Result;
  capture?: () => void;
  report?: Report | undefined;
}) {
  const [tab, select] = useState("Body");
  const [copied, feedback] = useState("");
  const text = useMemo(
    () =>
      tab === "Sent request"
        ? JSON.stringify(result.trace, null, 2)
        : (tab === "Hex" || (tab === "Body" && binary(result))) && result.raw
          ? hexDump(result.raw)
          : tab === "Headers"
            ? result.headers.map(([k, v]) => k + ": " + v).join("\n")
            : tab === "Body"
              ? (formatJson(result.body) ?? result.body)
              : result.body,
    [tab, result],
  );
  return (
    <section className="response">
      <div className="line">
        <b
          className={
            (
              report?.verdict
                ? report.verdict.status === "failure"
                : result.status >= 400
            )
              ? "bad"
              : "good"
          }
        >
          HTTP {result.status}
          {report?.verdict && (
            <span title={report.verdict.reason}>
              {" "}
              · {report.verdict.status === "success" ? "Success" : "Failure"}
            </span>
          )}
        </b>
        <small>
          {result.elapsed} ms · {result.bytes} B{" "}
          {result.incomplete
            ? " · Incomplete (limit exceeded)"
            : result.truncated
              ? " · Preview only"
              : ""}
        </small>
        {client && result.download && (
          <button
            className="mini"
            onClick={() => {
              client.run(() => download(client, result));
            }}
          >
            Download
          </button>
        )}
        {capture && (
          <button className="mini" onClick={capture}>
            Save as example
          </button>
        )}
      </div>
      <div className="tabs">
        {["Body", "Raw", "Headers"].map((label) => (
          <button
            key={label}
            aria-pressed={tab === label}
            onClick={() => {
              select(label);
              feedback("");
            }}
          >
            {label}
          </button>
        ))}
        {report && (
          <button
            aria-pressed={tab === "Scripts"}
            onClick={() => {
              select("Scripts");
            }}
          >
            Results
            {report.verdict?.status === "failure" ||
            report.events.some((e) => e.kind === "fail" || e.kind === "error")
              ? " ⚠"
              : ""}
          </button>
        )}
        {["Hex", "Sent request"]
          .filter((k) => (k === "Hex" ? !!result.raw : !!result.trace))
          .map((k) => (
            <button
              key={k}
              aria-pressed={tab === k}
              onClick={() => {
                select(k);
              }}
            >
              {k}
            </button>
          ))}
        <button
          className="mini"
          onClick={() => {
            void navigator.clipboard
              .writeText(
                report && tab === "Scripts"
                  ? report.events.map((e) => e.message).join("\n")
                  : text,
              )
              .then(
                () => {
                  feedback("Copied");
                },
                () => {
                  feedback("Copy failed");
                },
              );
          }}
        >
          {copied || "Copy"}
        </button>
      </div>
      {report && tab === "Scripts" ? (
        <ReportView report={report} />
      ) : (
        <pre>{text || "No response body"}</pre>
      )}
    </section>
  );
}
