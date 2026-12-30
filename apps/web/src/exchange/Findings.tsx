import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  diagnose,
  type Diagnostic,
} from "../../../../common/api/swagger-check";
import type { Snapshot, Unit } from "../../../../common/api/interchange";
import { field } from "../../../../common/api/rest";
import type { Client, Tab } from "../client";
import { Icon } from "../icons";
import { tr, labelText, notice } from "../i18n";
import { decide } from "../feedback";
import { branch, overlay, publicationDrafts, configure } from "./publication";
import { compareRequest, parameter } from "./consistency";
import "./findings.less";

export type ReviewData = {
  version: number;
  dismissed?: string[] | undefined;
  items: Pick<Unit, "id" | "name">[];
};
type Props = {
  savedItems?: Unit[];
  canDismiss?: boolean;
  onDismissals?: (keys: string[]) => void;

  c: Client;
  root: string;
  data: ReviewData;
  findings: Diagnostic[];
  editor?: Tab;
  resolve?: (d: Diagnostic) => ReactNode;
  expanded?: boolean;
  popover?: boolean;
  notes?: string[];
  extraActions?: (d: Diagnostic) => ReactNode;
};
export function Findings({
  c,
  root,
  data,
  findings,
  editor,
  resolve,
  expanded,
  popover,
  notes = [],
  extraActions,
  savedItems,
  canDismiss = true,
  onDismissals,
}: Props) {
  const [local, update] = useState<{ source: ReviewData; keys: string[] }>();
  const keys = local?.source === data ? local.keys : (data.dismissed ?? []);
  const dismissed = (d: Diagnostic) =>
    d.severity !== "error" &&
    (keys.includes(d.key) || !!editor?.hiddenFindings?.has(d.key));
  const active = findings.filter((d) => !dismissed(d));
  const errors = active.filter((d) => d.severity === "error"),
    warnings = active.filter((d) => d.severity === "warning");
  const name = (id: string) => data.items.find((i) => i.id === id)?.name ?? id;
  function toggle(d: Diagnostic) {
    c.run(async () => {
      const hide = !dismissed(d);
      if (editor?.hiddenFindings?.has(d.key)) {
        const hiddenFindings = new Set(editor.hiddenFindings);
        hiddenFindings.delete(d.key);
        c.patch(editor, { hiddenFindings });
        return;
      }
      if (
        editor &&
        hide &&
        editor.modified &&
        savedItems &&
        !diagnose(savedItems, root).some((x) => x.key === d.key)
      ) {
        c.patch(editor, {
          hiddenFindings: new Set(editor.hiddenFindings).add(d.key),
        });
        return;
      }
      const result = await c.call<{ dismissed: string[] }>(
        "/swagger-dismissals",
        { root, version: data.version, key: d.key, dismiss: hide },
      );
      if (onDismissals) onDismissals(result.dismissed);
      else update({ source: data, keys: result.dismissed });
      window.dispatchEvent(new Event("swagger-dismissals"));
    });
  }
  const group = (title: string, list: Diagnostic[], show = false) =>
    !list.length ? null : (
      <details open={show || undefined}>
        <summary>
          {title} · {list.length}
        </summary>
        {list.map((d) => (
          <article key={d.key} data-level={d.severity}>
            <strong>
              {name(d.id)} · {labelText(d.section)}
            </strong>{" "}
            <code>{d.field}</code>
            <div>{labelText(d.message)}</div>
            {(d.affected.length > 1 || d.affected[0] !== d.id) && (
              <details>
                <summary>
                  {tr("Affected requests")} · {d.affected.length}
                </summary>
                {d.affected.map((x) => (
                  <div key={x}>{name(x)}</div>
                ))}
              </details>
            )}
            {!dismissed(d) &&
              (resolve ? (
                resolve(d)
              ) : (
                <button
                  type="button"
                  className="mini"
                  onClick={(e) => {
                    e.currentTarget
                      .closest<HTMLElement>("[popover]")
                      ?.hidePopover();
                    c.run(() => configure(c, d.id, d.section));
                  }}
                >
                  {tr("Edit documentation")}
                </button>
              ))}
            {!dismissed(d) && extraActions?.(d)}
            {d.severity !== "error" && d.key && canDismiss && (
              <button
                type="button"
                className="mini"
                onClick={() => {
                  toggle(d);
                }}
              >
                {dismissed(d)
                  ? tr("Restore")
                  : editor?.modified
                    ? tr("Dismiss in draft")
                    : tr("Dismiss")}
              </button>
            )}
          </article>
        ))}
      </details>
    );
  if (!findings.length && !notes.length) return null;
  const body = () => (
    <>
      {group(tr("Errors"), errors, true)}
      {group(tr("Warnings"), warnings, true)}
      {group(
        tr("Suggestions"),
        active.filter((d) => d.severity === "suggestion" && !d.consistency),
      )}
      {group(
        tr("Consistency review"),
        active.filter((d) => d.consistency),
      )}
      {notes.length > 0 && (
        <details>
          <summary>
            {tr("Publication notes (")}
            {notes.length})
          </summary>
          {notes.map((x) => (
            <p key={x}>{notice(x)}</p>
          ))}
        </details>
      )}
      {group(tr("Show dismissed issues"), findings.filter(dismissed))}
    </>
  );
  if (popover)
    return (
      <ReviewPopover
        errors={errors.length}
        warnings={warnings.length}
        suggestions={active.length - errors.length - warnings.length}
      >
        {body}
      </ReviewPopover>
    );
  return (
    <div className="swagger-findings">
      {expanded ? (
        body()
      ) : (
        <details>
          <summary>
            {tr("Documentation review")}
            {errors.length > 0 && (
              <strong>
                {" "}
                · {tr("Errors")} {errors.length}
              </strong>
            )}
            {warnings.length > 0 && (
              <span>
                {" "}
                · {tr("Warnings")} {warnings.length}
              </span>
            )}
          </summary>
          {body()}
        </details>
      )}
    </div>
  );
}

function ReviewPopover({
  errors,
  warnings,
  suggestions,
  children,
}: {
  errors: number;
  warnings: number;
  suggestions: number;
  children: () => ReactNode;
}) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const title = tr("Documentation review");
  const counts = [
    errors && tr("Errors") + " " + String(errors),
    warnings && tr("Warnings") + " " + String(warnings),
    !errors &&
      !warnings &&
      suggestions &&
      tr("Suggestions") + " " + String(suggestions),
  ]
    .filter(Boolean)
    .join(" · ");
  useEffect(() => {
    if (!open) return;
    const close = () => panel.current?.hidePopover();
    // The sandboxed preview has its own document and does not bubble clicks.
    const leave = () => {
      if (document.activeElement instanceof HTMLIFrameElement) close();
    };
    window.addEventListener("blur", leave);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("blur", leave);
      window.removeEventListener("resize", close);
    };
  }, [open]);
  return (
    <div className="review-control">
      <button
        type="button"
        className="mini review-trigger"
        data-level={errors ? "error" : warnings ? "warning" : "neutral"}
        ref={trigger}
        popoverTarget={id}
        aria-haspopup="dialog"
        aria-label={[title, counts].filter(Boolean).join(" · ")}
        title={title}
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const menu = panel.current;
          if (!menu) return;
          const top = Math.min(box.bottom + 6, window.innerHeight / 2);
          menu.style.setProperty("--review-top", String(top) + "px");
          menu.style.setProperty(
            "--review-right",
            String(window.innerWidth - box.right) + "px",
          );
        }}
      >
        <Icon name={errors || warnings ? "warning" : "book"} />
        {counts || title}
      </button>
      <div
        className="swagger-findings review-popover"
        ref={panel}
        id={id}
        role="dialog"
        aria-label={title}
        popover="auto"
        onToggle={(e) => {
          setOpen(e.newState === "open");
        }}
      >
        <div className="review-heading">
          {title}
          <button
            className="mini"
            type="button"
            aria-label={tr("Close")}
            onClick={() => {
              panel.current?.hidePopover();
              trigger.current?.focus();
            }}
          >
            <Icon name="close" />
          </button>
        </div>
        {open && children()}
      </div>
    </div>
  );
}

function sync(c: Client, t: Tab, unit: Unit, items: Unit[], code: string) {
  if (!code.endsWith("_mismatch") || unit.kind !== "request") return null;
  const before = t.item,
    book = unit.settings.book,
    p = book?.publish;
  const buttons: ReactNode[] = [];
  const offer = (
    label: string,
    from: string,
    to: string,
    apply: () => void,
    request = false,
  ) => {
    buttons.push(
      <button
        type="button"
        key={label}
        className="mini"
        onClick={() => {
          c.run(async () => {
            if (
              await decide({
                title: label,
                message: tr(
                  "Only the draft will change. Verify the endpoint before sending.",
                ),
                groups: [{ title: unit.name, items: [from + " → " + to] }],
                accept: request
                  ? tr("Update request draft")
                  : tr("Apply to drafts"),
              })
            ) {
              if (t.item !== before || t.conflict || t.saving || t.running)
                throw Error(tr("Review again after changes"));
              apply();
            }
          });
        }}
      >
        {label}
      </button>,
    );
  };
  try {
    const { expected, request, inRequest, inDocs } = compareRequest(
      items,
      unit,
    );
    if (code === "path_mismatch" && p?.path && expected) {
      offer(tr("Use request path"), p.path, expected, () => {
        c.edit(t, {
          settings: {
            ...before.settings,
            book: { ...book, publish: { ...p, path: expected } },
          },
        });
      });
      if (request)
        offer(
          tr("Use documented path"),
          before.request.base,
          request.base,
          () => {
            c.edit(t, { request });
          },
          true,
        );
    }
    if (code === "query_mismatch") {
      if (inDocs.length)
        offer(
          tr("Add missing query parameters to documentation"),
          "",
          inDocs.join(", "),
          () => {
            c.edit(t, {
              settings: {
                ...before.settings,
                book: {
                  ...book,
                  publish: {
                    ...p,
                    params: [
                      ...(p?.params ?? []),
                      ...inDocs.map((k) => parameter(k, "query")),
                    ],
                  },
                },
              },
            });
          },
        );
      if (inRequest.length)
        offer(
          tr("Add missing query parameters to request"),
          "",
          inRequest.join(", "),
          () => {
            c.edit(t, {
              request: {
                ...before.request,
                params: [
                  ...before.request.params,
                  ...inRequest.map((k) => ({ ...field(k), unset: true })),
                ],
              },
            });
          },
          true,
        );
    }
  } catch {
    return null;
  }
  return buttons;
}
export function useLiveFindings(c: Client, t: Tab, root: string) {
  const [saved, setSaved] = useState<Snapshot>();
  const [live, setLive] = useState<{
    data: Snapshot;
    items: Unit[];
    findings: Diagnostic[];
    item: Tab["item"];
  }>();
  const [failed, fail] = useState(false);
  const version = c.library.version;
  const enabled = !!root;
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    function refresh() {
      void c
        .call<Snapshot>("/exchange")
        .then((x) => {
          if (active) {
            setSaved(x);
            fail(false);
          }
        })
        .catch(() => {
          if (active) fail(true);
        });
    }
    refresh();
    window.addEventListener("swagger-dismissals", refresh);
    return () => {
      active = false;
      window.removeEventListener("swagger-dismissals", refresh);
    };
  }, [c, version, enabled]);
  const item = t.item;
  const revisions = (enabled ? publicationDrafts(c, root) : [])
    .map((d) => d.key + "-" + String(d.generation))
    .join(",");
  useEffect(() => {
    if (!root || !saved) return;
    const timer = setTimeout(() => {
      const items = overlay(saved, publicationDrafts(c, root)).items;
      const id = item.id || t.key;
      const scope = new Set([id, ...branch(items, id).map((r) => r.unit.id)]);
      const findings = diagnose(items, root).filter(
        (d) => d.id === id || d.affected.some((x) => scope.has(x)),
      );
      setLive({ data: saved, items, findings, item });
    }, 350);
    return () => {
      clearTimeout(timer);
    };
  }, [saved, item, root, t, c, revisions]);
  if (!enabled) return {};
  if (failed)
    return {
      trigger: <small>{tr("Could not load documentation review.")}</small>,
    };
  if (!live) return {};
  const { items, findings, data } = live;
  const unit = items.find((x) => x.id === (item.id || t.key));
  const current = findings.filter(
    (d) =>
      d.id === unit?.id &&
      d.section === (t.publicationSection ?? "General") &&
      d.severity !== "suggestion" &&
      (d.severity === "error" ||
        (!data.dismissed?.includes(d.key) && !t.hiddenFindings?.has(d.key))),
  );
  return {
    trigger: (
      <Findings
        popover
        c={c}
        root={root}
        data={data}
        findings={findings}
        editor={t}
        savedItems={data.items}
        extraActions={(d) =>
          unit &&
          live.item === item &&
          unit.id === d.id &&
          sync(c, t, unit, items, d.code)
        }
      />
    ),
    field: current[0] && (
      <small className="field-finding" data-level={current[0].severity}>
        {current[0].field} · {labelText(current[0].message)}
      </small>
    ),
  };
}
