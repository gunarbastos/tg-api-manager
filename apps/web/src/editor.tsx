import { muteWarning } from "./feedback";
import { Compare } from "./edit/Compare";
import { Code } from "./edit/Code";
import { Hex } from "./edit/Hex";
import { Description } from "./edit/Markdown";
import { Paths, capture, Documentation, Alternatives } from "./exchange/book";
import { Examples } from "./exchange/Examples";
import { openPreview } from "./exchange/openPreview";
import { rootOf } from "./exchange/publication";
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
  type Item,
  type Entry,
  type Definition,
  type Settings,
} from "../../../common/api/rest";
import { urlText } from "../../../common/api/prepare";
import {
  type Client,
  type Tab,
  pathName,
  children,
  tabLabel,
  requestPane,
} from "./client";
import {
  RequestAddress,
  Auth,
  Body,
  Rows,
  Headers,
  ResponseView,
} from "./fields";
import { CategoryPane } from "./CategoryPane";
import { Icon, PaneIcon } from "./icons";

function finishFile(button: HTMLButtonElement, t: Tab, answer: number) {
  const prompt = t.filePrompt;
  if (!prompt) return;
  if (
    prompt.optOut &&
    (answer === 1 || prompt.optOut === "warnDestination") &&
    button
      .closest("dialog")
      ?.querySelector<HTMLInputElement>('[name="mute-file-warning"]')?.checked
  )
    void muteWarning(prompt.optOut);
  prompt.finish(answer);
}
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
  const environment = c.overrideTarget(t);
  const target = entries.find((e) => e.id === environment);
  const overrideScope =
    environment === null
      ? "All environments"
      : target
        ? (target.personal ? "Personal · " : "") + pathName(entries, target.id)
        : "Unavailable environment";
  const override = (key: string) => {
    const saved = c.library.personal.some(
      (p) => p.environment === environment && p.key === key,
    );
    const inherited =
      !saved &&
      c.library.personal.some((p) => p.environment === null && p.key === key);
    const value = c.overrideDraft(t, key);
    return (
      <input
        type="password"
        className="private-cell"
        aria-label={"My override for " + key}
        autoComplete="new-password"
        spellCheck={false}
        disabled={!key.trim() || key !== key.trim()}
        maxLength={65536}
        placeholder={
          saved ? "••••••••" : inherited ? "Inherited" : "Set override"
        }
        title={
          saved
            ? "Replace saved private value"
            : inherited
              ? "Override the private value inherited from All environments"
              : environment === null
                ? "Set a private value for all environments"
                : "Set a private value for this environment"
        }
        value={value}
        onChange={(ev) => {
          c.editOverride(t, key, ev.target.value);
        }}
      />
    );
  };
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
      {container ? "Certificate verification" : "TLS"}{" "}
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
  if (t.preview) return <Preview key={t.preview.key} c={c} info={t.preview} />;
  if (t.example)
    return (
      <div className="editor" data-tab-id={t.key}>
        <div className="crumb">
          <small>{item.name} /</small>
          <b>{tabLabel(t)}</b>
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
        <div className="configuration direct-example">
          <fieldset disabled={t.saving}>
            <Examples t={t} c={c} />
          </fieldset>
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
        {t.failure && <p className="request-outcome">{t.failure}</p>}
        {t.report && <ReportView report={t.report} />}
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
    c.patch(t, { pane: key, fromPublication: false });
  };
  const root =
    request || item.kind === "collection" || item.kind === "folder"
      ? rootOf(c, item)
      : "";
  const related = c.publicationSaves(t);
  const tabs = request
    ? ["Params", "Body", "Headers", "Authorization"]
    : container
      ? ["Headers", "Authorization", "Variables", "Settings"]
      : ["Variables"];
  if (item.kind !== "environment") tabs.push("Scripts");
  if (request) tabs.push("Examples");
  if (item.kind !== "environment") tabs.push("Docs", "Swagger UI");
  return (
    <div className="editor" data-tab-id={t.key}>
      {t.filePrompt && (
        <Modal close={() => t.filePrompt?.finish(0)}>
          <h2>
            {t.filePrompt.accept === "Send original"
              ? "Review JSON comments"
              : "Review local files"}
          </h2>
          <p>{t.filePrompt.message}</p>
          {t.filePrompt.optOut && (
            <label className="check">
              <input type="checkbox" name="mute-file-warning" />
              Don’t ask again for this warning
            </label>
          )}
          <footer>
            <button onClick={() => t.filePrompt?.finish(0)}>Cancel</button>
            <button
              className="primary"
              onClick={(e) => {
                finishFile(e.currentTarget, t, 1);
              }}
            >
              {t.filePrompt.accept}
            </button>
            {t.filePrompt.other && (
              <button
                onClick={(e) => {
                  finishFile(e.currentTarget, t, 2);
                }}
              >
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
        {root && !request && item.id && (
          <button
            className="setup-api"
            title="Set up Swagger UI"
            aria-label="Set up Swagger UI"
            onClick={() => {
              c.setupSwagger(root, item.id);
            }}
          >
            <Icon name="wand" />
            <span>Set up</span>
          </button>
        )}
        {root && (
          <button
            className="preview-api"
            title="Preview Swagger UI"
            aria-label="Preview Swagger UI"
            onClick={() => {
              openPreview(
                c,
                root,
                request ? item.id || t.key : "",
                false,
                item.kind === "folder" ? item.id : root,
              );
            }}
          >
            <Icon name="swagger" />
            <span>Preview Swagger UI</span>
          </button>
        )}
        {!request && (
          <button
            className="primary save"
            disabled={
              (!t.modified && !related.length) ||
              t.saving ||
              related.some((x) => x.saving)
            }
            title={
              related.length
                ? "Save Swagger UI changes · " +
                  related.map((x) => x.item.name).join(", ")
                : undefined
            }
            onClick={() => {
              c.requestSave(t);
            }}
          >
            {related.length
              ? "Save all (" + String(related.length + Number(t.modified)) + ")"
              : "Save"}
          </button>
        )}
      </div>
      {t.conflict && (
        <div className="conflict" role="alert">
          Changed or deleted elsewhere.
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
                  <option value="shared">Shared</option>
                  <option value="personal">Personal</option>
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
            <RequestAddress
              d={d}
              change={(patch) => {
                if (
                  patch.method &&
                  !item.id &&
                  t.pane === requestPane(d.method)
                )
                  pane(requestPane(patch.method));
                change(patch);
              }}
            />
            {t.running ? (
              <button
                onClick={() => {
                  void c.cancel(t);
                }}
              >
                Cancel
              </button>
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
        stacked={!!(t.result || t.report || t.failure) && mode === "stack"}
      >
        <Split className="panels" kind={mode} preferences={preferences}>
          <section className="configuration">
            <fieldset disabled={t.saving}>
              <div className="tabs">
                {tabs.map((key) => (
                  <button
                    key={key}
                    data-pane={key}
                    aria-pressed={t.pane === key}
                    onClick={() => {
                      pane(key);
                    }}
                  >
                    <PaneIcon label={key} />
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
                <CategoryPane
                  label="Execution settings"
                  sections={[
                    {
                      name: "TLS",
                      icon: "shield",
                      content: (
                        <>
                          {tls}
                          <small>
                            {item.id
                              ? "Only me · " +
                                (explicit === undefined
                                  ? "Inherited from " + inherited.source
                                  : "Override for " + item.name)
                              : "Save this item before setting an override."}
                          </small>
                        </>
                      ),
                    },
                    {
                      name: "OAuth 2.0",
                      icon: "key",
                      content: <Familiar c={c} t={t} />,
                    },
                  ]}
                />
              )}
              {t.pane === "Variables" && (
                <>
                  <div className="variable-heading">
                    <h3>
                      {item.personal
                        ? "Personal variables"
                        : "Shared variables"}
                    </h3>
                    <button
                      className="mini"
                      onClick={() => {
                        c.show({
                          type: "personal",
                          environment: environment || null,
                        });
                      }}
                    >
                      <Icon name="key" />
                      Personal overrides
                      {item.kind !== "environment" && (
                        <span title={overrideScope}>· {overrideScope}</span>
                      )}
                    </button>
                  </div>
                  <Rows
                    personal={override}
                    rows={s.variables}
                    variables
                    change={(variables) => {
                      settings({ variables });
                    }}
                  />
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
            ) : t.report || t.failure ? (
              <section className="response">
                {t.failure && <p className="request-outcome">{t.failure}</p>}
                {t.report && <ReportView report={t.report} />}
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
            <span role="status">
              {t.running
                ? (t.progress || t.report?.phase || "Sending") + "…"
                : ""}
            </span>
          </div>
        )}
      </Split>
    </div>
  );
}
