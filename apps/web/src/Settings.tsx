import { readPolicy, savePolicy, VisualizationSettings } from "./visualizer";
import { Fragment } from "react";
import { Destinations } from "./Destinations";
import { Packages } from "./Packages";
import { Connections } from "./Connections";
import { applyLanguages, optionText, labelText, tr } from "./i18n";
import type { McpDraft } from "./mcp/panel";
import type { RefObject } from "react";
import { Overrides, type ResetTLS } from "./Overrides";
import type { Workspace } from "../../../common/api/workspaces";
import { choices, type WarningKey } from "../../../common/api/preferences";
import {
  account,
  accountValues,
  preferenceChanges,
} from "./account-preferences";
import { resetLayout } from "./split";
import { paint, SkinGrid, skinNames } from "./SkinPicker";
import { useLayoutEffect, useEffect, useState, useRef } from "react";
import { domains } from "./edit/remote";
import { invalid, problem, readFeedback, saveFeedback } from "./feedback";
import { Preferences } from "./edit/Preferences";
import { configure, readOptions, type StorageOptions } from "./edit/options";
import { api, errorMessage } from "./api";
import { desktop, local, platform, preferences, profiles } from "./platform";
import { Icon } from "./icons";
import { Modal } from "./controls";
import "./settings.less";

const categories = {
  General: "sliders",
  Warnings: "warning",
  Keybinds: "keyboard",
  Editor: "code",
  Security: "shield",
  MCP: "terminal",
  "My overrides": "layers",
  Packages: "box",
  Destinations: "globe",
  "Database Connections": "database",
} as const;
type Category = keyof typeof categories;

const warningLabels: Record<WarningKey, string> = {
  warnTranslation: "Script translation limitations",
  warnCancel: "Cancelling a request that may change data",
  warnAuthorization: "Clearing an OAuth authorization when saving credentials",
  warnFileChange: "Sending a file that has changed since approval",
  warnDestination: "Sending a file to a different destination",
  warnExample: "Overwriting a saved example",
  warnPlaintext: "Converting a secure variable to regular storage",
  warnPublish: "Publishing a personal environment to the workspace",
  warnSharedAuth: "Replacing shared authorization",
  warnDiscard: "Discarding unsaved changes",
};
export function Settings({
  mcp,
  draft,
  setTarget,
  close,
  skin,
  setSkin,
  workspaces,
  initialWorkspace,
}: {
  mcp: boolean;
  draft: RefObject<McpDraft | null>;
  setTarget: (target: HTMLDivElement | null) => void;
  workspaces: Workspace[];
  initialWorkspace: string | undefined;
  close: () => void;
  skin: string;
  setSkin: (id: string) => void;
}) {
  const [resets, setResets] = useState<ResetTLS[]>([]);
  const original = useRef({ ...account });
  const [prefs, setPrefs] = useState({ ...account });
  const [preview, changeSkin] = useState(skin);
  const [scheme, setScheme] = useState("all");
  const [reset, setReset] = useState(false);
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => {
    paint(preview);
    return () => {
      paint(skin);
    };
  }, [preview, skin]);
  const [category, choose] = useState<Category>(mcp ? "MCP" : "General");
  const [query, filter] = useState("");
  const pane = useRef<HTMLFieldSetElement>(null);
  const search = query.trim().toLowerCase();
  function show(group: Category, terms: string) {
    if (!search) return category === group;
    const text = (
      group +
      " " +
      labelText(group) +
      " " +
      terms +
      " " +
      labelText(terms) +
      " " +
      terms
        .split(" ")
        .map((w) => labelText(w.charAt(0).toUpperCase() + w.slice(1)))
        .join(" ")
    ).toLowerCase();
    return search.split(/\s+/).every((word) => text.includes(word));
  }
  function navigate(group: Category) {
    choose(group);
    filter("");
  }
  useEffect(() => {
    pane.current?.scrollTo(0, 0);
  }, [category, search]);
  const [policy, setPolicy] = useState(readPolicy);
  const [p, update] = useState({ ...preferences });
  const [notices, setNotices] = useState(readFeedback);
  const initial = useRef<{
    verify: boolean;
    scriptTimeout: number;
    scriptMemory: number;
    scriptConcurrency: number;
    editor: StorageOptions;
  } | null>(null);
  const [editPrefs, changePrefs] = useState<StorageOptions>({});
  const [memory, setMemory] = useState(54),
    [concurrency, setConcurrency] = useState(3);
  const [seconds, setSeconds] = useState(5);
  const [verify, setVerify] = useState<boolean>();
  const [choice, select] = useState<string | undefined>(
    desktop ? undefined : "",
  );
  useEffect(() => {
    void api<{
      verify: boolean;
      scriptTimeout?: number;
      scriptMemory?: number;
      scriptConcurrency?: number;
      editor?: unknown;
      preferences?: unknown;
    }>("/settings")
      .then((v) => {
        original.current = accountValues(v.preferences);
        Object.assign(account, original.current);
        applyLanguages(account);
        setPrefs(original.current);
        initial.current = {
          verify: v.verify,
          scriptTimeout: v.scriptTimeout ?? 5,
          scriptMemory: v.scriptMemory ?? 54,
          scriptConcurrency: v.scriptConcurrency ?? 3,
          editor: readOptions(v.editor),
        };
        changePrefs(initial.current.editor);
        setVerify(initial.current.verify);
        setSeconds(initial.current.scriptTimeout);
        setMemory(initial.current.scriptMemory);
        setConcurrency(initial.current.scriptConcurrency);
      })
      .catch((e: unknown) => {
        problem(errorMessage(e));
      });
    if (desktop)
      void profiles()
        .then((v) => {
          select(v.choice);
        })
        .catch((e: unknown) => {
          problem(errorMessage(e));
        });
  }, []);
  async function save() {
    try {
      const saved = initial.current;
      if (busy || !saved || verify === undefined || choice === undefined)
        return;
      // A draft can be invalid in a different category or outside the filter.
      const bad =
        pane.current?.querySelector<HTMLInputElement>("input:invalid");
      if (bad) {
        if (bad.closest(".mcp-panel")) {
          navigate("MCP");
          draft.current?.reveal();
        } else
          navigate(
            bad.closest('[data-category="Editor"]') ? "Editor" : "General",
          );
        requestAnimationFrame(() => {
          bad.reportValidity();
        });
        return;
      }
      for (const key of ["allow", "block"] as const)
        if (!domains(notices[key])) {
          navigate("Security");
          invalid(
            tr("Enter domain names without URLs or paths."),
            "#domains-" + key,
          );
          return;
        }
      if (policy.mode === "Selected domains" && !domains(policy.hosts)) {
        navigate("Security");
        problem(tr("Invalid visualization domains."));
        return;
      }
      const applyAccess = await draft.current?.prepare();
      if (applyAccess === false) {
        navigate("MCP");
        return;
      }
      setBusy(true);
      const changes = preferenceChanges(original.current, prefs);
      await api("/settings", {
        preferences: changes,
        ...(preview !== skin ? { skin: preview } : {}),
        ...(verify !== saved.verify ? { verify } : {}),
        ...(memory !== saved.scriptMemory ? { scriptMemory: memory } : {}),
        ...(concurrency !== saved.scriptConcurrency
          ? { scriptConcurrency: concurrency }
          : {}),
        ...(seconds !== saved.scriptTimeout ? { scriptTimeout: seconds } : {}),
        ...(editPrefs !== saved.editor ? { editor: editPrefs } : {}),
      });
      Object.assign(account, changes);
      applyLanguages(account);
      original.current = prefs;
      initial.current = {
        verify,
        scriptTimeout: seconds,
        scriptMemory: memory,
        scriptConcurrency: concurrency,
        editor: editPrefs,
      };
      configure(editPrefs);
      setSkin(preview);
      for (const { workspace, id } of resets)
        await api("/workspaces/" + workspace + "/rest/tls/" + id, {
          verify: null,
        });
      if (reset) await resetLayout();
      if (
        JSON.stringify(notices) !== JSON.stringify(readFeedback()) &&
        !saveFeedback(notices)
      )
        return;
      if (desktop) {
        await profiles("choice", { choice });
        if (platform.access) await local("settings", p);
        Object.assign(preferences, p);
      }
      if (JSON.stringify(policy) !== JSON.stringify(readPolicy()))
        await savePolicy(policy);
      applyAccess?.();
      close();
    } catch (e) {
      problem(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  const selectOption = (key: keyof typeof choices, title: string) => (
    <label
      className="setting-row"
      hidden={
        !show(
          "General",
          labelText(title) +
            " " +
            title +
            " " +
            choices[key].map(optionText).join(" ") +
            " " +
            (key.endsWith("Tab") ? "starting tabs" : ""),
        )
      }
    >
      {labelText(title)}
      <select
        name={key}
        value={prefs[key]}
        onChange={(e) => {
          setPrefs({ ...prefs, [key]: e.target.value });
        }}
      >
        {choices[key].map((x) => (
          <option key={x} value={x}>
            {optionText(x)}
          </option>
        ))}
      </select>
    </label>
  );
  const toggle = (
    key: "restore" | "recovery" | "preserve" | "history",
    title: string,
  ) => (
    <label className="check">
      <input
        type="checkbox"
        checked={p[key]}
        onChange={(e) => {
          update({ ...p, [key]: e.target.checked });
        }}
      />
      {labelText(title)}
    </label>
  );
  return (
    <Modal
      close={() => {
        if (!busy) close();
      }}
    >
      <div className="settings">
        <div className="settings-top">
          <h2>{tr("Settings")}</h2>
          <div className="settings-search">
            <Icon name="search" />
            <input
              type="search"
              autoFocus
              aria-label={tr("Search settings")}
              placeholder={tr("Search settings")}
              value={query}
              onChange={(e) => {
                filter(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.preventDefault();
              }}
            />
          </div>
        </div>
        <nav aria-label={tr("Settings categories")}>
          {(Object.keys(categories) as Category[])
            .filter((name) => name !== "MCP" || desktop)
            .map((name) => (
              <Fragment key={name}>
                {name === "Packages" && <small>{tr("Workspace")}</small>}
                <button
                  type="button"
                  aria-current={
                    !search && category === name ? "page" : undefined
                  }
                  onClick={() => {
                    navigate(name);
                  }}
                >
                  <Icon name={categories[name]} />
                  {labelText(name)}
                </button>
              </Fragment>
            ))}
        </nav>
        <fieldset
          className="settings-pane"
          ref={pane}
          disabled={busy || verify === undefined || choice === undefined}
        >
          <div data-category="General">
            <h2>{tr("General")}</h2>
            <section className="filtered">
              <h3>
                {tr("Language")} <small>{tr("Account")}</small>
              </h3>
              {selectOption("applicationLanguage", tr("Application language"))}
              {selectOption(
                "scriptingLanguage",
                tr("Scripting reference language"),
              )}
            </section>
            <section
              className="skin-options"
              hidden={
                !show(
                  "General",
                  "app skin theme appearance light dark " + skinNames,
                )
              }
            >
              <SkinGrid
                current={preview}
                filter={scheme}
                setFilter={setScheme}
                setPreview={changeSkin}
              />
            </section>
            <section className="filtered">
              <h3>
                {tr("Requests") + " "}
                <small>{tr("Account")}</small>
              </h3>
              <label
                className="setting-row"
                hidden={
                  !show(
                    "General",
                    tr("New request timeout (s)") +
                      " new request timeout seconds http",
                  )
                }
              >
                {tr("New request timeout (s)")}
                <input
                  type="number"
                  required
                  min={1}
                  max={3600}
                  value={prefs.timeout || ""}
                  onChange={(e) => {
                    setPrefs({ ...prefs, timeout: Number(e.target.value) });
                  }}
                />
              </label>
              <label
                className="setting-row"
                hidden={
                  !show(
                    "General",
                    tr("Script timeout per phase (s)") +
                      " script timeout per phase seconds execution",
                  )
                }
              >
                {tr("Script timeout per phase (s)")}
                <input
                  type="number"
                  min="1"
                  max="3600"
                  required
                  value={seconds || ""}
                  onChange={(e) => {
                    setSeconds(Number(e.target.value));
                  }}
                />
              </label>
              <label
                className="setting-row"
                hidden={!show("General", tr("Script memory (MiB)"))}
              >
                {tr("Script memory (MiB)")}
                <input
                  type="number"
                  required
                  min={8}
                  max={54}
                  value={memory || ""}
                  onChange={(e) => {
                    setMemory(Number(e.target.value));
                  }}
                />
              </label>
              <label
                className="setting-row"
                hidden={!show("General", tr("Concurrent requests per script"))}
              >
                {tr("Concurrent requests per script")}
                <input
                  type="number"
                  required
                  min={1}
                  max={5}
                  value={concurrency || ""}
                  onChange={(e) => {
                    setConcurrency(Number(e.target.value));
                  }}
                />
              </label>
            </section>
            <section className="filtered">
              <h3>
                {tr("Starting tabs") + " "}
                <small>{tr("Account")}</small>
              </h3>
              {selectOption("getTab", "GET and DELETE")}
              {selectOption("otherTab", "Other request methods")}
              {selectOption("containerTab", "Collections and folders")}
            </section>
            <section className="filtered">
              <h3>
                {tr("Responses") + " "}
                <small>{tr("Account")}</small>
              </h3>
              {selectOption(
                "response",
                "Response fallback for unknown content",
              )}
            </section>
            <section className="filtered">
              <h3>
                {tr("Import and export") + " "}
                <small>{tr("Account")}</small>
              </h3>
              {selectOption("format", "Default export format")}
              {selectOption("grouping", "Group OpenAPI imports by")}
            </section>
            <section
              hidden={
                !show(
                  "General",
                  "reset workspace layout sidebar split panes dividers",
                )
              }
            >
              <h3>
                {tr("Workspace layout")}{" "}
                <small>
                  {desktop ? tr("This device") : tr("This browser")}
                </small>
              </h3>
              <button
                type="button"
                onClick={() => {
                  setReset(!reset);
                }}
              >
                {reset ? tr("Undo layout reset") : tr("Reset layout")}
              </button>
            </section>
            {desktop && (
              <>
                <section
                  hidden={
                    !show(
                      "General",
                      "desktop open another server ask every time this window new window",
                    )
                  }
                >
                  <h3>
                    {tr("Server windows") + " "}
                    <small>{tr("Desktop")}</small>
                  </h3>
                  <label>
                    {tr("Open another server")}{" "}
                    <select
                      value={choice}
                      onChange={(e) => {
                        select(e.target.value);
                      }}
                    >
                      <option value="">{tr("Ask every time")}</option>
                      <option value="current">{tr("This window")}</option>
                      <option value="new">{tr("New window")}</option>
                    </select>
                  </label>
                </section>
                <fieldset disabled={!platform.access}>
                  <section
                    hidden={
                      !show(
                        "General",
                        "desktop session reopen previous tabs recover drafts after an unexpected shutdown preserve unsaved drafts when exiting",
                      )
                    }
                  >
                    <h3>
                      {tr("Session") + " "}
                      <small>{tr("This device")}</small>
                    </h3>
                    {toggle("restore", "Reopen previous tabs")}
                    {toggle(
                      "recovery",
                      "Recover drafts after an unexpected shutdown",
                    )}
                    {toggle("preserve", "Preserve unsaved drafts when exiting")}
                  </section>
                  <section
                    hidden={
                      !show(
                        "General",
                        "desktop local history keep encrypted request response clear days entries MiB retention limits",
                      )
                    }
                  >
                    <h3>
                      {tr("Local history") + " "}
                      <small>{tr("This device")}</small>
                    </h3>
                    {toggle(
                      "history",
                      "Keep encrypted request and response history",
                    )}

                    <div className="line">
                      {(["days", "entries", "mb"] as const).map((k, i) => (
                        <label key={k}>
                          {[tr("Days"), tr("Entries"), "MiB"][i]}
                          <input
                            type="number"
                            required
                            min="1"
                            max={k === "days" ? 36500 : 100000}
                            value={p[k] || ""}
                            onChange={(e) => {
                              update({ ...p, [k]: Number(e.target.value) });
                            }}
                          />
                        </label>
                      ))}
                    </div>
                    <button
                      type="button"
                      className="danger"
                      onClick={() => {
                        if (
                          confirm(
                            tr("Clear all local history for this account?"),
                          )
                        )
                          void local("clear").catch((e: unknown) => {
                            problem(errorMessage(e));
                          });
                      }}
                    >
                      {tr("Clear all history")}
                    </button>
                  </section>
                </fieldset>
              </>
            )}
          </div>
          <div data-category="Warnings">
            <h2>{tr("Warnings")}</h2>
            <section className="filtered">
              <h3>
                {tr("Ask before") + " "}
                <small>{tr("Account")}</small>
              </h3>
              {(Object.keys(warningLabels) as WarningKey[]).map((key) => (
                <label
                  key={key}
                  className="check"
                  hidden={
                    !show(
                      "Warnings",
                      "ask before confirmation " + warningLabels[key],
                    )
                  }
                >
                  <input
                    type="checkbox"
                    checked={prefs[key]}
                    onChange={(e) => {
                      setPrefs({ ...prefs, [key]: e.target.checked });
                    }}
                  />
                  {labelText(warningLabels[key])}
                </label>
              ))}
            </section>
          </div>
          <Preferences value={editPrefs} set={changePrefs} show={show}>
            {show(
              "My overrides",
              "workspace personal variables oauth credentials TLS certificates exceptions",
            ) && (
              <Overrides
                workspaces={workspaces}
                initial={initialWorkspace}
                verify={verify ?? true}
                resets={resets}
                setResets={setResets}
              />
            )}
          </Preferences>
          {show(
            "Destinations",
            "workspace origins OAuth secure variables personal warnings",
          ) && (
            <div data-category="Destinations">
              <h2>{tr("Destinations")}</h2>
              <section>
                <Destinations
                  workspaces={workspaces}
                  initial={initialWorkspace}
                />
              </section>
            </div>
          )}
          {show(
            "Packages",
            "workspace npm scripts versions lockfile cache",
          ) && (
            <div data-category="Packages">
              <h2>{tr("Packages")}</h2>
              <section>
                <Packages workspaces={workspaces} initial={initialWorkspace} />
              </section>
            </div>
          )}
          {show(
            "Database Connections",
            "workspace database credentials connections",
          ) && (
            <div data-category="Database Connections">
              <h2>{tr("Database Connections")}</h2>
              <section>
                <Connections workspaces={workspaces} />
              </section>
            </div>
          )}
          <div data-category="Security">
            <h2>{tr("Security")}</h2>
            {show(
              "Security",
              "Vault secrets reflected responses history scripts",
            ) && (
              <section>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={prefs.showSecrets}
                    onChange={(e) => {
                      setPrefs({ ...prefs, showSecrets: e.target.checked });
                    }}
                  />
                  {tr("Show reflected secrets in interactive responses")}
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={prefs.originalConsole}
                    onChange={(e) => {
                      setPrefs({ ...prefs, originalConsole: e.target.checked });
                    }}
                  />
                  {tr("Show original script output")}
                </label>
                {desktop && (
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={prefs.originalHistory}
                      onChange={(e) => {
                        setPrefs({
                          ...prefs,
                          originalHistory: e.target.checked,
                        });
                      }}
                    />
                    {tr("Retain original responses in Desktop history")}
                  </label>
                )}
              </section>
            )}
            {show(
              "Security",
              "scripts visualization resources domains external CDN",
            ) && <VisualizationSettings value={policy} set={setPolicy} />}
            <section
              hidden={
                !show(
                  "Security",
                  "verify TLS SSL certificates by default https connections",
                )
              }
            >
              <h3>
                {tr("Connections") + " "}
                <small>{tr("Account")}</small>
              </h3>
              <label className="check">
                <input
                  type="checkbox"
                  checked={verify ?? true}
                  disabled={verify === undefined}
                  onChange={(e) => {
                    setVerify(e.target.checked);
                  }}
                />
                {tr("Verify target TLS certificates by default")}
              </label>
            </section>
            <section className="filtered">
              <h3>
                {tr("Review sensitive values") + " "}
                <small>{tr("Account")}</small>
              </h3>
              {(["reviewImport", "reviewExport"] as const).map((k) => (
                <label
                  key={k}
                  className="check"
                  hidden={!show("Security", "review sensitive values " + k)}
                >
                  <input
                    type="checkbox"
                    checked={prefs[k]}
                    onChange={(e) => {
                      setPrefs({ ...prefs, [k]: e.target.checked });
                    }}
                  />
                  {k === "reviewImport" ? tr("On import") : tr("On export")}
                </label>
              ))}
            </section>
            <section
              hidden={
                !show(
                  "Security",
                  "remote images in markdown always load allow block domains and subdomains priority privacy",
                )
              }
            >
              <h3>
                {tr("Remote images in Markdown")}{" "}
                <small>
                  {desktop ? tr("This device") : tr("This browser")}
                </small>
              </h3>
              <label className="check">
                <input
                  type="checkbox"
                  checked={notices.loadRemote}
                  onChange={(e) => {
                    setNotices({ ...notices, loadRemote: e.target.checked });
                  }}
                />
                {tr("Always load remote images")}
              </label>
              <label>
                {tr("Allow domains and subdomains")}
                <textarea
                  id="domains-allow"
                  rows={2}
                  value={notices.allow}
                  placeholder="docs.example.org"
                  onChange={(e) => {
                    setNotices({ ...notices, allow: e.target.value });
                  }}
                />
              </label>
              <label>
                {tr("Block domains and subdomains (takes priority)")}
                <textarea
                  id="domains-block"
                  rows={2}
                  value={notices.block}
                  placeholder="tracker.example.org"
                  onChange={(e) => {
                    setNotices({ ...notices, block: e.target.value });
                  }}
                />
              </label>
            </section>
          </div>
          {desktop && (
            <div
              className="settings-mcp"
              hidden={
                !show(
                  "MCP",
                  "local agents access permissions activity registration observer assisted full access workspaces response visibility metadata trusted destinations HTTP rate limits",
                )
              }
            >
              <h2>MCP</h2>
              <div ref={setTarget} />
            </div>
          )}
          <p className="no-settings" role="status">
            {tr("No matching settings")}
          </p>
        </fieldset>
        <footer>
          <button type="button" disabled={busy} onClick={close}>
            {tr("Cancel")}
          </button>
          <button
            className="primary"
            type="button"
            onClick={() => {
              void save();
            }}
            disabled={busy || verify === undefined || choice === undefined}
          >
            {tr("Save settings")}
          </button>
        </footer>
      </div>
    </Modal>
  );
}
