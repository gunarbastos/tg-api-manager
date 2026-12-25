import {
  diagnose,
  type Diagnostic,
} from "../../../../common/api/swagger-check";
import { DocumentationReview, emptyReview, resolved } from "./Resolutions";
import { notice, tr, labelText } from "../i18n";
import { account } from "../account-preferences";
import { useMemo, useState } from "react";
import type { Snapshot } from "../../../../common/api/interchange";
import type { Client } from "../client";
import { Code } from "../edit/Code";
import { decide as ask, problem } from "../feedback";
import { errorMessage } from "../platform";

import { check, select, Sensitive } from "./options";
import { applyReview, decision, scan, type Decisions } from "./review";
import {
  download,
  formats,
  generate,
  initial,
  nativeFormat,
  portable,
  requiredItems,
  selectItems,
  type ExportOptions,
} from "./write";
import { exportWarnings } from "./exportWarnings";
import { ExportTree, exportTree } from "./ExportTree";
import "./export.less";

type Section =
  | "Documentation review"
  | "Included items"
  | "Sensitive values"
  | "Images"
  | "Warnings"
  | "Output";

function prepare(
  snapshot: Snapshot,
  selected: Set<string>,
  settings: ExportOptions,
  sensitive: boolean,
  choices: Decisions,
) {
  const publishing =
    settings.format.startsWith("OpenAPI") ||
    settings.format === "Swagger UI ZIP";
  const canExtract = !publishing && !settings.omit.includes("Variables");
  let findings: ReturnType<typeof scan> = [];
  const exported = generate(snapshot, selected, settings, (units) => {
    if (!sensitive) return units;
    findings = scan(units).map((f) => (canExtract ? f : { ...f, scope: "" }));
    return applyReview(units, findings, choices, snapshot.items);
  });
  const skipped = snapshot.items.filter(
    (i) => selected.has(i.id) && !exported.included.has(i.id),
  );
  return { exported, findings, skipped };
}

export function ExportFlow({
  c,
  mode,
  snapshot,
  task,
  busy,
}: {
  c: Client;
  mode: NonNullable<Client["exchange"]>;
  snapshot: Snapshot;
  task: (action: () => Promise<void>) => void;
  busy: boolean;
}) {
  const reviewLabel = "Review export";
  const items = snapshot.items;
  const tree = useMemo(() => exportTree(items), [items]);
  const [picked, mark] = useState(() => {
    if (!mode.id) return new Set(items.map((i) => i.id));
    const branch = new Set([mode.id]);
    function collect(nodes: typeof tree) {
      for (const node of nodes) {
        if (node.item.id === mode.id) for (const id of node.ids) branch.add(id);
        else collect(node.children);
      }
    }
    collect(tree);
    return branch;
  });
  const [settings, configure] = useState<ExportOptions>({
    ...initial,
    format: mode.view === "ZIP" ? "Swagger UI ZIP" : account.format,
  });
  const selected = useMemo(() => {
    if (!settings.omit.includes("OAuth")) return picked;
    const next = new Set(picked);
    for (const item of items) if (item.kind === "oauth") next.delete(item.id);
    return next;
  }, [picked, items, settings.omit]);
  const required = useMemo(
    () =>
      settings.format === nativeFormat
        ? requiredItems(items, selected, settings)
        : undefined,
    [items, selected, settings],
  );
  const [sensitive, inspect] = useState(account.reviewExport);
  const [valueChoices, decide] = useState<Decisions>(new Map());
  const [approved, review] = useState<string[]>([]);
  const [result, setResult] = useState<ReturnType<typeof prepare>>();
  const [plan, revise] = useState(emptyReview);
  const [blocked, block] = useState<Diagnostic[]>();
  const reviewing = !!result || !!blocked;
  const [view, setView] = useState<Section>("Included items");
  const [request, filterRequest] = useState("");
  const [dismissed, setDismissed] = useState(snapshot.dismissed ?? []);
  function close() {
    c.dismissExchange();
  }
  function reset() {
    review([]);
    decide(new Map());
  }
  function exportOptions(patch: Partial<ExportOptions>) {
    reset();
    configure({ ...settings, ...patch });
  }
  function analyze(
    choices: Decisions,
    start = false,
    changes = plan,
    options = settings,
  ) {
    if (start) filterRequest("");
    const source = resolved(snapshot, changes);
    const selection = new Set(
      [...selected].filter((id) => !changes.omitted.has(id)),
    );
    const publishing =
      options.format.startsWith("OpenAPI") ||
      options.format === "Swagger UI ZIP";
    try {
      const next = prepare(source, selection, options, sensitive, choices);
      block(undefined);

      if (start)
        setView(
          next.exported.embedded.length ||
            Object.keys(next.exported.assets).length
            ? "Images"
            : "Included items",
        );
      setResult(next);
      decide(choices);
    } catch (err) {
      const message = err instanceof Error ? err.message : errorMessage(err);
      if (publishing) {
        try {
          const units = selectItems(source, selection, options, () => {});
          const roots = units.filter((u) => u.kind === "collection");
          if (roots.length === 1 && roots[0]) {
            const diagnostics = diagnose(
              units,
              roots[0].id,
              options.format.includes("3.1") ? "3.1.0" : "3.2.0",
            );
            if (diagnostics.some((d) => d.severity === "error")) {
              filterRequest("");
              block(diagnostics);
              setResult(undefined);
              setView("Documentation review");
              return;
            }
          }
        } catch {
          /* Show the original publication error below. */
        }
        setResult(undefined);
        block(undefined);
      }
      if (
        mode.view === "Export" &&
        settings.format !== initial.format &&
        /TGAM Native/.test(message)
      ) {
        task(async () => {
          if (
            await ask({
              title: "Cannot export selection",
              message,
              accept: "Switch to TGAM Native",
              cancel: "Back",
            })
          ) {
            setResult(undefined);
            exportOptions({ format: initial.format });
          }
        });
      } else problem(message, tr("Cannot export selection"));
    }
  }
  const exported = result?.exported;
  const findings = result?.findings ?? [];
  const assets = result?.exported.assets ?? {};
  const embedded = exported?.embedded ?? [];
  const imageKeys = [...embedded, ...Object.keys(assets)];
  const unreviewed = imageKeys.some((key) => !approved.includes(key));
  function section(label: Section, count?: number, title: Section = label) {
    return (
      <button
        aria-pressed={view === label}
        onClick={() => {
          if (label !== "Documentation review") filterRequest("");
          setView(label);
        }}
      >
        {labelText(title)}
        {count !== undefined && <span>{count}</span>}
      </button>
    );
  }
  const root = items.find(
    (item) => item.id === mode.id && selected.has(item.id),
  );
  const roots = items.filter(
    (item) =>
      selected.has(item.id) &&
      (item.kind === "collection" || item.kind === "environment"),
  );
  const diagnostics = blocked ?? exported?.diagnostics ?? [];
  const parents = useMemo(
    () =>
      diagnostics.length || plan.books.size || plan.omitted.size
        ? requiredItems(items, selected, settings)
        : undefined,
    [items, selected, settings, diagnostics.length, plan],
  );
  const api =
    roots.find((u) => u.kind === "collection") ??
    items.find((u) => u.kind === "collection" && parents?.has(u.id));
  const [applied, setApplied] = useState(false);
  const publishing =
    settings.format.startsWith("OpenAPI") ||
    settings.format === "Swagger UI ZIP";
  const warnings = exportWarnings(
    diagnostics,
    dismissed,
    exported,
    result?.skipped ?? [],
    request,
  );
  const requests =
    publishing && result && view === "Documentation review"
      ? items.filter(
          (u) =>
            u.kind === "request" &&
            (warnings.counts.has(u.id) || u.id === request),
        )
      : [];
  const paths = new Map(exported?.operations.map((op) => [op.id, op.path]));
  const documentation = api && (
    <DocumentationReview
      c={c}
      root={api.id}
      data={{ ...snapshot, dismissed }}
      onDismissals={setDismissed}
      plan={plan}
      committed={applied}
      done={() => {
        setApplied(true);
      }}
      findings={warnings.findings}
      task={task}
      change={(next, upgrade) => {
        const options: ExportOptions = upgrade
          ? { ...settings, format: "OpenAPI 3.2.0" }
          : settings;
        reset();
        revise(next);
        configure(options);
        analyze(new Map(), false, next, options);
      }}
    />
  );
  const notices = (
    <>
      {warnings.issues.map((issue) => (
        <p className="warning" key={issue}>
          {notice(issue)}
        </p>
      ))}
      {!!warnings.skipped.length && (
        <>
          <h3>
            {tr("Not included in") + " "}
            {settings.format}
          </h3>
          <ul>
            {warnings.skipped.map((item) => (
              <li key={item.id}>
                {item.name} · {labelText(item.kind)}
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
  const name =
    root?.name ??
    (roots.length === 1 ? roots[0]?.name : undefined) ??
    "workspace";
  const filename =
    (name
      .replace(/[^\w.-]/g, "_")
      .replace(/^\.+/, "")
      .slice(0, 80) || "tgam") +
    "." +
    (exported?.extension ?? "");
  async function save() {
    if (!exported || unreviewed) return;
    const { source } = exported;
    const { enabled, omitted, original } = exported.impacts;
    const credentials = sensitive
      ? findings
          .filter((f) => decision(f, valueChoices) !== "Clear")
          .map((f) => f.label)
      : [];
    if (
      (credentials.length ||
        enabled.length ||
        omitted.length ||
        original.length) &&
      !(await ask({
        title: "Continue with this export?",
        accept: "Continue",
        cancel: "Abort",
        groups: [
          { title: "Possible credentials retained", items: credentials },
          { title: "Requestly may run these disabled scripts", items: enabled },
          { title: "Scripts omitted", items: omitted },
          { title: "Original scripts replace local edits", items: original },
        ],
      }))
    )
      return;
    if (
      await download(filename, () =>
        exported.extension === "zip"
          ? portable(
              source,
              assets,
              settings.format === "Swagger UI ZIP",
              exported.yaml,
            )
          : source,
      )
    )
      close();
  }
  return (
    <>
      <header>
        <b>
          {reviewing
            ? tr("Review export")
            : mode.view === "ZIP"
              ? tr("Export Swagger UI")
              : tr("Export")}
        </b>
        <span>{reviewing ? tr("2 of 2") : tr("1 of 2")}</span>
      </header>
      {blocked ? (
        <div className="grid" inert={busy}>
          <div className="export-summary">
            <b>{settings.format}</b>
            <nav>{section("Documentation review", warnings.total)}</nav>
          </div>
          <div className="export-details">{documentation}</div>
        </div>
      ) : !result ? (
        <div className="grid" key="selection">
          <div className="export-options">
            {mode.view === "Export" ? (
              <label>
                {tr("Format")}
                {select(settings.format, formats, (v) => {
                  const format = v as ExportOptions["format"];
                  const publishing =
                    format.startsWith("OpenAPI") || format === "Swagger UI ZIP";
                  exportOptions(
                    publishing
                      ? { format, omit: [], strategy: initial.strategy }
                      : { format },
                  );
                })}
              </label>
            ) : (
              <b>{settings.format}</b>
            )}
            <details open>
              <summary>{tr("Options")}</summary>
              {check("Review sensitive values", sensitive, (on) => {
                reset();
                inspect(on);
              })}
              {settings.format !== nativeFormat && (
                <label>
                  {tr("JSON comments")}{" "}
                  {select(
                    settings.comments ?? "Source",
                    ["Source", "Effective"],
                    (v) => {
                      exportOptions({
                        comments: v === "Effective" ? "Effective" : "Source",
                      });
                    },
                  )}
                </label>
              )}
              {settings.format.startsWith("OpenAPI") &&
                check(
                  "Include image files (ZIP)",
                  !!settings.assetZip,
                  (assetZip) => {
                    exportOptions({ assetZip });
                  },
                )}
              {settings.format.startsWith("OpenAPI") &&
                check("YAML", settings.yaml, (yaml) => {
                  exportOptions({ yaml });
                })}
              {!settings.format.startsWith("OpenAPI") &&
                settings.format !== "Swagger UI ZIP" && (
                  <>
                    <label>
                      {tr("Structure")}
                      {select(
                        settings.strategy,
                        ["Preserve hierarchy", "Flatten"],
                        (strategy) => {
                          exportOptions({ strategy });
                        },
                      )}
                    </label>
                    {settings.format !== nativeFormat && (
                      <>
                        <label>
                          {tr("OAuth registration")}
                          {select(
                            settings.registration,
                            ["", "Web", "Desktop"],
                            (registration) => {
                              exportOptions({ registration });
                            },
                          )}
                        </label>
                        {check(
                          "Restore original vendor scripts",
                          settings.original,
                          (original) => {
                            exportOptions({ original });
                          },
                        )}
                      </>
                    )}
                    <h3>{tr("Exclude")}</h3>
                    {[
                      "Variables",
                      "Scripts",
                      "OAuth",
                      "Schemas",
                      "Internal docs",
                      "Examples",
                      "Publication",
                    ].map((x) => (
                      <div key={x}>
                        {check(x, settings.omit.includes(x), (on) => {
                          exportOptions({
                            omit: on
                              ? [...settings.omit, x]
                              : settings.omit.filter((y) => y !== x),
                          });
                        })}
                      </div>
                    ))}
                  </>
                )}
            </details>
          </div>
          <div className="tree-pane">
            <ExportTree
              tree={tree}
              selected={picked}
              required={required}
              omitOAuth={settings.omit.includes("OAuth")}
              change={(next) => {
                reset();
                mark(next);
              }}
            />
          </div>
        </div>
      ) : (
        <div className="grid" key="review" inert={busy}>
          <div className="export-summary">
            <b>{settings.format}</b>
            <nav aria-label={tr("Export review")}>
              {section("Included items", result.exported.included.size)}
              {publishing &&
                (!!diagnostics.length ||
                  warnings.total > 0 ||
                  !!plan.books.size ||
                  !!plan.omitted.size) &&
                section(
                  "Documentation review",
                  warnings.total,
                  warnings.total || request
                    ? "Warnings"
                    : "Documentation review",
                )}
              {sensitive && section("Sensitive values", findings.length)}
              {!!imageKeys.length &&
                section(
                  "Images",
                  imageKeys.filter((k) => !approved.includes(k)).length,
                )}
              {!publishing &&
                warnings.total > 0 &&
                section("Warnings", warnings.total)}
              {section("Output")}
            </nav>
          </div>
          <div
            className={
              view === "Included items" ? "tree-pane" : "export-details"
            }
            key={view}
          >
            {view === "Documentation review" && (
              <>
                {!!requests.length && (
                  <div className="warning-filter">
                    <label>
                      {tr("Filter by request")}
                      <select
                        value={request}
                        autoFocus={!!request}
                        onChange={(event) => {
                          filterRequest(event.target.value);
                        }}
                      >
                        <option value="">{tr("All requests")}</option>
                        {requests.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.request.method} · {u.name} {paths.get(u.id)} (
                            {warnings.counts.get(u.id) ?? 0})
                          </option>
                        ))}
                      </select>
                    </label>
                    {request && (
                      <button
                        type="button"
                        onClick={() => {
                          filterRequest("");
                        }}
                      >
                        {tr("Clear filter")}
                      </button>
                    )}
                  </div>
                )}
                {request && !warnings.counts.has(request) && (
                  <p role="status">
                    {tr("No active warnings for this request.")}
                  </p>
                )}
                {documentation}
                {notices}
              </>
            )}
            {view === "Included items" && (
              <ExportTree
                tree={tree}
                selected={selected}
                included={result.exported.included}
                warnings={
                  publishing
                    ? {
                        counts: warnings.counts,
                        show(id) {
                          filterRequest(id);
                          setView("Documentation review");
                        },
                      }
                    : undefined
                }
              />
            )}
            {view === "Sensitive values" && (
              <Sensitive
                findings={findings}
                choices={valueChoices}
                change={(next) => {
                  review([]);
                  analyze(next);
                }}
              />
            )}
            {view === "Warnings" && notices}
            {view === "Output" && (
              <Code
                label={tr("Export preview")}
                value={result.exported.source}
                lang={result.exported.yaml ? "YAML" : "JSON"}
              />
            )}
            {view === "Images" && (
              <ImageReview
                embedded={embedded}
                assets={assets}
                approved={approved}
                review={review}
              />
            )}
          </div>
        </div>
      )}
      <footer>
        <span>
          {result
            ? filename
            : String(new Set([...selected, ...(required ?? [])]).size) +
              " " +
              tr("selected")}
        </span>
        <button disabled={busy} onClick={close}>
          {tr("Cancel")}
        </button>
        <button
          disabled={busy || !reviewing}
          onClick={() => {
            setResult(undefined);
            block(undefined);
            revise(emptyReview());
            setApplied(false);
            reset();
          }}
        >
          {tr("Back")}
        </button>
        <button
          className="primary"
          data-width-label={reviewLabel}
          disabled={busy || !!blocked || (result ? unreviewed : !selected.size)}
          onClick={() => {
            if (result) task(save);
            else analyze(valueChoices, true);
          }}
        >
          <span>
            {busy
              ? tr("Working…")
              : !reviewing
                ? labelText(reviewLabel)
                : tr("Export file")}
          </span>
        </button>
      </footer>
    </>
  );
}

export function ImageReview({
  embedded,
  assets,
  approved,
  review,
}: Pick<ReturnType<typeof generate>, "embedded" | "assets"> & {
  approved: string[];
  review: (keys: string[]) => void;
}) {
  return (
    <>
      {embedded.map((url, i) => (
        <div key={i}>
          <img alt={tr("Embedded raster")} width="80" src={url} />
          {check(
            "Approve embedded image " + String(i + 1),
            approved.includes(url),
            (on) => {
              review(
                on ? [...approved, url] : approved.filter((k) => k !== url),
              );
            },
          )}
        </div>
      ))}
      {Object.entries(assets).map(([path, img]) => (
        <div key={path}>
          <img
            alt={path}
            width="80"
            src={"data:" + img.type + ";base64," + img.data}
          />
          {check("Approve image " + path, approved.includes(path), (on) => {
            review(
              on ? [...approved, path] : approved.filter((k) => k !== path),
            );
          })}
        </div>
      ))}
    </>
  );
}
