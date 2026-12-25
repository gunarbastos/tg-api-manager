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
} as const;
type Category = keyof typeof categories;

const warningLabels: Record<WarningKey, string> = {
  warnCancel: "Cancelling a request that may change data",
  warnAuthorization: "Clearing an OAuth authorization when saving credentials",
  warnFileChange: "Sending a file that has changed since approval",
  warnDestination: "Sending a file to a different destination",
  warnExample: "Overwriting a saved example",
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
    const text = (group + " " + terms).toLowerCase();
    return search.split(/\s+/).every((word) => text.includes(word));
  }
  function navigate(group: Category) {
    choose(group);
    filter("");
  }
  useEffect(() => {
    pane.current?.scrollTo(0, 0);
  }, [category, search]);
  const [p, update] = useState({ ...preferences });
  const [notices, setNotices] = useState(readFeedback);
  const initial = useRef<{
    verify: boolean;
    scriptTimeout: number;
    editor: StorageOptions;
  } | null>(null);
  const [editPrefs, changePrefs] = useState<StorageOptions>({});
  const [seconds, setSeconds] = useState(5);
  const [verify, setVerify] = useState<boolean>();
  const [choice, select] = useState<string | undefined>(
    desktop ? undefined : "",
  );
  useEffect(() => {
    void api<{
      verify: boolean;
      scriptTimeout?: number;
      editor?: unknown;
      preferences?: unknown;
    }>("/settings")
      .then((v) => {
        original.current = accountValues(v.preferences);
        Object.assign(account, original.current);
        setPrefs(original.current);
        initial.current = {
          verify: v.verify,
          scriptTimeout: v.scriptTimeout ?? 5,
          editor: readOptions(v.editor),
        };
        changePrefs(initial.current.editor);
        setVerify(initial.current.verify);
        setSeconds(initial.current.scriptTimeout);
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
            "Enter domain names without URLs or paths.",
            "#domains-" + key,
          );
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
        ...(seconds !== saved.scriptTimeout ? { scriptTimeout: seconds } : {}),
        ...(editPrefs !== saved.editor ? { editor: editPrefs } : {}),
      });
      Object.assign(account, changes);
      original.current = prefs;
      initial.current = { verify, scriptTimeout: seconds, editor: editPrefs };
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
          title +
            " " +
            choices[key].join(" ") +
            " " +
            (key.endsWith("Tab") ? "starting tabs" : ""),
        )
      }
    >
      {title}
      <select
        value={prefs[key]}
        onChange={(e) => {
          setPrefs({ ...prefs, [key]: e.target.value });
        }}
      >
        {choices[key].map((x) => (
          <option key={x}>{x}</option>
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
      {title}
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
          <h2>Settings</h2>
          <div className="settings-search">
            <Icon name="search" />
            <input
              type="search"
              autoFocus
              aria-label="Search settings"
              placeholder="Search settings"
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
        <nav aria-label="Settings categories">
          {(Object.keys(categories) as Category[])
            .filter((name) => name !== "MCP" || desktop)
            .map((name) => (
              <button
                key={name}
                type="button"
                aria-current={!search && category === name ? "page" : undefined}
                onClick={() => {
                  navigate(name);
                }}
              >
                <Icon name={categories[name]} />
                {name}
              </button>
            ))}
        </nav>
        <fieldset
          className="settings-pane"
          ref={pane}
          disabled={busy || verify === undefined || choice === undefined}
        >
          <div data-category="General">
            <h2>General</h2>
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
                Requests <small>Account</small>
              </h3>
              <label
                className="setting-row"
                hidden={!show("General", "new request timeout seconds http")}
              >
                New request timeout (s)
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
                  !show("General", "script timeout per phase seconds execution")
                }
              >
                Script timeout per phase (s)
                <input
                  type="number"
                  min="1"
                  max="60"
                  required
                  value={seconds || ""}
                  onChange={(e) => {
                    setSeconds(Number(e.target.value));
                  }}
                />
              </label>
            </section>
            <section className="filtered">
              <h3>
                Starting tabs <small>Account</small>
              </h3>
              {selectOption("getTab", "GET and DELETE")}
              {selectOption("otherTab", "Other request methods")}
              {selectOption("containerTab", "Collections and folders")}
            </section>
            <section className="filtered">
              <h3>
                Responses <small>Account</small>
              </h3>
              {selectOption(
                "response",
                "Response fallback for unknown content",
              )}
            </section>
            <section className="filtered">
              <h3>
                Import and export <small>Account</small>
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
                Workspace layout{" "}
                <small>{desktop ? "This device" : "This browser"}</small>
              </h3>
              <button
                type="button"
                onClick={() => {
                  setReset(!reset);
                }}
              >
                {reset ? "Undo layout reset" : "Reset layout"}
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
                    Server windows <small>Desktop</small>
                  </h3>
                  <label>
                    Open another server{" "}
                    <select
                      value={choice}
                      onChange={(e) => {
                        select(e.target.value);
                      }}
                    >
                      <option value="">Ask every time</option>
                      <option value="current">This window</option>
                      <option value="new">New window</option>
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
                      Session <small>This device</small>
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
                      Local history <small>This device</small>
                    </h3>
                    {toggle(
                      "history",
                      "Keep encrypted request and response history",
                    )}

                    <div className="line">
                      {(["days", "entries", "mb"] as const).map((k, i) => (
                        <label key={k}>
                          {["Days", "Entries", "MiB"][i]}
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
                          confirm("Clear all local history for this account?")
                        )
                          void local("clear").catch((e: unknown) => {
                            problem(errorMessage(e));
                          });
                      }}
                    >
                      Clear all history
                    </button>
                  </section>
                </fieldset>
              </>
            )}
          </div>
          <div data-category="Warnings">
            <h2>Warnings</h2>
            <section className="filtered">
              <h3>
                Ask before <small>Account</small>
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
                  {warningLabels[key]}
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
          <div data-category="Security">
            <h2>Security</h2>
            <section
              hidden={
                !show(
                  "Security",
                  "verify TLS SSL certificates by default https connections",
                )
              }
            >
              <h3>
                Connections <small>Account</small>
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
                Verify target TLS certificates by default
              </label>
            </section>
            <section className="filtered">
              <h3>
                Review sensitive values <small>Account</small>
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
                  {k === "reviewImport" ? "On import" : "On export"}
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
                Remote images in Markdown{" "}
                <small>{desktop ? "This device" : "This browser"}</small>
              </h3>
              <label className="check">
                <input
                  type="checkbox"
                  checked={notices.loadRemote}
                  onChange={(e) => {
                    setNotices({ ...notices, loadRemote: e.target.checked });
                  }}
                />
                Always load remote images
              </label>
              <label>
                Allow domains and subdomains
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
                Block domains and subdomains (takes priority)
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
            No matching settings
          </p>
        </fieldset>
        <footer>
          <button type="button" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button
            className="primary"
            type="button"
            onClick={() => {
              void save();
            }}
            disabled={busy || verify === undefined || choice === undefined}
          >
            Save settings
          </button>
        </footer>
      </div>
    </Modal>
  );
}
