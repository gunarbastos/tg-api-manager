import { Policy } from "./Destinations";
import { Modal } from "./controls";
import { Visualizations, visualizations } from "./visualizer";
import { inspectParts } from "../../../common/api/soap-mime";
import { inspectSoap } from "../../../common/api/soap";
import { SoapBody, startSoap } from "./SoapBody";
import { GraphqlBody } from "./GraphqlBody";
import { resultText } from "./script-results";
import { tr, labelText, formatNumber } from "./i18n";
import { account } from "./account-preferences";
import { copyText, decide } from "./feedback";
import { Template } from "./edit/Template";
import { Description } from "./edit/Markdown";
import { shortcut } from "./edit/options";
import { Code } from "./edit/Code";
import { responseLanguage } from "./edit/language";
import { ReportView } from "./scripts";
import type { Report } from "../../../common/api/scripts";
import { formatJson } from "../../../common/api/json";
import { useMemo, useState, type ReactNode } from "react";
import {
  field,
  methods,
  bodyModes,
  authModes,
  signed,
  type Field,
  type Definition,
  type Settings,
  type Item,
  type Entry,
  type Result,
} from "../../../common/api/rest";
import {
  effective,
  editUrl,
  urlText,
  soapHeaders,
} from "../../../common/api/prepare";
import { Icon, PaneIcon } from "./icons";

export function Rows({
  reorder = false,
  rows,
  change,
  params = false,
  variables = false,
  destinations = [],
  savedVariables = [],
  personalEnvironment = false,
  personal,
}: {
  reorder?: boolean;
  rows: Field[];
  change: (rows: Field[]) => void;
  params?: boolean;
  variables?: boolean;
  destinations?: import("../../../common/api/rest").DestinationList[];
  savedVariables?: Field[];
  personalEnvironment?: boolean;
  personal?: (key: string) => ReactNode;
}) {
  const [policy, configure] = useState<number | null>(null);
  const [revealed, reveal] = useState<string | null>(null);
  function secureInput(row: Field) {
    const saved = savedVariables.find((v) =>
      v.secureId ? v.secureId === row.secureId : v.key === row.key,
    );
    const changed = !!row.value && saved?.value !== row.value;
    const state = row.value
      ? changed
        ? tr("New value")
        : tr("Saved")
      : saved?.value
        ? tr("Clear on save")
        : tr("Empty");
    return {
      "aria-description": state,
      title: state,
      "data-new-value": changed || undefined,
      placeholder: state,
    };
  }
  const update = (i: number, patch: Partial<Field>) => {
    change(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  };
  return (
    <>
      <div className="pairs" data-personal-column={personal ? true : undefined}>
        <div className="pair heading">
          <span />
          <span>{tr("Key")}</span>
          <span>{tr("Value")}</span>
          <span>{tr("Description")}</span>
          {personal && <span>{tr("My override")}</span>}
          <span />
        </div>
        {rows.map((r, i) => (
          <div key={i} className={"pair" + (!r.enabled ? " muted" : "")}>
            <input
              aria-label={tr("Enabled") + " " + String(i + 1)}
              type="checkbox"
              checked={r.enabled}
              onChange={(e) => {
                update(i, { enabled: e.target.checked });
              }}
            />
            <input
              data-key-row={i}
              aria-label={tr("Key") + " " + String(i + 1)}
              placeholder={tr("Key")}
              value={r.key}
              onChange={(e) => {
                update(i, { key: e.target.value });
              }}
            />
            {r.suppress ? (
              <small>{tr("Suppressed")}</small>
            ) : (
              <div className="value-cell">
                {variables && (
                  <button
                    className="icon secure-toggle"
                    aria-pressed={!!r.secure}
                    aria-label={tr("Secure") + " " + String(i + 1)}
                    title={tr("Secure")}
                    onClick={() => {
                      void (async () => {
                        if (
                          r.secure &&
                          account.warnPlaintext &&
                          !(await decide({
                            title: tr("Convert to regular variable?"),
                            message: personalEnvironment
                              ? tr(
                                  "This personal environment stays encrypted. Publishing a regular value will store the shared copy in plaintext.",
                                )
                              : tr(
                                  "Saving will store this value in plaintext.",
                                ),
                            accept: tr("Convert"),
                            optOut: "warnPlaintext",
                          }))
                        )
                          return;
                        reveal(null);
                        const changed = {
                          ...r,
                          secure: !r.secure,
                          secureId: r.secureId ?? crypto.randomUUID(),
                        };
                        if (r.secure) {
                          delete changed.vaultSource;
                          if (changed.valueType === "secret")
                            changed.valueType = "default";
                          delete changed.familiar;
                          delete changed.destinationList;
                        }
                        change(rows.map((v, j) => (i === j ? changed : v)));
                      })();
                    }}
                  >
                    <Icon name="shield" />
                  </button>
                )}
                {variables && r.secure ? (
                  <>
                    <button
                      type="button"
                      className="icon"
                      title={tr("Destinations")}
                      aria-label={tr("Destinations") + " " + r.key}
                      onClick={() => {
                        configure(i);
                      }}
                    >
                      <Icon name="globe" />
                    </button>
                    {policy === i && (
                      <Modal
                        close={() => {
                          configure(null);
                        }}
                      >
                        <h2>
                          {tr("Secure")} · {r.key}
                        </h2>
                        <Policy
                          lists={destinations}
                          value={r}
                          change={(next) => {
                            change(rows.map((v, j) => (i === j ? next : v)));
                          }}
                        />
                        <footer>
                          <button
                            type="button"
                            onClick={() => {
                              configure(null);
                            }}
                          >
                            {tr("Done")}
                          </button>
                        </footer>
                      </Modal>
                    )}
                    <input
                      type={revealed === r.secureId ? "text" : "password"}
                      aria-label={tr("Value") + " " + String(i + 1)}
                      autoComplete="new-password"
                      spellCheck={false}
                      maxLength={65536}
                      {...secureInput(r)}
                      value={r.value}
                      onChange={(e) => {
                        update(i, { value: e.target.value });
                      }}
                    />
                    <button
                      className="icon"
                      title={
                        revealed === r.secureId ? tr("Hide") : tr("Reveal")
                      }
                      aria-label={
                        (revealed === r.secureId ? tr("Hide") : tr("Reveal")) +
                        " " +
                        String(i + 1)
                      }
                      onClick={() => {
                        reveal(
                          revealed === r.secureId ? null : (r.secureId ?? null),
                        );
                      }}
                    >
                      <Icon name={revealed === r.secureId ? "eyeOff" : "eye"} />
                    </button>
                  </>
                ) : (
                  <Template
                    aria-label={tr("Value") + " " + String(i + 1)}
                    placeholder={r.bare ? tr("Bare flag") : tr("Value")}
                    value={r.value}
                    onChange={(e) => {
                      update(i, {
                        value: e.target.value,
                        ...(params ? { bare: false } : {}),
                      });
                    }}
                  />
                )}
                {params && !r.value && (
                  <button
                    className="mini"
                    title={tr("Toggle bare flag or empty value")}
                    onClick={() => {
                      update(i, { bare: !r.bare });
                    }}
                  >
                    {r.bare ? tr("flag") : "="}
                  </button>
                )}
              </div>
            )}
            <Description
              id={"row" + String(i)}
              value={r.description}
              set={(description) => {
                update(i, { description });
              }}
            />
            {personal?.(r.key)}
            <button
              className="icon"
              title={
                reorder
                  ? tr("Remove row · Alt+Up or Alt+Down to move")
                  : undefined
              }
              onKeyDown={(e) => {
                const action = shortcut(e.nativeEvent, "Row");
                if (reorder && (action === "Row up" || action === "Row down")) {
                  e.preventDefault();
                  const next = [...rows];
                  next.splice(i, 1);
                  next.splice(
                    Math.max(0, i + (action === "Row up" ? -1 : 1)),
                    0,
                    r,
                  );
                  change(next);
                }
              }}
              aria-label={tr("Remove row") + " " + String(i + 1)}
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
          <Icon name="add" />
          {" " + tr("Add") + " "}
          {variables ? tr("variable") : tr("row")}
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
  const automatic = soapHeaders(d, (key) =>
    [...parents, item].some((x) =>
      x.settings.headers.some((h) => h.enabled && h.key.toLowerCase() === key),
    ),
  ).map(([key, value]) => ({ row: field(key, value), source: "SOAP" }));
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
      <h3>{tr("Effective headers")}</h3>
      <div className="pairs">
        <div className="effective heading">
          <span>{tr("Key")}</span>
          <span>{tr("Value")}</span>
          <span>{tr("Source")}</span>
          <span />
        </div>
        {[...headers, ...automatic]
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
                        ...[...inherited, ...automatic]
                          .filter(
                            (h) =>
                              h.row.key.toLowerCase() === row.key.toLowerCase(),
                          )
                          .map((h) => h.row),
                      ]);
                    }}
                  >
                    {tr("Override")}
                  </button>
                  <button
                    className="mini"
                    onClick={() => {
                      set([...local, { ...field(row.key), suppress: true }]);
                    }}
                  >
                    {tr("Suppress")}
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
                    (payload.custom
                      ? payload.boundary
                      : tr("(generated on Send)"))}
              </code>
              <small>{tr("Body")}</small>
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
                {tr("Override")}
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
            <small>
              {auth?.source}
              {" " + tr("· Auth")}
            </small>
            <button className="mini" onClick={viewAuth}>
              {tr("View auth")}
            </button>
          </div>
        )}
      </div>
      <h3>{tr("Local headers")}</h3>
      <Rows rows={local} change={set} />
    </>
  );
}
import { SignedEditor, authDefaults, type AuthContext } from "./SignedEditor";
export function Auth({
  context,
  settings,
  parents,
  change,
  collection,
}: {
  settings: Settings;
  parents: Entry[];
  change: (s: Partial<Settings>) => void;
  collection: boolean;
  context?: AuthContext;
}) {
  const a = settings.auth;
  const inherited = effective(parents).auth;
  const patch = (values: Partial<typeof a>) => {
    change({ auth: { ...a, ...values } });
  };
  return (
    <div className="narrow">
      <label>
        {tr("Auth type")}
        <select
          value={a.mode}
          onChange={(e) => {
            patch({
              mode: e.target.value as typeof a.mode,
              key: "",
              value: signed(e.target.value) ? authDefaults(e.target.value) : "",
              query: false,
            });
          }}
        >
          {authModes
            .filter((m) => !collection || m !== "Inherit")
            .map((mode) => (
              <option key={mode} value={mode}>
                {labelText(mode)}
              </option>
            ))}
        </select>
      </label>
      {a.mode === "Inherit" && (
        <p className="note">
          {inherited
            ? inherited.config.mode + " " + tr("from") + " " + inherited.source
            : tr("No authentication inherited.")}
        </p>
      )}
      {a.mode === "API key" && (
        <label>
          {tr("Add to")}
          <select
            value={a.query ? "Query" : "Header"}
            onChange={(e) => {
              patch({ query: e.target.value === "Query" });
            }}
          >
            <option value="Header">{tr("Header")}</option>
            <option value="Query">{tr("Query")}</option>
          </select>
        </label>
      )}
      {(a.mode === "Basic" || a.mode === "API key") && (
        <label>
          {a.mode === "Basic" ? tr("Username") : tr("Key")}
          <Template
            value={a.key}
            onChange={(e) => {
              patch({ key: e.target.value });
            }}
          />
        </label>
      )}
      {signed(a.mode) && (
        <SignedEditor
          mode={a.mode}
          value={a.value}
          context={context}
          set={(value) => {
            patch({ value });
          }}
        />
      )}
      {!signed(a.mode) &&
        a.mode !== "OAuth 2.0" &&
        a.mode !== "Inherit" &&
        a.mode !== "No Auth" && (
          <>
            <label>
              {a.mode === "Basic"
                ? tr("Password")
                : a.mode === "API key"
                  ? tr("Value")
                  : tr("Token")}
              <Template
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
          </>
        )}
    </div>
  );
}
import { PayloadEditor } from "./payload";
import type { Client, Tab } from "./client";
import { Hex, fromBase64 } from "./edit/Hex";
import { download } from "./files";
import { emptyPayload } from "../../../common/api/payload";
export function RequestAddress({
  d,
  change,
  example = false,
}: {
  d: Definition;
  change: (patch: Partial<Definition>) => void;
  example?: boolean;
}) {
  return (
    <div className="address">
      <select
        aria-label={example ? tr("Example method") : tr("HTTP method")}
        className={d.method}
        value={d.method}
        onChange={(e) => {
          const method = e.target.value as Definition["method"];
          change({ method });
        }}
      >
        {methods.map((m) => (
          <option className={m} key={m} value={m}>
            {m}
          </option>
        ))}
      </select>
      <Template
        aria-label={example ? tr("Example URL") : tr("Request URL")}
        placeholder={tr("Enter URL")}
        spellCheck={false}
        value={urlText(d)}
        onChange={(e) => {
          change(editUrl(d, e.target.value));
        }}
      />
    </div>
  );
}
export function Body({
  editorId = "request",
  context,
  d,
  change,
}: {
  editorId?: string;
  context?: { c: Client; t: Tab };
  d: Definition;
  change: (d: Partial<Definition>) => void;
}) {
  return (
    <>
      <div className="line body-mode">
        <select
          aria-label={tr("Body type")}
          value={d.mode}
          onChange={(e) => {
            const mode = e.target.value as Definition["mode"];
            change({
              mode,
              ...(mode === "SOAP"
                ? startSoap(d, !!context && !context.t.item.id)
                : {}),
              ...(mode === "JSON" &&
              d.stripComments === undefined &&
              (!context?.t.item.id || d.mode !== "JSON")
                ? { stripComments: true }
                : {}),
              ...(!d.payload && ["Multipart", "Binary"].includes(mode)
                ? { payload: emptyPayload() }
                : {}),
            });
          }}
        >
          {bodyModes
            .filter((mode) => (mode === "SOAP") === (d.mode === "SOAP"))
            .map((mode) => (
              <option key={mode} value={mode}>
                {mode === "Multipart"
                  ? "multipart/form-data"
                  : mode === "Form"
                    ? "x-www-form-urlencoded"
                    : labelText(mode)}
              </option>
            ))}
        </select>
        {d.mode === "JSON" && (
          <label className="check">
            <input
              type="checkbox"
              checked={d.stripComments === true}
              onChange={(e) => {
                change({ stripComments: e.target.checked });
              }}
            />
            {tr("Strip JSON comments before sending")}
          </label>
        )}
      </div>
      {d.mode === "Multipart" || d.mode === "Binary" ? (
        <PayloadEditor
          editorId={editorId}
          d={d}
          change={change}
          context={context}
        />
      ) : d.mode === "SOAP" ? (
        <SoapBody d={d} change={change} id={editorId} />
      ) : d.mode === "GraphQL" ? (
        <GraphqlBody
          body={d.body}
          change={(body) => {
            change({ body });
          }}
          id={editorId}
        />
      ) : d.mode === "None" ? (
        <p className="note">{tr("This request has no active body.")}</p>
      ) : d.mode === "Form" ? (
        <Rows
          rows={d.form}
          change={(form) => {
            change({ form });
          }}
        />
      ) : (
        <Code
          label={tr("Request body")}
          id={editorId}
          value={d.body}
          set={(body) => {
            change({ body });
          }}
          lang={d.mode === "Text" ? "Text" : d.mode}
          strip={!!d.stripComments}
          template
        />
      )}
    </>
  );
}
export function ResponseView({
  client,
  result: masked,
  capture,
  report,
}: {
  client?: Client;
  result: Result;
  capture?: (response: Result) => void;
  report?: Report | undefined;
}) {
  const [reveal, toggle] = useState<{ id: Result; on: boolean }>();
  const show =
    !!masked.inspection &&
    (reveal?.id === masked ? reveal.on : account.showSecrets);
  const result = useMemo(
    () => (show ? { ...masked, ...masked.inspection, unmasked: true } : masked),
    [masked, show],
  );
  const parts = useMemo(
    () =>
      result.soapRequest && !result.truncated && !result.incomplete
        ? inspectParts(result)
        : undefined,
    [result],
  );
  const soap = useMemo(() => {
    if (!result.soapRequest || result.truncated || result.incomplete) return;
    try {
      return inspectSoap(parts?.body ?? result.body);
    } catch {
      return null;
    }
  }, [result, parts]);
  const sent = result.soapRequest ? result.trace?.at(-1)?.preview : undefined;
  const language = useMemo(
    () =>
      soap
        ? "XML"
        : responseLanguage(
            result.headers.find(
              ([k]) => k.toLowerCase() === "content-type",
            )?.[1] ?? "",
            result.body,
            result.raw !== undefined,
          ),
    [result, soap],
  );
  const views = visualizations(report);
  const [choice, select] = useState<{ result: Result; tab: string }>();
  const tab =
    choice?.result === masked
      ? choice.tab
      : language || account.response === "Formatted"
        ? "Body"
        : "Raw";

  const hex = tab === "Hex" || (tab === "Body" && language === "Hex");
  const text = useMemo(
    () =>
      tab === "Sent envelope"
        ? (sent ?? "")
        : tab === "SOAP attachments"
          ? JSON.stringify(parts?.attachments, null, 2)
          : tab === "Body" && parts
            ? parts.body
            : tab === "SOAP diagnostics"
              ? (result.soapDiagnostics?.join("\n") ?? "")
              : tab === "SOAP Fault"
                ? JSON.stringify(soap?.fault, null, 2)
                : tab === "Sent request"
                  ? JSON.stringify(result.trace, null, 2)
                  : hex && result.raw
                    ? fromBase64(result.raw)
                    : tab === "Headers"
                      ? result.headers.map(([k, v]) => k + ": " + v).join("\n")
                      : tab === "Body" && (language === "JSON" || !language)
                        ? (formatJson(result.body) ?? result.body)
                        : result.body,
    [tab, result, language, hex, sent, soap, parts],
  );
  return (
    <section className="response">
      <div className="response-summary">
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
          {soap?.fault && (
            <span className="bad">
              {" · " + tr("SOAP Fault") + " " + soap.fault.code}
            </span>
          )}
          {result.authentication && (
            <span>{" · " + result.authentication}</span>
          )}
          {report?.verdict && (
            <span title={report.verdict.reason}>
              {" "}
              ·{" "}
              {report.verdict.status === "success"
                ? tr("Success")
                : tr("Failure")}
            </span>
          )}
        </b>
        <small>
          {result.decoding === "failed"
            ? tr("Could not decode preview. Original bytes retained.") + " "
            : ""}
          {formatNumber(result.elapsed)}
          {" " + tr("ms ·") + " "}
          {formatNumber(result.bytes)} B{" "}
          {result.incomplete
            ? " " + tr("· Incomplete (limit exceeded)")
            : result.truncated
              ? " " + tr("· Preview only")
              : ""}
        </small>
        <span className="pane-actions">
          {masked.inspection && (
            <button
              className="mini"
              aria-pressed={show}
              onClick={() => {
                toggle({ id: masked, on: !show });
              }}
            >
              {tr(show ? "Hide" : "Reveal")}
            </button>
          )}
          {client && result.download && (
            <button
              className="mini"
              onClick={() => {
                client.run(() => download(client, result));
              }}
            >
              <Icon name="import" />
              {" " + tr("Download")}
            </button>
          )}
          {capture && (
            <button
              className="mini"
              onClick={() => {
                capture(result);
              }}
            >
              <Icon name="bookmark" />
              {" " + tr("Save as example")}
            </button>
          )}
        </span>
      </div>
      <div className="tabs">
        {[
          "Body",
          ...(soap?.fault ? ["SOAP Fault"] : []),
          ...(parts?.attachments.length ? ["SOAP attachments"] : []),
          ...(result.soapDiagnostics?.length ? ["SOAP diagnostics"] : []),
          "Raw",
          "Headers",
          ...(sent !== undefined ? ["Sent envelope"] : []),
        ].map((label) => (
          <button
            key={label}
            aria-pressed={tab === label}
            onClick={() => {
              select({ result: masked, tab: label });
            }}
          >
            <PaneIcon label={label} />
            {labelText(label)}
          </button>
        ))}
        {report && (
          <button
            aria-pressed={tab === "Scripts"}
            onClick={() => {
              select({ result: masked, tab: "Scripts" });
            }}
          >
            <PaneIcon label="Results" />
            {tr("Results")}
            {report.verdict?.status === "failure" ||
            report.events.some((e) => e.kind === "fail" || e.kind === "error")
              ? " ⚠"
              : ""}
          </button>
        )}
        {views.length > 0 && (
          <button
            aria-pressed={tab === "Visualize"}
            onClick={() => {
              select({ result: masked, tab: "Visualize" });
            }}
          >
            {tr("Visualize")}
          </button>
        )}
        {["Hex", "Sent request"]
          .filter((k) => (k === "Hex" ? !!result.raw : !!result.trace))
          .map((k) => (
            <button
              key={k}
              aria-pressed={tab === k}
              onClick={() => {
                select({ result: masked, tab: k });
              }}
            >
              <PaneIcon label={k} />
              {labelText(k)}
            </button>
          ))}
        <span className="pane-actions">
          <button
            className="mini"
            title={tr("Copy displayed content")}
            onClick={() => {
              void copyText(
                tab === "Visualize"
                  ? views.map((v) => resultText(v.view)).join("\n")
                  : report && tab === "Scripts"
                    ? report.events
                        .map((e) =>
                          e.result
                            ? e.message + "\n" + resultText(e.result)
                            : e.message,
                        )
                        .join("\n")
                    : text,
              );
            }}
          >
            <Icon name="copy" />
            {result.truncated ? tr("Copy preview") : tr("Copy")}
          </button>
          {tab === "Body" && language !== "Hex" && (
            <button
              className="mini"
              title={tr("Copy the original response text")}
              onClick={() => void copyText(result.body)}
            >
              <Icon name="copyRaw" />
              {tr("Copy raw")}
              {result.truncated ? " " + tr("preview") : ""}
            </button>
          )}
        </span>
      </div>
      {soap === null && result.body && (
        <small>{tr("No readable SOAP envelope in this response.")}</small>
      )}
      {tab === "Visualize" ? (
        <Visualizations entries={views} />
      ) : report && tab === "Scripts" ? (
        <ReportView report={report} />
      ) : hex && result.raw ? (
        <Hex key={tab} value={text} />
      ) : (
        <Code
          key={tab}
          label={tr("Response") + " " + tab}
          value={text}
          lang={
            tab === "Headers"
              ? "HTTP"
              : tab === "Sent envelope"
                ? "XML"
                : tab === "Sent request" || tab === "SOAP Fault"
                  ? "JSON"
                  : hex
                    ? "Hex"
                    : tab === "Raw"
                      ? "Text"
                      : (language ?? "Text")
          }
        />
      )}
    </section>
  );
}
