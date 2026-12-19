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
      <option value="">Select collection or folder</option>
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
      ? ["Headers", "Authorization", "Variables"]
      : ["Variables"];
  return (
    <div className="editor">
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
            {(request || item.kind === "folder") && (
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
            <label>
              Description
              <input
                maxLength={4000}
                value={item.description}
                onChange={(e) => {
                  c.edit(t, { description: e.target.value });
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
              <input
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
              <button
                className="primary"
                onClick={() => {
                  void c.send(t);
                }}
              >
                Send
              </button>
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
        stacked={!!t.result && mode === "stack"}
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
              {t.pane === "Params" && (
                <>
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
              {t.pane === "Body" && <Body d={d} change={change} />}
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
              {t.pane === "Variables" && (
                <>
                  <h3>Shared variables</h3>
                  <Rows
                    rows={s.variables}
                    variables
                    change={(variables) => {
                      settings({ variables });
                    }}
                  />
                  <p className="note">
                    Workspace members can see these values. Keep credentials in{" "}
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
          {request && t.result && (
            <ResponseView key={t.key} result={t.result} />
          )}
        </Split>
        {request && (
          <div className="execution">
            <small>
              <Icon name="server" /> Server
            </small>
            <label>
              Timeout (s)
              <input
                type="number"
                min="1"
                max="300"
                value={t.timeout || ""}
                onChange={(e) => {
                  c.patch(t, { timeout: Number(e.target.value) });
                }}
              />
            </label>
            <span role="alert">{t.failure}</span>
            {t.running && <small>Sending…</small>}
          </div>
        )}
      </Split>
    </div>
  );
}
