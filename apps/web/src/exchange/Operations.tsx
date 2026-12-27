import { tr } from "../i18n";
import { useState, useEffect } from "react";
import type { Snapshot, Unit } from "../../../../common/api/interchange";
import type { Client, Tab } from "../client";
import { errorMessage } from "../platform";
import { problem } from "../feedback";
import { Icon } from "../icons";
import {
  branch,
  cascade,
  configure,
  overlay,
  publicationDrafts,
  rootOf,
} from "./publication";

export function Operations({ c, t }: { c: Client; t: Tab }) {
  const [base, load] = useState<Snapshot>();
  const [busy, setBusy] = useState(false);
  const [failed, fail] = useState(false);
  const [retry, reload] = useState(0);
  const version = c.library.version;
  useEffect(() => {
    let live = true;
    void c
      .call<Snapshot>("/exchange")
      .then((s) => {
        if (live) load(s);
      })
      .catch((e: unknown) => {
        if (live) {
          fail(true);
          problem(errorMessage(e), tr("Cannot load operations"));
        }
      });
    return () => {
      live = false;
    };
  }, [c, version, retry]);
  if (failed)
    return (
      <button
        onClick={() => {
          fail(false);
          reload(retry + 1);
        }}
      >
        {tr("Retry")}
      </button>
    );
  if (!base) return <small>{tr("Loading operations…")}</small>;
  const root = rootOf(c, t.item);
  const drafts = publicationDrafts(c, root).filter((x) => !x.example);
  const items = overlay(base, drafts).items;
  const all = branch(items, root);
  const ids = new Set(branch(items, t.item.id).map((r) => r.unit.id));
  const rows = root === t.item.id ? all : all.filter((r) => ids.has(r.unit.id));
  const parent = all.find((r) => r.unit.id === t.item.id);
  const requests = rows.filter((r) => r.unit.kind === "request");
  const count = requests.filter(
    (r) =>
      !parent?.blocked &&
      !r.blocked &&
      (r.unit.settings.book?.wsdl ?? r.unit.settings.book?.publish)?.included,
  ).length;
  function toggle(id: string, included: boolean) {
    setBusy(true);
    c.run(async () => {
      try {
        await c.stagePublication(
          items,
          base?.version ?? version,
          cascade(items, id, included),
        );
      } finally {
        setBusy(false);
      }
    });
  }
  function selection(unit: Unit) {
    const group =
      unit.kind === "request"
        ? [unit]
        : [unit, ...branch(items, unit.id).map((r) => r.unit)];
    const n = group.filter(
      (u) => (u.settings.book?.wsdl ?? u.settings.book?.publish)?.included,
    ).length;
    return (
      <input
        aria-label={tr("Include") + " " + unit.name}
        type="checkbox"
        checked={n === group.length}
        ref={(el) => {
          if (el) el.indeterminate = n > 0 && n < group.length;
        }}
        disabled={busy}
        onChange={(ev) => {
          toggle(unit.id, ev.target.checked);
        }}
      />
    );
  }
  const scope = items.find((u) => u.id === t.item.id);
  return (
    <div className="publication-tree">
      <div className="scope-heading">
        {scope && (
          <label>
            {selection(scope)}
            {tr("All operations")}
          </label>
        )}
        <small>
          {count}
          {" " + tr("of") + " "}
          {requests.length}
          {" " + tr("included")}
        </small>
      </div>
      {rows.map(({ unit, depth, blocked, prefix }) => {
        const pub = unit.settings.book?.publish;
        const soap = unit.settings.book?.wsdl;
        const included = !!(soap ?? pub)?.included;
        const excluded = parent?.blocked || blocked;
        const examples =
          unit.settings.book?.examples?.filter((e) => e.publication !== "None")
            .length ?? 0;
        const request = unit.kind === "request";
        return (
          <div
            className="operation"
            key={unit.id}
            style={{
              paddingLeft:
                Math.min(depth - (parent ? parent.depth + 1 : 0), 5) * 12,
            }}
          >
            {selection(unit)}
            <button
              className="mini"
              onClick={() => {
                c.run(() => configure(c, unit.id));
              }}
            >
              {request ? (
                <strong
                  className={
                    unit.request.mode === "SOAP" ? "SOAP" : unit.request.method
                  }
                >
                  {unit.request.mode === "SOAP" ? "SOAP" : unit.request.method}
                </strong>
              ) : (
                <Icon name="folder" />
              )}
              <span>
                {unit.name}
                {soap?.operation && <code>{soap.operation}</code>}
                {request && pub?.path && <code>{prefix + pub.path}</code>}
              </span>
              <small>
                {excluded
                  ? tr("Excluded by") + " " + excluded
                  : !included
                    ? tr("Excluded")
                    : request && !soap && !pub?.path
                      ? tr("Missing public path")
                      : examples
                        ? String(examples) +
                          (examples === 1
                            ? " " + tr("example")
                            : " " + tr("examples"))
                        : ""}
              </small>
              <Icon name="next" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
