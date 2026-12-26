import { useState, useEffect } from "react";
import type {
  DestinationList,
  DestinationPolicy,
} from "../../../common/api/rest";
import type { Workspace } from "../../../common/api/workspaces";
import { api, errorMessage } from "./api";
import { tr, notice } from "./i18n";

export function Policy<T extends DestinationPolicy>({
  lists,
  value,
  change,
}: {
  lists: DestinationList[];
  value: T;
  change: (next: T) => void;
}) {
  const mode =
    value.destinationList ??
    (value.familiar === undefined
      ? "inherit"
      : value.familiar.length
        ? "custom"
        : "off");
  function set(next: string, origins?: string[]) {
    const copy = { ...value };
    delete copy.familiar;
    delete copy.destinationList;
    if (next === "custom") copy.familiar = origins ?? [""];
    else if (next === "off") copy.familiar = [];
    else if (next !== "inherit") copy.destinationList = next;
    change(copy);
  }
  return (
    <div className="origin-policy">
      <label>
        {tr("Destinations")}
        <select
          value={mode}
          onChange={(e) => {
            set(e.target.value);
          }}
        >
          <option value="inherit">{tr("Inherit")}</option>
          {value.destinationList && !lists.some((l) => l.id === mode) && (
            <option disabled value={mode}>
              {tr("Destination list unavailable. Review Destinations.")}
            </option>
          )}
          <optgroup label={tr("Shared lists")}>
            {lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </optgroup>
          <option value="custom">{tr("Custom")}</option>
          <option value="off">{tr("Off")}</option>
        </select>
      </label>
      {mode === "custom" && (
        <label>
          {tr("API origins, one per line")}
          <textarea
            rows={3}
            placeholder="https://api.example.com"
            value={value.familiar?.join("\n") ?? ""}
            onChange={(e) => {
              set("custom", e.target.value.split("\n"));
            }}
          />
        </label>
      )}
      {value.destinationList && (
        <small>{lists.find((l) => l.id === mode)?.origins.join(" · ")}</small>
      )}
    </div>
  );
}

export function Destinations({
  workspaces,
  initial,
}: {
  workspaces: Workspace[];
  initial: string | undefined;
}) {
  const [workspace, select] = useState(
    workspaces.find((w) => w.id === initial)?.id ?? workspaces[0]?.id ?? "",
  );
  return (
    <>
      <label className="setting-row">
        {tr("Workspace")}
        <select
          value={workspace}
          onChange={(e) => {
            select(e.target.value);
          }}
        >
          {workspaces.map((w) => (
            <option value={w.id} key={w.id}>
              {w.name} · @{w.owner.username}
            </option>
          ))}
        </select>
      </label>
      {workspace && <Manager key={workspace} workspace={workspace} />}
    </>
  );
}
const blank: DestinationList = { name: "", origins: [], id: "", revision: 0 };
type State = { lists: DestinationList[]; remembered: number };
function Manager({ workspace }: { workspace: string }) {
  const [current, show] = useState<State>();
  const [draft, edit] = useState(blank);
  const [busy, wait] = useState(false);
  const [message, report] = useState("");
  const path = "/workspaces/" + workspace + "/rest/destinations";
  useEffect(() => {
    const abort = new AbortController();
    void api<State>(path, { action: "list" }, "POST", abort.signal)
      .then(show)
      .catch((e: unknown) => {
        if (!abort.signal.aborted) report(errorMessage(e));
      });
    return () => {
      abort.abort();
    };
  }, [path]);
  function update(action: "save" | "reset") {
    wait(true);
    report("");
    void api<State>(
      path,
      action === "save" ? { action, list: draft } : { action },
    )
      .then((data) => {
        show(data);
        if (action === "save")
          edit(data.lists.find((l) => l.name === draft.name.trim()) ?? blank);
        report(tr("Saved"));
      })
      .catch((e: unknown) => {
        report(errorMessage(e));
      })
      .finally(() => {
        wait(false);
      });
  }
  return (
    <>
      {message && <p role="status">{notice(message)}</p>}
      {current && (
        <fieldset disabled={busy}>
          <h3>{tr("Shared lists")}</h3>
          <p>
            {tr("Saving a list updates all linked uses in this workspace.")}
          </p>
          <div className="origin-policy">
            <select
              aria-label={tr("Shared lists")}
              value={draft.id}
              onChange={(e) => {
                edit(
                  current.lists.find((l) => l.id === e.target.value) ?? blank,
                );
                report("");
              }}
            >
              <option value="">{tr("New list")}</option>
              {current.lists.map((l) => (
                <option value={l.id} key={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
            <label>
              {tr("Name")}
              <input
                maxLength={100}
                value={draft.name}
                onChange={(e) => {
                  edit({ ...draft, name: e.target.value });
                }}
              />
            </label>
            <label>
              {tr("API origins, one per line")}
              <textarea
                rows={3}
                placeholder="https://api.example.com"
                value={draft.origins.join("\n")}
                onChange={(e) => {
                  edit({ ...draft, origins: e.target.value.split("\n") });
                }}
              />
            </label>
            <button
              type="button"
              disabled={!draft.name.trim()}
              onClick={() => {
                update("save");
              }}
            >
              {tr("Save list")}
            </button>
          </div>
          <h3>{tr("Personal")}</h3>
          <button
            type="button"
            disabled={!current.remembered}
            onClick={() => {
              update("reset");
            }}
          >
            {tr("Reset my remembered destinations")} ({current.remembered})
          </button>
        </fieldset>
      )}
    </>
  );
}
