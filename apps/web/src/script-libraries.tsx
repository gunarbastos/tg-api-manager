import { csv } from "../../../common/api/script-csv";
import { useState } from "react";
import { tr } from "./i18n";
import { problem } from "./feedback";
import { Code } from "./edit/Code";
import type { Client, Tab } from "./client";
import type { Entry, ScriptLibrary } from "../../../common/api/rest";
import { validDatasets, validLibraries } from "../../../common/api/scripts";

export function ScriptLibraries({
  c,
  t,
  parents,
  dataset,
}: {
  dataset: boolean;
  c: Client;
  t: Tab;
  parents: Entry[];
}) {
  const prefix = dataset ? "dataset:" : "";
  const selected = t.scriptLibrary?.slice(prefix.length);
  const title = dataset ? tr("Datasets") : tr("Script Libraries");
  const nameLabel = dataset ? tr("Dataset name") : tr("Library name");
  const select = (key: string) => {
    c.patch(t, { scriptLibrary: prefix + key });
  };
  const [name, setName] = useState("");
  const [file, setFile] = useState<File>();
  const [loading, setLoading] = useState(false);
  const item = t.item;
  const sources = (settings: Entry["settings"]) =>
    dataset
      ? (settings.datasets ?? []).map(({ name, json }) => ({
          name,
          code: json,
        }))
      : (settings.libraries ?? []);
  const rows = (entries: ScriptLibrary[]) =>
    entries.map(({ name, code }) => ({ name, json: code }));
  const libraries = sources(item.settings);
  const canAdd = item.kind !== "request";
  const all = [item, ...parents.slice().reverse()].flatMap((owner) =>
    sources(owner.settings).map((library, index) => ({
      owner,
      index,
      library,
      key: JSON.stringify([owner.id, library.name]),
    })),
  );
  const current = all.find((row) => row.key === selected) ?? all[0];
  function update(next: ScriptLibrary[]) {
    const settings = { ...t.item.settings };
    if (dataset) {
      if (next.length) settings.datasets = rows(next);
      else delete settings.datasets;
    } else if (next.length) settings.libraries = next;
    else delete settings.libraries;
    c.edit(t, { settings });
  }
  async function create() {
    setLoading(true);
    try {
      let code = file ? await file.text() : dataset ? "[]" : "";
      if (dataset && file && /\.csv$/i.test(file.name))
        code = JSON.stringify(csv.parse(code), null, 2);
      const row = { name: name.trim(), code };
      const next = [...sources(t.item.settings), row];
      if (dataset && !validDatasets(item.kind, rows(next))) {
        problem(
          tr(
            "Invalid dataset. Use a unique name and a JSON array of up to 1048576 characters.",
          ),
        );
        return;
      }
      if (!dataset && !validLibraries(item.kind, next)) {
        problem(
          tr(
            "Choose a unique library name and limit the script to 131072 characters.",
          ),
        );
        return;
      }
      update(next);
      select(JSON.stringify([item.id, row.name]));
      setName("");
      setFile(undefined);
    } finally {
      setLoading(false);
    }
  }
  return (
    <>
      {canAdd && (
        <div className="script-library-tools">
          <input
            type="text"
            aria-label={nameLabel}
            maxLength={150}
            placeholder={nameLabel}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
            }}
          />
          <input
            type="file"
            aria-label={
              dataset ? tr("Import CSV or JSON") : tr("Import JavaScript")
            }
            accept={dataset ? ".json,.csv" : ".js"}
            key={file ? "picked" : "empty"}
            onChange={(e) => {
              const picked = e.target.files?.[0];
              setFile(picked);
              if (picked && !name)
                setName(picked.name.replace(/\.(js|csv|json)$/i, ""));
            }}
          />
          <button
            disabled={loading || !name.trim()}
            onClick={() => {
              c.run(create);
            }}
          >
            {file ? tr("Import") : tr("Add")}
          </button>
          {file && (
            <button
              onClick={() => {
                setFile(undefined);
              }}
            >
              {tr("Cancel")}
            </button>
          )}
        </div>
      )}
      {!current ? (
        <p className="note">
          {dataset
            ? tr("Define datasets on a workspace, collection or folder.")
            : tr(
                "Define libraries on a workspace, collection or folder. Save the owner to share its code.",
              )}
        </p>
      ) : (
        <>
          <div className="script-library-tools">
            <select
              aria-label={title}
              value={current.key}
              onChange={(e) => {
                select(e.target.value);
              }}
            >
              {all.map(({ owner, key, library }) => (
                <option key={key} value={key}>
                  {library.name} · {owner.name}
                </option>
              ))}
            </select>
            {current.owner === item ? (
              <button
                onClick={() => {
                  update(libraries.filter((_, i) => i !== current.index));
                  select("");
                }}
              >
                {tr("Remove")}
              </button>
            ) : (
              <button
                onClick={() => {
                  c.run(async () => {
                    const tab = await c.tabFor(current.owner.id);
                    c.patch(tab, {
                      pane: "Scripts",
                      scriptLibrary: prefix + current.key,
                    });
                    c.focus(tab);
                  });
                }}
              >
                {tr("Open")} · {current.owner.name}
              </button>
            )}
          </div>
          <p className="note">
            <code>
              {(dataset ? "tgam.dataset(" : "tgam.library(") +
                JSON.stringify(current.library.name) +
                (all.find(
                  (row) => row.library.name === current.library.name,
                ) !== current
                  ? ", " + JSON.stringify(current.owner.id)
                  : "") +
                ")"}
            </code>
          </p>
          {current.owner === item && (
            <p className="note">
              {dataset
                ? tr(
                    "Edit rows as a JSON array. CSV import uses the first row as headers.",
                  )
                : tr(
                    "Assign members to exports. Save the owner to share this library.",
                  )}
            </p>
          )}
          <Code
            key={current.key}
            label={current.library.name}
            lang={dataset ? "JSON" : "JavaScript"}
            value={current.library.code}
            template={!dataset}
            {...(current.owner === item
              ? {
                  set: (code: string) => {
                    update(
                      libraries.map((row, i) =>
                        i === current.index ? { ...row, code } : row,
                      ),
                    );
                  },
                }
              : { fixed: true })}
          />
        </>
      )}
    </>
  );
}
