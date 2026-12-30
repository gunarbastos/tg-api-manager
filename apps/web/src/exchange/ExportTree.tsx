import { tr, labelText } from "../i18n";
import { useMemo, useState, type ReactNode } from "react";
import type { Unit } from "../../../../common/api/interchange";
import { Icon } from "../icons";

type Node = { item: Unit; children: Node[]; ids: string[] };

export function exportTree(items: Unit[]) {
  const groups = Map.groupBy(items, (item) => item.parent);
  const build = (parent: string | null): Node[] => {
    const siblings = groups.get(parent) ?? [];
    return siblings.map((item) => {
      const children = build(item.id);
      return {
        item,
        children,
        ids: [item.id, ...children.flatMap((child) => child.ids)],
      };
    });
  };
  return build(null);
}

function symbol(item: Unit) {
  switch (item.kind) {
    case "request":
      return (
        <strong className={item.request.method}>{item.request.method}</strong>
      );
    case "collection":
      return <Icon name="box" />;
    case "folder":
      return <Icon name="folder" />;
    case "oauth":
      return <Icon name="key" />;
    case "workspace":
      return <Icon name="grid" />;
    case "environment":
      return <Icon name="layers" />;
  }
}

export function ExportTree({
  tree,
  selected,
  change,
  included,
  required,
  omitOAuth,
  warnings,
}: {
  tree: Node[];
  selected: Set<string>;
  change?: (selection: Set<string>) => void;
  included?: Set<string>;
  required?: Set<string> | undefined;
  omitOAuth?: boolean;
  warnings?:
    { counts: Map<string, number>; show: (id: string) => void } | undefined;
}) {
  const [closed, collapse] = useState(new Set<string>());
  const [filteredClosed, fold] = useState(new Set<string>());
  const [search, filter] = useState("");
  const term = search.toLowerCase().trim();
  const all = useMemo(() => tree.flatMap((node) => node.ids), [tree]);
  function row(
    { item, children, ids }: Node,
    level: number,
    matchesParent = false,
  ): ReactNode {
    const match =
      matchesParent || !term || item.name.toLowerCase().includes(term);
    const shown = !included || included.has(item.id);
    const folded = term ? filteredClosed : closed;
    const open = !folded.has(item.id);
    const nested = children
      .map((child) => row(child, level + 1, match))
      .filter(Boolean);
    if ((!shown || !match) && !nested.length) return null;
    const warningsHere =
      shown && item.kind === "request"
        ? warnings?.counts.get(item.id)
        : undefined;
    const warningLabel = warningsHere
      ? tr("Warnings") + " · " + item.name + " (" + String(warningsHere) + ")"
      : undefined;
    const locked = !!required?.has(item.id) && !children.length;
    const omitted = !!omitOAuth && item.kind === "oauth";
    const count = ids.filter(
      (id) => selected.has(id) || required?.has(id),
    ).length;
    return (
      <div key={item.id}>
        <div
          className="export-row"
          style={{ paddingInlineStart: Math.min(level, 10) * 16 }}
        >
          {!!nested.length ? (
            <button
              className="icon"
              aria-expanded={open}
              aria-label={
                (open ? tr("Collapse") + " " : tr("Expand") + " ") + item.name
              }
              onClick={() => {
                const next = new Set(folded);
                if (open) next.add(item.id);
                else next.delete(item.id);
                if (term) fold(next);
                else collapse(next);
              }}
            >
              <Icon name={open ? "down" : "next"} />
            </button>
          ) : (
            <span className="spacer" />
          )}
          <label>
            {change && (
              <input
                type="checkbox"
                aria-label={item.name}
                disabled={locked || omitted}
                checked={!omitted && count === ids.length}
                ref={(el) => {
                  if (el) el.indeterminate = count > 0 && count < ids.length;
                }}
                onChange={(event) => {
                  const next = new Set(selected);
                  for (const id of ids) {
                    if (event.target.checked) next.add(id);
                    else next.delete(id);
                  }
                  change(next);
                }}
              />
            )}
            {symbol(item)}
            <span>
              {item.name}
              {item.personal ? " · " + tr("Private") : ""}
            </span>
            {item.kind !== "request" && (
              <small>
                {item.kind === "oauth" ? tr("OAuth") : labelText(item.kind)}
              </small>
            )}
            {omitted && <small className="tag">{tr("Excluded")}</small>}
            {(locked || (included && (!shown || !selected.has(item.id)))) && (
              <small className="tag">
                {shown ? tr("Required") : tr("Scope only")}
              </small>
            )}
          </label>
          {warnings && warningsHere && (
            <button
              type="button"
              className="request-warnings"
              title={warningLabel}
              aria-label={warningLabel}
              onClick={() => {
                warnings.show(item.id);
              }}
            >
              <Icon name="warning" />
              {warningsHere}
            </button>
          )}
        </div>
        {open && nested}
      </div>
    );
  }
  const rows = tree.map((node) => row(node, 0)).filter(Boolean);
  return (
    <>
      <div className="export-tools">
        <input
          type="search"
          aria-label={tr("Search export items")}
          placeholder={tr("Search items")}
          value={search}
          onChange={(event) => {
            filter(event.target.value);
            fold(new Set());
          }}
        />
        {change && (
          <>
            <button
              onClick={() => {
                change(new Set(all));
              }}
            >
              {tr("Select all")}
            </button>
            <button
              onClick={() => {
                change(new Set());
              }}
            >
              {tr("Clear selection")}
            </button>
          </>
        )}
      </div>
      <div className="export-tree">
        {rows.length ? rows : <p>{tr("No matching items")}</p>}
      </div>
    </>
  );
}
