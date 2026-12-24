import { Template } from "./edit/Template";
import { Compare } from "./edit/Compare";
import { Code } from "./edit/Code";
import { Hex } from "./edit/Hex";
import { Description } from "./edit/Markdown";
import {
  Examples,
  Paths,
  capture,
  Documentation,
  Alternatives,
} from "./exchange/book";
import { Preview } from "./exchange/preview";
import { Scripts, ReportView, SendControls } from "./scripts";
import { OAuthPanel, Familiar } from "./oauth";
import { Modal } from "./controls";
import { desktop } from "./platform";
import { tlsPolicy } from "../../../common/api/rest";
import { Split, type Preferences } from "./split";
import type { Mode } from "./layout";
import {
  lineage,
  methods,
  type Item,
  type Entry,
  type Definition,
  type Settings,
} from "../../../common/api/rest";
import { editUrl, urlText } from "../../../common/api/prepare";
import { type Client, type Tab, pathName, children } from "./client";
import { Auth, Body, Rows, Headers, ResponseView } from "./fields";
import { Icon } from "./icons";

export function Destination({
  entries,
  item,
  value,
  change,
}: {
  entries: Entry[];
  item: Pick<Item, "id" | "kind">;
  value: string | null;
  change: (id: string | null) => void;
}) {
  const excluded = new Set(
    item.id ? [item.id, ...children(entries, item.id).map((e) => e.id)] : [],
  );
  return (
    <select
      aria-label="Destination"
      value={value ?? ""}
      onChange={(e) => {
        change(e.target.value || null);
      }}
    >
      <option value="">
        {item.kind === "environment"
          ? "Workspace"
          : "Select collection or folder"}
      </option>
      {entries
        .filter(
          (e) =>
            ["folder", "collection"].includes(e.kind) && !excluded.has(e.id),
        )
        .map((e) => (
          <option key={e.id} value={e.id}>
            {pathName(entries, e.id)}
          </option>
        ))}
    </select>
  );
}
export function Editor({
  c,
  t,
  preferences,
  mode,
}: {
  c: Client;
  t: Tab;
  preferences: Preferences;
  mode: Mode;
}) {
  const item = t.item,
    d = item.request,
    s = item.settings;
  const request = item.kind === "request",
    workspace = item.kind === "workspace",
    container = ["collection", "folder"].includes(item.kind);
  const entries = c.library.entries;
  const parents = entries.some((e) => e.id === item.parent)
    ? lineage(entries, item.parent)
    : [];
  const inherited = tlsPolicy(c.tls, parents);
  const explicit = container ? c.tls.overrides[item.id] : t.verify;
  const verify = explicit ?? inherited.verify;
  const tls = (
    <label
      className={verify ? "" : "tls-off"}
      title={
        "Inherited from " +
        inherited.source +
        (verify ? "" : ". Certificate verification disabled")
      }
    >
      TLS{" "}
      <select
        aria-label="TLS verification"
        value={String(explicit ?? "")}
        disabled={container && !item.id}
        onChange={(e) => {
          const choice = e.target.value;
          const value = choice === "" ? undefined : choice === "true";
          if (container)
            c.run(async () => {
              await c.call("/tls/" + item.id, { verify: value ?? null });
              await c.refresh();
            });
          else c.patch(t, { verify: value });
        }}
      >
        <option value="">
          Inherit · {inherited.verify ? "Verify" : "Ignore"}
        </option>
        <option value="true">Verify</option>
        <option value="false">Ignore</option>
      </select>
      {!verify && "⚠"}
    </label>
  );
  if (t.preview) return <Preview c={c} data={t.preview} />;
  if (t.example)
    return (
      <div className="editor">
        <div className="crumb">
          <b>Example · {item.name}</b>
          {t.conflict && (
            <>
              <span>Changed elsewhere. Draft preserved.</span>
              <Compare c={c} t={t} />
              <button
                onClick={() => {
                  c.run(() => c.reload(t));
                }}
              >
                Reload
              </button>
              <button
                onClick={() => {
                  c.copy(t);
                }}
              >
                Save as copy
              </button>
            </>
          )}
          <button
            className="primary save"
            disabled={t.saving || !t.modified}
            onClick={() => {
              c.requestSave(t);
            }}
          >
            Save
          </button>
        </div>
        <div className="configuration">
          <Examples t={t} c={c} />
        </div>
      </div>
    );
  if (t.historical)
    return (
      <div className="history-detail">
        <div className="line">
          <h2>History · {item.name || "Untitled"}</h2>
          {entries.some((e) => e.id === item.id) && (
            <button
              onClick={() => {
                c.run(() => c.open(item.id));
              }}
            >
              Open original
            </button>
          )}
          <button
            onClick={() => {
              c.create("request", item.parent);
              if (c.active) c.edit(c.active, { ...item, id: "", revision: 0 });
            }}
          >
            Open as new draft
          </button>
        </div>
        <p>
          {d.method} {urlText(d)}
        </p>
        <details>
          <summary>Request settings</summary>
          <Code
            label="Historical settings"
            lang="JSON"
            value={JSON.stringify(item.settings, null, 2)}
          />
        </details>
        {d.mode === "Binary" && d.payload?.source === "Hex" ? (
          <Hex value={d.payload.hex} />
        ) : (
          <Code
            label="Historical request"
            lang={
              ["Form", "Multipart", "Binary"].includes(d.mode) ? "JSON" : d.mode
            }
            value={
              d.mode === "Form"
                ? JSON.stringify(d.form, null, 2)
                : d.mode === "Multipart" || d.mode === "Binary"
                  ? JSON.stringify(d.payload ?? {}, null, 2)
                  : d.body
            }
          />
        )}
        {t.failure && <p role="alert">{t.failure}</p>}
        {t.result && <ResponseView result={t.result} />}
      </div>
    );
  const settings = (patch: Partial<Settings>) => {
    c.edit(t, { settings: { ...s, ...patch } });
  };
  const change = (patch: Partial<Definition>) => {
    c.edit(t, { request: { ...d, ...patch } });
  };
  const pane = (key: string) => {
    c.patch(t, { pane: key });
  };
  const tabs = request
    ? ["Params", "Body", "Headers", "Authorization"]
    : container
      ? ["Headers", "Authorization", "Variables", "Settings"]
      : ["Variables"];
  if (item.kind !== "environment") tabs.push("Scripts");
  if (request) tabs.push("Examples");
  if (item.kind !== "environment") tabs.push("Docs", "Swagger UI");
  return (
    <div className="editor">
      {t.filePrompt && (
        <Modal close={() => t.filePrompt?.finish(0)}>
          <h2>
            {t.filePrompt.accept === "Send original"
              ? "Review JSON comments"
              : "Review local files"}
          </h2>
          <p>{t.filePrompt.message}</p>
          <footer>
            <button onClick={() => t.filePrompt?.finish(0)}>Cancel</button>
            <button className="primary" onClick={() => t.filePrompt?.finish(1)}>
              {t.filePrompt.accept}
            </button>
            {t.filePrompt.other && (
              <button onClick={() => t.filePrompt?.finish(2)}>
                {t.filePrompt.other}
              </button>
            )}
          </footer>
        </Modal>
      )}
      {t.confirm && (
        <Modal close={() => t.confirm?.finish(false)}>
          <h2>Confirm OAuth request</h2>
          <p>{t.confirm.message}</p>
          <footer>
            <button onClick={() => t.confirm?.finish(false)}>Cancel</button>
            <button className="primary" onClick={() => t.confirm?.finish(true)}>
              Send
            </button>
          </footer>
        </Modal>
      )}
      <div className="crumb">
        {parents.length > 0 && (
          <small>{parents.map((p) => p.name).join(" / ")} /</small>
        )}
        <button
          disabled={workspace}
          className="rename"
          onClick={() => {
            c.patch(t, { editing: !t.editing });
          }}
        >
          {item.name || "New " + item.kind} {!workspace && <Icon name="edit" />}
        </button>
        {item.kind === "environment" && (
          <small className="visibility-label">
            <Icon name={item.personal ? "key" : "users"} />
            {item.personal ? "Personal" : "Shared"}
          </small>
        )}
        {t.modified && <small>Unsaved</small>}
        {!request && (
          <button
            className="primary save"
            disabled={!t.modified || t.saving}
            onClick={() => {
              c.requestSave(t);
            }}
          >
            Save
          </button>
        )}
      </div>
      {t.conflict && (
        <div className="conflict" role="alert">
          Changed or deleted elsewhere. Your draft is intact.
          <Compare t={t} c={c} />
          <button
            disabled={t.saving}
            onClick={() => {
              c.run(() => c.reload(t));
            }}
          >
            Reload
          </button>
          {!workspace && (
            <button
              disabled={t.saving}
              onClick={() => {
                c.copy(t);
              }}
            >
              Save as copy
            </button>
          )}
        </div>
      )}
      <fieldset disabled={t.saving}>
        {t.editing && !workspace && (
          <div className="metadata">
            <label>
              Name
              <input
                value={item.name}
                maxLength={150}
                onChange={(e) => {
                  c.edit(t, { name: e.target.value });
                }}
              />
            </label>
            {(request ||
              item.kind === "folder" ||
              item.kind === "environment") && (
              <label>
                Location
                <Destination
                  entries={entries}
                  item={item}
                  value={item.parent}
                  change={(parent) => {
                    c.edit(t, { parent });
                  }}
                />
              </label>
            )}
            {item.kind === "environment" && !item.id && (
              <label>
                Visibility
                <select
                  value={item.personal ? "personal" : "shared"}
                  onChange={(ev) => {
                    const next = { ...item };
                    if (ev.target.value === "personal") next.personal = true;
                    else delete next.personal;
                    c.patch(t, { item: next, modified: true });
                  }}
                >
                  <option value="shared">Shared · Workspace members</option>
                  <option value="personal">Personal · Only me</option>
                </select>
              </label>
            )}
            <label>
              Description
              <Description
                id={"description"}
                value={item.description}
                set={(description) => {
                  c.edit(t, { description });
                }}
              />
            </label>
          </div>
        )}
        {!t.editing && item.description && (
          <p className="note">{item.description}</p>
        )}
        {request && (
          <div className="command">
            <div className="address">
              <select
                aria-label="HTTP method"
                className={d.method}
                value={d.method}
                onChange={(e) => {
                  change({ method: e.target.value as Definition["method"] });
                }}
              >
                {methods.map((m) => (
                  <option className={m} key={m}>
                    {m}
                  </option>
                ))}
              </select>
              <Template
                aria-label="Request URL"
                placeholder="Enter URL"
                spellCheck={false}
                value={urlText(d)}
                onChange={(e) => {
                  change(editUrl(d, e.target.value));
                }}
              />
            </div>
            {t.running ? (
              <button onClick={() => t.running?.abort()}>Cancel</button>
            ) : (
              <SendControls c={c} t={t} />
            )}
            <button
              disabled={!t.modified}
              onClick={() => {
                c.requestSave(t);
              }}
            >
              Save
            </button>
          </div>
        )}
      </fieldset>
      <Split
        kind="footer"
        preferences={preferences}
        className="surface"
        stacked={!!(t.result || t.report) && mode === "stack"}
      >
        <Split className="panels" kind={mode} preferences={preferences}>
          <section className="configuration">
            <fieldset disabled={t.saving}>
              <div className="tabs">
                {tabs.map((key) => (
                  <button
                    key={key}
                    aria-pressed={t.pane === key}
                    onClick={() => {
                      pane(key);
                    }}
                  >
                    {key}
                  </button>
                ))}
              </div>
              <Alternatives c={c} t={t} parents={parents} />
              {(t.pane === "Docs" || t.pane === "Swagger UI") && (
                <Documentation key={t.pane} c={c} t={t} parents={parents} />
              )}
              {t.pane === "Examples" && <Examples c={c} t={t} />}
              {t.pane === "Scripts" && (
                <Scripts key={t.key} t={t} c={c} parents={parents} />
              )}
              {t.pane === "Params" && (
                <>
                  <Paths d={d} change={change} />
                  <h3>Query parameters</h3>
                  <Rows
                    rows={d.params}
                    params
                    change={(params) => {
                      change({ params });
                    }}
                  />
                </>
              )}
              {t.pane === "Body" && !s.book?.unsupportedBody && (
                <Body key={t.key} d={d} change={change} context={{ c, t }} />
              )}
              {t.pane === "Headers" && (
                <Headers
                  parents={parents}
                  item={item}
                  change={settings}
                  viewAuth={() => {
                    pane("Authorization");
                  }}
                />
              )}
              {t.pane === "Authorization" && (
                <Auth
                  collection={item.kind === "collection"}
                  parents={parents}
                  settings={s}
                  change={settings}
                />
              )}
              {t.pane === "Authorization" && (
                <OAuthPanel
                  key={t.key + (c.environment ?? "")}
                  c={c}
                  t={t}
                  parents={parents}
                  change={settings}
                />
              )}
              {t.pane === "Settings" && (
                <>
                  <h3>Personal execution settings</h3>
                  {tls}
                  <p className="note">
                    {item.id
                      ? "Inherited from " +
                        inherited.source +
                        ". Changes apply immediately to your account."
                      : "Save this item before setting an override."}
                  </p>
                  <Familiar c={c} t={t} />
                </>
              )}
              {t.pane === "Variables" && (
                <>
                  <h3>
                    {item.personal ? "Personal variables" : "Shared variables"}
                  </h3>
                  <Rows
                    rows={s.variables}
                    variables
                    change={(variables) => {
                      settings({ variables });
                    }}
                  />
                  <p className="note">
                    {item.personal
                      ? "Only you can see these values."
                      : "Workspace members can see these values."}{" "}
                    Keep credentials in{" "}
                    <button
                      className="mini"
                      onClick={() => {
                        c.show({ type: "personal" });
                      }}
                    >
                      Personal overrides
                    </button>
                    .
                  </p>
                </>
              )}
            </fieldset>
          </section>
          {request &&
            (t.result ? (
              <ResponseView
                capture={() => {
                  capture({ c, t }, true);
                }}
                key={t.key}
                client={c}
                result={t.result}
                report={t.report}
              />
            ) : t.report ? (
              <section className="response">
                <ReportView report={t.report} />
              </section>
            ) : null)}
        </Split>
        {request && (
          <div className="execution">
            <small>
              <Icon name="server" /> {desktop ? "Desktop" : "Server"}
            </small>
            <label>
              Timeout (s)
              <input
                type="number"
                min="1"
                max="3600"
                value={t.timeout || ""}
                onChange={(e) => {
                  c.patch(t, { timeout: Number(e.target.value) });
                }}
              />
            </label>
            {tls}
            {(t.alternative || t.authChoice) && (
              <small>Temporary settings active</small>
            )}
            <span role="alert">
              {t.failure ||
                (t.running
                  ? (t.progress || t.report?.phase || "Sending") + "…"
                  : "")}
            </span>
            {t.report?.verify === false && (
              <small className="tls-off">
                ⚠ Sent with TLS verification off
              </small>
            )}
          </div>
        )}
      </Split>
    </div>
  );
}
