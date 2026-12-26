import { useState } from "react";
import { Code } from "../edit/Code";
import { labelText, notice, tr } from "../i18n";
import { select } from "./options";
import type { ScriptPreview, ScriptOptions, Action } from "./vendorScripts";

const actions: Action[] = ["As written", "Translate", "Comment out", "Omit"];
type Choices = NonNullable<ScriptOptions["scriptChoices"]>;
export function ScriptReview({
  rows,
  choices,
  change,
}: {
  rows: ScriptPreview[];
  choices: Choices;
  change: (next: Choices) => void;
}) {
  const [query, search] = useState("");
  const [key, focus] = useState("");
  const [editing, edit] = useState("");
  const [bulk, choose] = useState("Translate");
  const [filter, show] = useState("All");
  const matches = rows.filter(
    (row) =>
      row.label.toLowerCase().includes(query.trim().toLowerCase()) &&
      (filter === "All" ||
        (filter === "Warnings"
          ? row.warnings.length || row.key === editing
          : filter === (row.enabled ? "Enabled" : "Disabled"))),
  );
  const current = matches.find((row) => row.key === key) ?? matches[0];
  function apply(targets: ScriptPreview[], action?: string) {
    edit("");
    const next = { ...choices };
    for (const row of targets) {
      if (action) next[row.key] = { action: action as Action };
      else Reflect.deleteProperty(next, row.key);
    }
    change(next);
  }
  return (
    <section className="script-review">
      <div className="warning-filter">
        <label>
          {tr("Search scripts")}
          <input
            type="search"
            value={query}
            onChange={(e) => {
              edit("");
              search(e.target.value);
            }}
          />
        </label>
        <label>
          {tr("Filter")}
          {select(filter, ["All", "Warnings", "Enabled", "Disabled"], (v) => {
            edit("");
            show(v);
          })}
        </label>
        <label>
          {tr("Bulk action")}
          {select(bulk, actions, choose)}
        </label>
        <button
          disabled={!matches.length}
          onClick={() => {
            apply(matches, bulk);
          }}
        >
          {tr("Apply to matches")} ({matches.length})
        </button>
      </div>
      {current && (
        <>
          <div className="warning-filter">
            <label>
              {tr("Scripts")}
              <select
                value={current.key}
                onChange={(e) => {
                  edit("");
                  focus(e.target.value);
                }}
              >
                {matches.map((row) => (
                  <option key={row.key} value={row.key}>
                    {row.warnings.length ? "⚠ " : ""}
                    {row.label} · {labelText(row.action)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {current.enabled ? tr("Enabled") : tr("Disabled")}
              {select(current.action, actions, (v) => {
                apply([current], v);
              })}
            </label>
            <button
              onClick={() => {
                apply([current]);
              }}
            >
              {tr("Reset")}
            </button>
          </div>
          {current.warnings.map((w) => (
            <p className="warning" key={w.expression + w.message}>
              <code>{w.expression}</code> · {notice(w.message)}
            </p>
          ))}
          <div className="script-columns" key={current.key}>
            <div>
              <Code
                label={tr("TGAM script")}
                lang="JavaScript"
                value={current.source}
                fixed
              />
            </div>
            {current.action !== "Omit" && (
              <div>
                <Code
                  label={tr("Exported script")}
                  lang="JavaScript"
                  value={current.code}
                  set={(code) => {
                    edit(current.key);
                    focus(current.key);
                    change({
                      ...choices,
                      [current.key]: { action: current.action, code },
                    });
                  }}
                  fixed
                />
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
