import { Variables } from "./Variables";
import { variableReview, importPlan, type Edits } from "./variableReview";
import { formatNumber, quantity, notice, tr, labelText, locale } from "../i18n";
import { account } from "../account-preferences";
import { decide as ask, problem, toast } from "../feedback";
import { reviewList, refreshAnalysis } from "./analysis";
import { ExportFlow } from "./export";
import { select, check, Sensitive } from "./options";
import { Code } from "../edit/Code";
import LocalReader from "./reader.worker?worker&inline";
import { useEffect, useMemo, useRef, useState } from "react";

import {
  type ImportRecord,
  type Snapshot,
  type Unit,
  validTree,
  equal,
} from "../../../../common/api/interchange";
import {
  type Choice,
  type Decisions,
  matchItems,
  plan,
} from "../../../../common/api/merge";
import { type Result } from "../../../../common/api/rest";
import type { Client } from "../client";
import {
  localExecution,
  desktop,
  errorMessage,
  RequestError,
} from "../platform";
import type { Source } from "./read";
import { definition, type Batch, defaults, json, type Options } from "./data";
import { scan, applyReview, type Decisions as ValueChoices } from "./review";
import "./book.less";

function reason(e: unknown) {
  return e instanceof Error ? e.message : errorMessage(e);
}
type ImportView =
  "Variables" | "Item" | "References" | "Sensitive values" | "Import log";
type Mode = NonNullable<Client["exchange"]>;
function attempt<T>(fn: () => T) {
  try {
    return { result: fn(), error: "" };
  } catch (e) {
    return { error: reason(e) };
  }
}
function ImportSource({
  applied,
  apply,
  sensitive,
  paste,
  type,
  analyze,
  load,
  destination,
  into,
  items,
  busy,
  hasPreview,
}: {
  applied: Options;
  apply: (options: Options, sensitive: boolean) => void;
  sensitive: boolean;
  paste: string;
  type: (text: string) => void;
  analyze: () => void;
  load: (files: FileList | null) => void;
  destination: string;
  into: (id: string) => void;
  items: Unit[];
  busy: boolean;
  hasPreview: boolean;
}) {
  const [options, setOptions] = useState(applied);
  const [reviewValues, inspect] = useState(sensitive);
  const changed = reviewValues !== sensitive || !equal(options, applied);
  function configure(patch: Partial<Options>) {
    setOptions({ ...options, ...patch });
  }
  return (
    <fieldset className="source-inputs" disabled={busy}>
      <div
        className="drop"
        onDragOver={(e) => {
          e.preventDefault();
        }}
        onDrop={(e) => {
          e.preventDefault();
          load(e.dataTransfer.files);
        }}
      >
        {tr("Drop JSON or YAML files here")}
        <input
          aria-label={tr("Import files")}
          type="file"
          multiple
          disabled={busy}
          onChange={(e) => {
            load(e.target.files);
            e.target.value = "";
          }}
        />
        <details>
          <summary>{tr("Folder with references")}</summary>
          <input
            type="file"
            multiple
            ref={(el) => {
              el?.setAttribute("webkitdirectory", "");
            }}
            onChange={(e) => {
              load(e.target.files);
            }}
          />
        </details>
      </div>
      <details className="paste-source">
        <summary>{tr("Paste JSON or YAML")}</summary>
        <Code
          label={tr("Paste JSON or YAML")}
          lang={/^\s*[[{]/.test(paste) ? "JSON" : "YAML"}
          value={paste}
          set={type}
        />
        <button className="primary" disabled={!paste.trim()} onClick={analyze}>
          {tr("Analyze")}
        </button>
      </details>
      <details className="import-options">
        <summary>{tr("Import options")}</summary>
        {check("Review sensitive values", reviewValues, inspect)}
        <details>
          <summary>{tr("Import limits")}</summary>
          {(
            [
              ["analysisSeconds", "Analysis timeout (s)", 3600],
              ["fileMiB", "Per file (MiB)", 512],
              ["totalMiB", "Total (MiB)", 1024],
              ["fileCount", "Files", 10000],
              ["definitionCount", "Definitions", 10000],
            ] as const
          ).map(([key, label, max]) => (
            <label key={key}>
              {tr(label)}
              <input
                type="number"
                min={1}
                max={max}
                value={options[key]}
                onChange={(e) => {
                  configure({
                    [key]: Math.min(
                      max,
                      Math.max(1, Math.floor(+e.target.value)),
                    ),
                  });
                }}
              />
            </label>
          ))}
        </details>
        {check(
          "Infer Content-Type for vendor bodies",
          options.implicit,
          (implicit) => {
            configure({ implicit });
          },
        )}
        {check(
          "Create environments from OpenAPI servers",
          options.serverEnvironments,
          (serverEnvironments) => {
            configure({ serverEnvironments });
          },
        )}
        {check("Set OpenAPI Content-Type", options.media, (media) => {
          configure({ media });
        })}
        <div className="option-fields">
          <label>
            {tr("OpenAPI grouping")}
            {select(options.group, ["Tags", "Paths", "Flat"], (v) => {
              configure({ group: v as Options["group"] });
            })}
          </label>
          <label>
            {tr("URL differences")}
            <select
              value={options.url}
              onChange={(e) => {
                configure({ url: e.target.value as Options["url"] });
              }}
            >
              <option value="Ask">{tr("Ask")}</option>
              <option value="Raw">{tr("Use URL")}</option>
              <option value="Structured">{tr("Use qryParams")}</option>
            </select>
          </label>
          <label>
            {tr("OAuth registration")}
            {select(
              options.registration,
              ["Both", "Web", "Desktop"],
              (registration) => {
                configure({ registration });
              },
            )}
          </label>
        </div>
        <div className="x-row">
          <button
            className="primary"
            disabled={!changed}
            onClick={() => {
              apply(options, reviewValues);
            }}
          >
            {tr("Apply")}
          </button>
          {changed && (
            <span className="tag">
              {hasPreview
                ? tr("Refresh the current preview")
                : tr("Use for the next analysis")}
            </span>
          )}
        </div>
      </details>
      <label>
        {tr("Destination")}
        <select
          value={destination}
          onChange={(e) => {
            into(e.target.value);
          }}
        >
          <option value="">{tr("Workspace")}</option>
          {items
            .filter((i) => ["folder", "collection"].includes(i.kind))
            .map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
              </option>
            ))}
        </select>
      </label>
    </fieldset>
  );
}

function Rename({
  value,
  save,
}: {
  value: string;
  save: (value: string) => void;
}) {
  const [draft, set] = useState(value);
  const valid =
    !!draft.trim() && draft.trim().length <= 150 && draft.trim() !== value;
  return (
    <form
      className="rename"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) save(draft.trim());
      }}
    >
      <label>
        {tr("Name")}
        <input
          aria-label={tr("Item name")}
          maxLength={150}
          value={draft}
          onChange={(e) => {
            set(e.target.value);
          }}
        />
      </label>
      <button type="submit" disabled={!valid}>
        {tr("Save name")}
      </button>
    </form>
  );
}
export function Exchange({ c, mode }: { c: Client; mode: Mode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [parsing, setParsing] = useState(false);
  const worker = useRef<Worker | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [history, setHistory] = useState<ImportRecord[]>([]);
  const [working, setBusy] = useState(false);
  function fail(message: string) {
    if (message)
      problem(
        message,
        mode.view === "Import"
          ? tr("Import failed")
          : exporting
            ? tr("Export failed")
            : tr("Exchange failed"),
      );
  }
  const busy = working || parsing;
  const [options, setOptions] = useState({
      ...defaults,
      group: account.grouping,
    }),
    [sources, file] = useState<Source[]>([]),
    [paste, type] = useState("");
  const [edits, editVariables] = useState<Edits>(new Map());
  const [batch, setBatch] = useState<Batch>();
  const [destination, into] = useState(mode.id);
  const [choices, choose] = useState<Decisions>({});
  const [changing, changeSource] = useState(false);
  const [original, remember] = useState<Batch>();
  const generatedIds = useRef(new Map<string, string>());
  const [wanted, show] = useState("");
  const [filter, setFilter] = useState("");
  const [search, setSearch] = useState("");
  const [view, setView] = useState<ImportView>("Item");
  const details = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  function openView(next: ImportView) {
    setView(next);
    const pane = details.current;
    const nav = pane?.querySelector("nav");
    pane?.scrollTo(
      0,
      nav && getComputedStyle(nav).position === "static" ? nav.clientHeight : 0,
    );
  }
  function selectItem(uid: string) {
    show(uid);
    openView("Item");
  }
  const [assigned] = useState(() => new Map<string, string>());
  const [sensitive, inspect] = useState(account.reviewImport);
  const [valueChoices, decide] = useState<ValueChoices>(new Map());
  const confirmation = useRef<HTMLDialogElement>(null);
  const [fatal, abort] = useState("");
  const dirty = c.tabs.filter((t) => t.modified);
  const importing = mode.view === "Import",
    logs = mode.view === "History",
    exporting = !importing && !logs;
  const get = () => c.call<Snapshot>("/exchange");
  useEffect(() => {
    let active = true;
    void Promise.all([
      c.call<Snapshot>("/exchange"),
      logs ? c.call<ImportRecord[]>("/imports") : [],
    ])
      .then(([s, h]) => {
        if (active) {
          setSnapshot(s);
          setHistory(h);
        }
      })
      .catch((e: unknown) => {
        if (active) abort(reason(e));
      });
    return () => {
      active = false;
      worker.current?.terminate();
    };
  }, [c, logs, mode.id]);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    if (fatal) confirmation.current?.showModal();
  }, [fatal]);
  function close() {
    c.dismissExchange();
  }
  function retarget(next: Decisions, updated = batch) {
    if (snapshot && batch && updated) {
      const before = matchItems(snapshot, batch, choices, destination).linked;
      const after = matchItems(snapshot, updated, next, destination).linked;
      for (const [id, value] of Object.entries(next)) {
        if (before.get(id) === after.get(id)) continue;
        const choice = { ...value };
        delete choice.fields;
        if (choice.mode === "keep" || choice.mode === "replace")
          delete choice.mode;
        next[id] = choice;
      }
    }
    choose(next);
  }
  function change(id: string, patch: Choice) {
    const next = { ...choices, [id]: { ...choices[id], ...patch } };
    if (patch.fields) choose(next);
    else retarget(next);
    advance();
  }
  function task(action: () => Promise<void>) {
    setBusy(true);

    void action()
      .catch((e: unknown) => {
        fail(reason(e));
      })
      .finally(() => {
        setBusy(false);
      });
  }
  function parse(
    input: Source[],
    refresh = false,
    nextOptions = options,
    nextSensitive = sensitive,
  ) {
    if (input.some((f) => f.content.length > nextOptions.fileMiB * 1048576)) {
      fail("Import size limit exceeded.");
      return;
    }
    setBusy(true);
    let w: Worker;
    try {
      w = desktop
        ? new LocalReader()
        : new Worker(new URL("./reader.worker.ts", import.meta.url), {
            type: "module",
          });
    } catch (e) {
      fail(reason(e));
      setBusy(false);
      return;
    }
    worker.current = w;
    setParsing(true);
    const finish = () => {
      clearTimeout(timer);
      w.terminate();
      worker.current = null;
      setParsing(false);
      setBusy(false);
    };
    const timer = setTimeout(() => {
      finish();
      fail("Analysis timed out. Adjust the import limits.");
    }, nextOptions.analysisSeconds * 1000);
    w.onerror = (e) => {
      finish();
      fail(e.message || "Cannot start file reader.");
    };
    w.onmessage = (
      e: MessageEvent<{
        batch?: Batch;
        generated: Map<string, string>;
        error?: string;
      }>,
    ) => {
      finish();
      const fresh = e.data.batch;
      if (!fresh) {
        fail(e.data.error ?? "Cannot analyze input.");
        return;
      }
      if (!fresh.items.length && !fresh.remote.length) {
        toast(tr("No supported items found."));
        return;
      }
      const next =
        refresh && original && batch
          ? refreshAnalysis(original, batch, fresh, choices)
          : { batch: fresh, choices: {} };
      generatedIds.current = e.data.generated;
      if (!refresh) editVariables(new Map());
      remember(fresh);
      file(input);
      setOptions(nextOptions);
      inspect(nextSensitive);
      if (!refresh || !nextSensitive) decide(new Map());
      choose(next.choices);
      setBatch(next.batch);
      changeSource(false);
      setFilter("");
      setSearch("");
      selectItem("");
    };
    w.postMessage({
      sources: input,
      options: { ...nextOptions, mergeSpec: refresh && !!batch?.mergeSpec },
      generated: refresh ? generatedIds.current : new Map<string, string>(),
    });
  }
  function load(input: FileList | null) {
    if (!input?.length || busy) return;
    const files = Array.from(input);
    if (
      files.length > options.fileCount ||
      files.some((f) => f.size > options.fileMiB * 1048576) ||
      files.reduce((n, f) => n + f.size, 0) > options.totalMiB * 1048576
    ) {
      fail("Check the selected file count and size limits.");
      return;
    }
    setBusy(true);
    void Promise.all(
      files.map(async (f) => ({
        name: f.webkitRelativePath || f.name,
        content: new TextDecoder("utf-8", { fatal: true }).decode(
          await f.arrayBuffer(),
        ),
      })),
    )
      .then((input) => {
        parse(input);
      })
      .catch((e: unknown) => {
        setBusy(false);
        fail(reason(e));
      });
  }
  const items = snapshot?.items ?? [];
  const findings = useMemo(() => {
    if (!sensitive || !batch) return [];
    return scan(batch.items).map((f) => {
      const choice = choices[f.scope];
      return choice?.mode === "keep" ||
        choice?.mode === "skip" ||
        Object.entries(choice?.fields ?? {}).some(
          ([key, v]) => key.includes(".variables") && v === "local",
        )
        ? { ...f, scope: "" }
        : f;
    });
  }, [sensitive, batch, choices]);
  const reviewed = useMemo(
    () =>
      batch && {
        ...batch,
        items: applyReview(
          batch.items,
          findings,
          valueChoices,
          snapshot?.items,
        ),
      },
    [batch, findings, valueChoices, snapshot],
  );
  const review = useMemo(
    () =>
      snapshot && reviewed
        ? variableReview(reviewed, snapshot, choices, edits, destination)
        : undefined,
    [snapshot, reviewed, choices, edits, destination],
  );
  const valuePanel = (
    <Sensitive
      findings={findings}
      choices={valueChoices}
      change={(next) => {
        decide(next);
      }}
    />
  );
  const planned = useMemo(
    () =>
      attempt(() =>
        snapshot && reviewed && review
          ? importPlan(
              reviewed,
              snapshot,
              choices,
              edits,
              assigned,
              destination,
              c.library.personal,
              review,
            )
          : undefined,
      ),
    [
      snapshot,
      reviewed,
      choices,
      assigned,
      destination,
      edits,
      review,
      c.library.personal,
    ],
  );
  const rows = planned.result?.rows ?? [],
    out = planned.result?.output;
  const proposed = new Map(
    [...items, ...(out?.changes ?? [])].map((i) => [i.id, i]),
  );
  function path(id: string | null) {
    const parts: string[] = [];
    while (id && parts.length < 34) {
      const item = proposed.get(id);
      if (!item) return "Unresolved";
      parts.unshift(item.name);
      id = item.parent;
    }
    return parts.join(" / ") || "Workspace";
  }
  const affected = new Set([
    ...(out?.changes.map((i) => i.id) ?? []),
    ...(out?.remove ?? []),
  ]);
  const drafts = dirty.filter((t) => logs || affected.has(t.item.id));
  const sourcing = importing && (!batch || changing);
  const { entries, counts, unresolved } = reviewList(
    rows,
    batch,
    choices,
    new Set(drafts.map((t) => t.item.id)),
    path,
  );
  const currentFilter = counts.get(filter)
    ? filter
    : !filter && unresolved
      ? "Needs review"
      : "All items";
  const term = search.trim().toLowerCase();
  const visible = entries.filter(
    (e) =>
      (currentFilter === "All items" ||
        (currentFilter === "Script warnings"
          ? e.issues.length > 0
          : e.status === currentFilter)) &&
      e.name.toLowerCase().includes(term),
  );
  const at = entries.findIndex((e) => e.id === wanted);
  const selectedItem =
    visible.find((e) => e.id === wanted) ??
    (at >= 0 ? visible.find((e) => e.index > at) : undefined) ??
    visible[0];
  const focus = selectedItem?.id ?? "";
  const row = selectedItem?.row;
  const mismatch = selectedItem?.url;
  const u = batch?.items.find((i) => i.id === focus);

  useEffect(() => {
    if (!focus || sourcing) return;
    list.current
      ?.querySelector('[aria-pressed="true"]')
      ?.scrollIntoView({ block: "nearest" });
    details.current?.scrollTo(0, 0);
  }, [focus, sourcing]);
  function resolveUrl(useAddress: boolean) {
    if (!batch || !mismatch || !u) return;
    setBatch({
      ...batch,
      items: batch.items.map((i) =>
        i === u
          ? {
              ...u,
              request: {
                ...u.request,
                params: useAddress ? mismatch.rawRows : mismatch.rows,
              },
            }
          : i,
      ),
      mismatches: batch.mismatches.filter((m) => m !== mismatch),
    });
    advance();
  }
  function advance() {
    if (!selectedItem?.blocked) return;
    show(focus);
    setSearch("");
    setFilter("");
  }
  const update = (i: Unit) => {
    show(i.id);
    if (i.id === focus) advance();
    if (!batch) return;
    const updated = {
      ...batch,
      items: batch.items.map((v) => (v.id === i.id ? i : v)),
    };
    const choice = { ...choices[i.id] };
    delete choice.fields;
    if (i.parent && items.some((v) => v.id === i.parent))
      choice.localParent = i.parent;
    else delete choice.localParent;
    retarget({ ...choices, [i.id]: choice }, updated);
    setBatch(updated);
  };
  async function commit(undo = "") {
    if (!snapshot || drafts.length) return;
    try {
      if (undo) await c.call("/imports/" + undo + "/undo", {});
      else if (out) await c.call("/exchange", out);
    } catch (e) {
      if (e instanceof RequestError && e.status === 409 && !undo) {
        const fresh = await get();
        const next = attempt(
          () =>
            reviewed &&
            plan(fresh, reviewed, choices, assigned, true, destination),
        ).result;
        const retained = { ...choices };
        for (const r of next?.rows ?? []) {
          const previous = rows.find((v) => v.uid === r.uid);
          if (
            json(previous?.local) !== json(r.local) ||
            json(previous?.item) !== json(r.item)
          )
            Reflect.deleteProperty(retained, r.uid);
        }
        choose(retained);
        editVariables(new Map());
        setSnapshot(fresh);

        fail(
          "Workspace changed. Preview refreshed. Review affected choices again.",
        );
        return;
      }
      throw e;
    }
    close();
    await c.refresh();
  }
  const problems = unresolved;
  const overwrites =
    rows.filter((r) => r.local && r.result).length +
    (out?.overrides?.filter((v) => v.revision).length ?? 0);
  const actionable = !!(
    affected.size ||
    out?.overrides?.length ||
    out?.privateEnvironments?.length
  );
  const issues = batch?.issues ?? [];

  const activeView =
    view === "Item" && !rows.length
      ? out?.privateEnvironments?.length || planned.result?.overrides.length
        ? "Variables"
        : batch?.remote.length
          ? "References"
          : "Import log"
      : view;
  function viewButton(label: ImportView, count?: number) {
    if (count === 0) return null;
    return (
      <button
        aria-pressed={activeView === label}
        onClick={() => {
          openView(label);
        }}
      >
        {labelText(label)}
        {count !== undefined && " (" + String(count) + ")"}
      </button>
    );
  }
  if (exporting)
    return (
      <dialog
        className="exchange export-flow"
        ref={dialog}
        onCancel={(e) => {
          e.preventDefault();
          if (!busy) close();
        }}
      >
        {snapshot ? (
          <ExportFlow
            c={c}
            mode={mode}
            snapshot={snapshot}
            busy={busy}
            task={task}
          />
        ) : (
          <>
            <header>
              <b>{fatal ? tr("Cannot load workspace") : tr("Loading…")}</b>
            </header>
            {fatal && <p className="blocked">{notice(fatal)}</p>}
            <footer>
              <button onClick={close}>
                {fatal ? tr("Close") : tr("Cancel")}
              </button>
            </footer>
          </>
        )}
      </dialog>
    );
  return (
    <dialog
      className={importing ? "exchange import-review" : "exchange"}
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy || worker.current) close();
      }}
    >
      <header>
        <b>{logs ? tr("Import history") : tr("Import")}</b>
        <span>
          {snapshot
            ? tr("Workspace revision") + " " + String(snapshot.version)
            : tr("Loading…")}
        </span>
        {importing && batch && !sourcing && !!batch.specItems?.length && (
          <div className="spec-merge">
            {check(
              "Merge Swagger and OpenAPI requests",
              !!batch.mergeSpec,
              (mergeSpec) => {
                setBatch({ ...batch, mergeSpec });
                setOptions({ ...options, mergeSpec });
                choose({});
                editVariables(new Map());
                setFilter("");
                show("");
              },
            )}
            <small>
              {tr(
                "A changed or reused operationId can cause a missed or incorrect match.",
              )}
            </small>
          </div>
        )}
        {importing && batch && !sourcing && (
          <button
            disabled={busy}
            onClick={() => {
              changeSource(true);
            }}
          >
            {tr("Change source")}
          </button>
        )}
        {!importing && (
          <button disabled={busy && !parsing} onClick={close}>
            {tr("Cancel")}
          </button>
        )}
      </header>
      {sourcing ? (
        <div className="source-stage">
          {batch && (
            <p className="source-label">
              {tr("Current source ·") + " "}
              {sources.map((f) => f.name).join(", ")}
            </p>
          )}

          <ImportSource
            applied={options}
            sensitive={sensitive}
            paste={paste}
            type={type}
            busy={busy}
            hasPreview={!!batch}
            load={load}
            destination={destination}
            items={items}
            into={(id) => {
              into(id);
              choose({});
              editVariables(new Map());
            }}
            analyze={() => {
              parse([
                {
                  name: paste.trimStart().startsWith("{")
                    ? "paste.json"
                    : "paste.yaml",
                  content: paste,
                },
              ]);
            }}
            apply={(opts, on) => {
              if (batch) parse(sources, true, opts, on);
              else {
                setOptions(opts);
                inspect(on);
              }
            }}
          />
        </div>
      ) : (
        <div className="grid">
          <div className={importing ? "import-items" : undefined}>
            {importing && (
              <>
                <div className="list-tools">
                  <input
                    type="search"
                    aria-label={tr("Search items")}
                    placeholder={tr("Search items")}
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      selectItem("");
                    }}
                  />
                  <select
                    aria-label={tr("Filter items")}
                    value={currentFilter}
                    onChange={(e) => {
                      setFilter(e.target.value);
                      selectItem("");
                    }}
                  >
                    {[...counts].map(([key, count]) => (
                      <option value={key} key={key} disabled={!count}>
                        {labelText(key)} ({formatNumber(count)})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="item-list" ref={list}>
                  {!visible.length && <p>{tr("No matching items")}</p>}
                  {visible.map((entry) => (
                    <div
                      key={entry.id}
                      className={"pick " + (entry.id === focus ? "active" : "")}
                    >
                      <button
                        data-import-id={entry.id}
                        aria-pressed={entry.id === focus}
                        onClick={() => {
                          selectItem(entry.id);
                        }}
                      >
                        <span>
                          {entry.name}
                          {entry.childCount !== undefined && (
                            <small>
                              {labelText(entry.row.item.kind)} ·{" "}
                              {quantity("items", entry.childCount)}
                            </small>
                          )}
                        </span>
                        {!!entry.issues.length && (
                          <span
                            role="img"
                            className="warning"
                            aria-label={tr("Script warnings")}
                            title={tr("Script warnings")}
                          >
                            ⚠
                          </span>
                        )}
                        <span className={entry.blocked ? "blocked" : "tag"}>
                          {labelText(entry.status)}
                        </span>
                      </button>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
          <div ref={details} className={importing ? "review-pane" : undefined}>
            {importing && batch && (
              <nav className="review-views" aria-label={tr("Import review")}>
                {!!rows.length && viewButton("Item")}
                {viewButton("Variables")}
                {viewButton("References", batch.remote.length)}
                {sensitive && viewButton("Sensitive values")}
                {viewButton("Import log", issues.length)}
              </nav>
            )}
            {importing && planned.error && (
              <p className="blocked" role="status">
                {notice(planned.error)}
              </p>
            )}
            {!!drafts.length && (
              <p className="warning drafts">
                {tr("Unsaved changes ·") + " "}
                {drafts.map((t) => t.item.name).join(", ")}
              </p>
            )}
            {(!importing || activeView === "Import log") &&
              issues.map((x, n) => (
                <p className="warning" key={n}>
                  {notice(x)}
                </p>
              ))}
            {logs ? (
              history.length ? (
                history.map((h) => (
                  <article key={h.id}>
                    {h.label} · {new Date(h.created).toLocaleString(locale())}
                    {" " + tr("· Revision") + " "}
                    {h.version}{" "}
                    {h.undone
                      ? tr("Undone")
                      : h.version === snapshot?.version && (
                          <button
                            disabled={busy || !!drafts.length}
                            onClick={() => {
                              task(async () => {
                                if (
                                  await ask({
                                    title: "Undo import?",
                                    message: h.label,
                                    accept: "Undo import",
                                  })
                                )
                                  await commit(h.id);
                              });
                            }}
                          >
                            {tr("Undo import")}
                          </button>
                        )}
                  </article>
                ))
              ) : (
                tr("No imports yet.")
              )
            ) : (
              <>
                {activeView === "References" &&
                  batch?.remote.map((url) => (
                    <article key={url}>
                      <code>{url}</code>
                      <button
                        disabled={busy}
                        onClick={() => {
                          task(async () => {
                            const result = await c.call<Result>("/transfer", {
                              method: "GET",
                              address: url,
                              body: "",
                              headers: [],
                            });
                            if (result.status !== 200)
                              throw Error(
                                "Reference returned HTTP " +
                                  String(result.status),
                              );
                            parse(
                              [...sources, { name: url, content: result.body }],
                              true,
                            );
                          });
                        }}
                      >
                        {tr("Fetch once via") + " "}
                        {desktop
                          ? tr("desktop")
                          : localExecution()
                            ? tr("Local Connector")
                            : tr("server")}
                      </button>
                    </article>
                  ))}
                {activeView === "Item" && !row && (
                  <p>{tr("No matching items")}</p>
                )}
                {activeView === "Variables" && review && (
                  <Variables
                    c={c}
                    review={review}
                    overrides={planned.result?.overrides ?? []}
                    edits={edits}
                    update={editVariables}
                  />
                )}
                {activeView === "Sensitive values" && sensitive && valuePanel}
                {row && (
                  <article
                    className="item-review"
                    hidden={activeView !== "Item"}
                  >
                    <b>
                      {labelText(row.item.kind)} ·{" "}
                      {choices[focus]?.name || row.item.name}
                    </b>{" "}
                    <span className={selectedItem.blocked ? "blocked" : "tag"}>
                      {labelText(selectedItem.status)}
                    </span>
                    {row.blocked && (
                      <p className="blocked">{notice(row.blocked)}</p>
                    )}
                    {selectedItem.draft && (
                      <p className="blocked">{tr("Unsaved changes")}</p>
                    )}
                    {mismatch && (
                      <article className="url-choice">
                        <p>URL</p>
                        <pre>{mismatch.raw}</pre>
                        <p>{tr("URL using qryParams")}</p>
                        <pre>{mismatch.structured}</pre>
                        <div className="x-row">
                          <button
                            onClick={() => {
                              resolveUrl(true);
                            }}
                          >
                            {tr("Use URL")}
                          </button>
                          <button
                            onClick={() => {
                              resolveUrl(false);
                            }}
                          >
                            {tr("Use qryParams")}
                          </button>
                        </div>
                      </article>
                    )}
                    {selectedItem.issues.map((issue, i) => (
                      <article className="script-warning" key={i}>
                        <strong className="warning">
                          ⚠{" "}
                          {issue.phase === "pre"
                            ? tr("Pre-request")
                            : tr("Post-response")}{" "}
                          {tr("script")}
                        </strong>
                        <pre>{issue.expression}</pre>
                        <p>{notice(issue.message)}</p>
                      </article>
                    ))}
                    <div className="x-row">
                      {select(
                        choices[focus]?.mode === "merge" && !row.local
                          ? "Import"
                          : (choices[focus]?.mode ??
                              (row.local ? "merge" : "Import")),
                        [
                          ...(row.local ? ["merge"] : ["Import"]),
                          "skip",
                          ...(row.local ? ["keep", "replace"] : []),
                          ...(row.item.kind === "workspace" ? [] : ["copy"]),
                        ],
                        (v) => {
                          change(focus, {
                            mode: (v === "Import" ? "merge" : v) as NonNullable<
                              Choice["mode"]
                            >,
                          });
                        },
                      )}
                    </div>
                    {u && (
                      <Rename
                        key={json([focus, choices[focus]?.name, u.name])}
                        value={choices[focus]?.name ?? u.name}
                        save={(name) => {
                          change(focus, { name });
                        }}
                      />
                    )}
                    {u &&
                      (u.kind === "folder" ||
                        u.kind === "request" ||
                        u.kind === "environment") &&
                      batch && (
                        <label>
                          {tr("Parent")}
                          <select
                            value={
                              u.kind === "environment" &&
                              choices[focus]?.environmentParent !== undefined
                                ? (choices[focus].environmentParent ??
                                  "workspace")
                                : (u.parent ?? "")
                            }
                            onChange={(e) => {
                              if (u.kind === "environment")
                                change(focus, {
                                  environmentParent:
                                    e.target.value === "workspace"
                                      ? null
                                      : e.target.value || null,
                                });
                              else
                                update({
                                  ...u,
                                  parent: e.target.value || null,
                                });
                            }}
                          >
                            {u.kind === "environment" ? (
                              <>
                                {!u.parent && (
                                  <option value="" disabled>
                                    {tr("Default ·") + " "}
                                    {path(row.item.parent)}
                                  </option>
                                )}
                                <option value="workspace">
                                  {tr("Workspace")}
                                </option>
                              </>
                            ) : (
                              <option value="">{tr("Use destination")}</option>
                            )}
                            {[
                              ...batch.items,
                              ...items.filter(
                                (i) => !batch.items.some((b) => b.id === i.id),
                              ),
                            ]
                              .filter(
                                (i) =>
                                  i.id !== u.id &&
                                  (i.kind === "folder" ||
                                    i.kind === "collection"),
                              )
                              .map((i) => (
                                <option key={i.id} value={i.id}>
                                  {i.name} · {i.id.slice(0, 8)}
                                </option>
                              ))}
                          </select>
                        </label>
                      )}
                    {row.diff.map((d) => (
                      <article key={d.path}>
                        <strong>{d.path}</strong>
                        <div className="versions">
                          {(["local", "incoming"] as const).map((side) => (
                            <div key={side}>
                              <pre>
                                {d[side] === undefined
                                  ? tr("Absent")
                                  : json(d[side])}
                              </pre>
                              <button
                                aria-pressed={
                                  choices[focus]?.fields?.[d.path] === side
                                }
                                className={
                                  choices[focus]?.fields?.[d.path] === side
                                    ? "primary"
                                    : ""
                                }
                                onClick={() => {
                                  change(focus, {
                                    fields: {
                                      ...choices[focus]?.fields,
                                      [d.path]: side,
                                    },
                                  });
                                }}
                              >
                                {tr("Use") + " "}
                                {labelText(side)}
                              </button>
                            </div>
                          ))}
                        </div>
                      </article>
                    ))}
                    {u &&
                      !u.personal &&
                      !u.settings.variables.some((v) => v.secure) && (
                        <Incoming
                          key={json(u)}
                          u={u}
                          update={update}
                          fail={fail}
                        />
                      )}
                    <details>
                      <summary>{tr("Local and proposed versions")}</summary>
                      <div className="versions">
                        <pre>{json(row.local)}</pre>
                        <pre>{json(row.result ?? row.local)}</pre>
                      </div>
                    </details>
                  </article>
                )}
              </>
            )}
          </div>
        </div>
      )}

      <dialog
        className="import-confirm"
        ref={confirmation}
        onCancel={(e) => {
          e.stopPropagation();
          if (fatal) close();
        }}
      >
        {fatal ? (
          <>
            <h3>{tr("Cannot load workspace")}</h3>
            <p>{notice(fatal)}</p>
            <button onClick={close}>{tr("Close")}</button>
          </>
        ) : (
          <>
            <h3>{tr("Confirm import")}</h3>
            {overwrites > 0 && (
              <details>
                <summary>
                  {tr("Update") + " "}
                  {overwrites}
                </summary>
                <ul>
                  {out?.overrides
                    ?.filter((v) => v.revision)
                    .map((v) => (
                      <li key={JSON.stringify([v.environment, v.key])}>
                        {tr("Personal override")} · {v.key}
                      </li>
                    ))}
                  {rows
                    .filter((r) => r.local && r.result)
                    .map((r) => (
                      <li key={r.uid}>{path(r.local?.id ?? null)}</li>
                    ))}
                </ul>
              </details>
            )}
            <button
              onClick={() => {
                confirmation.current?.close();
              }}
            >
              {tr("Back to review")}
            </button>
            <button
              className="primary"
              onClick={() => {
                confirmation.current?.close();
                task(() => commit());
              }}
            >
              {tr("Confirm import")}
            </button>
          </>
        )}
      </dialog>
      <footer>
        {sourcing && busy && <span>{tr("Analyzing…")}</span>}
        {!sourcing && out && (
          <span>
            {!actionable && !problems ? (
              tr("No changes to apply")
            ) : (
              <>
                {out.changes.length +
                  (out.privateEnvironments?.length ?? 0) +
                  (out.overrides?.length ?? 0)}
                {" " + tr("changes ·") + " "}
                {problems}
                {" " + tr("unresolved")}
              </>
            )}
          </span>
        )}
        {importing ? (
          <button disabled={busy && !parsing} onClick={close}>
            {tr("Cancel")}
          </button>
        ) : null}
        {sourcing && batch && (
          <button
            className="primary"
            disabled={busy}
            onClick={() => {
              changeSource(false);
            }}
          >
            {tr("Back to review")}
          </button>
        )}
        {!logs && !sourcing && (
          <button
            className="primary"
            disabled={busy || !snapshot || !out || !!problems || !actionable}
            onClick={() => {
              if (overwrites || out?.remove.length)
                confirmation.current?.showModal();
              else task(() => commit());
            }}
          >
            {busy ? tr("Working…") : tr("Apply import")}
          </button>
        )}
      </footer>
    </dialog>
  );
}

function Incoming({
  u,
  update,
  fail,
}: {
  u: Unit;
  update: (unit: Unit) => void;
  fail: (error: string) => void;
}) {
  const [value, set] = useState(() => json(u));
  return (
    <details>
      <summary>{tr("Inspect or edit incoming JSON")}</summary>
      <Code
        label={tr("Incoming definition")}
        value={value}
        set={set}
        lang="JSON"
      />
      <button
        type="button"
        onClick={() => {
          try {
            const candidate: unknown = JSON.parse(value);
            if (
              !validTree(candidate) ||
              !definition(candidate) ||
              candidate.id !== u.id ||
              candidate.externalId !== u.externalId ||
              candidate.kind !== u.kind
            )
              throw Error("Keep the item identity and type.");
            update(candidate);
          } catch (e) {
            fail(reason(e));
          }
        }}
      >
        {tr("Update preview")}
      </button>
    </details>
  );
}
