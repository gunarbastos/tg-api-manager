import { reviewList, refreshAnalysis } from "./analysis";
import { forPreview, references } from "./assets";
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
  plan,
} from "../../../../common/api/merge";
import { field, type Result } from "../../../../common/api/rest";
import type { Client } from "../client";
import { desktop, errorMessage, RequestError } from "../platform";
import type { Source } from "./read";
import { definition, type Batch, defaults, json, type Options } from "./data";
import {
  formats,
  initial,
  generate,
  selectItems,
  download,
  portable,
  type ExportOptions,
} from "./write";
import {
  scan,
  applyReview,
  decision,
  type Finding,
  type Action,
  type Decisions as ValueChoices,
} from "./review";
import "./book.less";

function reason(e: unknown) {
  return e instanceof Error ? e.message : errorMessage(e);
}
type ImportView = "Item" | "References" | "Sensitive values" | "Import log";
type Mode = NonNullable<Client["exchange"]>;
function select(
  value: string,
  options: readonly string[],
  change: (value: string) => void,
) {
  return (
    <select
      value={value}
      onChange={(e) => {
        change(e.target.value);
      }}
    >
      {options.map((x) => (
        <option key={x}>{x}</option>
      ))}
    </select>
  );
}
function check(label: string, on: boolean, change: (on: boolean) => void) {
  return (
    <label className="pick">
      <input
        type="checkbox"
        checked={on}
        onChange={(e) => {
          change(e.target.checked);
        }}
      />
      {label}
    </label>
  );
}
function attempt<T>(fn: () => T) {
  try {
    return { result: fn(), error: "" };
  } catch (e) {
    return { error: reason(e) };
  }
}
function branch(items: Unit[], id: string) {
  const ids = new Set(id ? [id] : items.map((i) => i.id));
  for (let n = 0; n < 34; n++) {
    const before = ids.size;
    for (const i of items) if (i.parent && ids.has(i.parent)) ids.add(i.id);
    if (ids.size === before) break;
  }
  return ids;
}
function Templates({
  unit,
  items,
  change,
}: {
  unit: Unit;
  items: Unit[];
  change: (unit: Unit) => void;
}) {
  const chain = [unit];
  for (let i = 0; i < 33; i++) {
    const parent = items.find((x) => x.id === chain.at(-1)?.parent);
    if (!parent || chain.includes(parent)) break;
    chain.push(parent);
  }
  const missing = new Set<string>();
  const execution = [
    unit.request,
    unit.settings.headers,
    unit.settings.auth,
    unit.settings.variables,
    unit.oauth,
  ];
  for (const m of json(execution).matchAll(/\{\{([^{}]+)\}\}/g)) {
    const name = m[1]?.trim();
    if (
      name &&
      !chain.some((row) =>
        row.settings.variables.some((v) => v.enabled && v.key === name),
      )
    )
      missing.add(name);
  }
  const scope = chain.find((i) =>
    ["collection", "folder", "environment", "workspace"].includes(i.kind),
  );
  return missing.size ? (
    <details>
      <summary>{missing.size} variables outside this definition</summary>
      <p>
        Check workspace, environment and personal values. Keep templates for
        later or add an empty shared variable and edit its value in the preview.
      </p>
      {[...missing].map((k) => (
        <div className="x-row" key={k}>
          <code>{k}</code>
          {scope && (
            <button
              onClick={() => {
                change({
                  ...scope,
                  settings: {
                    ...scope.settings,
                    variables: [
                      ...scope.settings.variables.filter((v) => v.key !== k),
                      field(k),
                    ],
                  },
                });
              }}
            >
              Add to {scope.name}
            </button>
          )}
        </div>
      ))}
    </details>
  ) : null;
}
function Sensitive({
  findings,
  choices,
  change,
}: {
  findings: Finding[];
  choices: ValueChoices;
  change: (choices: ValueChoices) => void;
}) {
  const groups = Map.groupBy(findings, (f) => f.value);
  function actions(list: Finding[], bulk = false) {
    const eligible = (f: Finding, action: Action) =>
      !f.manual && (action !== "Extract to variable" || !!f.scope);
    const apply = (action: Action) => {
      const next = new Map(choices);
      for (const f of list) {
        if (f.manual || (!f.scope && action === "Extract to variable"))
          continue;
        next.set(f.id, { action, value: f.value });
      }
      change(next);
    };
    return (
      <div className="x-row">
        {(["Keep", "Extract to variable", "Clear"] as const).map((action) => (
          <button
            key={action}
            disabled={!list.some((f) => eligible(f, action))}
            aria-pressed={
              list.some((f) => eligible(f, action)) &&
              list.every(
                (f) => !eligible(f, action) || decision(f, choices) === action,
              )
            }
            onClick={() => {
              apply(action);
            }}
          >
            {bulk && action === "Extract to variable"
              ? "Extract all to variables"
              : action + (bulk ? " all" : "")}
          </button>
        ))}
      </div>
    );
  }
  return (
    <section className="sensitive">
      <h3>
        {groups.size} possible credentials · {findings.length} occurrences
      </h3>
      <p>
        Values are kept unless you change them. Extraction moves a literal to a
        shared folder or collection variable. It remains visible to members and
        in exports. Clear removes the literal from this operation.
      </p>
      <p>
        Bulk actions affect eligible fields only. Check scripts, original copies
        and unrecognized bodies manually. Existing variables and references are
        left alone.
      </p>
      {actions(findings, true)}
      {[...groups.values()].map((list) => {
        const first = list[0];
        if (!first) return null;
        const occurrence = (f: Finding) => (
          <div key={f.id}>
            {f.label}
            {f.manual ? (
              <p>Manual review only</p>
            ) : (
              <>
                {!f.scope && <p>Extraction unavailable in this scope.</p>}
                {actions([f])}
              </>
            )}
          </div>
        );
        return (
          <article key={first.id}>
            {list.length === 1 ? (
              occurrence(first)
            ) : (
              <>
                <strong>
                  {first.key} · {list.length} occurrences
                </strong>
                {actions(list)}
                <details>
                  <summary>Review occurrences</summary>
                  {list.map(occurrence)}
                </details>
              </>
            )}
            <details>
              <summary>Reveal original value</summary>
              <pre>{first.value}</pre>
            </details>
          </article>
        );
      })}
    </section>
  );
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
        Drop JSON or YAML files here
        <input
          aria-label="Import files"
          type="file"
          multiple
          disabled={busy}
          onChange={(e) => {
            load(e.target.files);
            e.target.value = "";
          }}
        />
        <details>
          <summary>Folder with references</summary>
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
        <summary>Paste JSON or YAML</summary>
        <Code
          label="Paste JSON or YAML"
          lang={/^\s*[[{]/.test(paste) ? "JSON" : "YAML"}
          value={paste}
          set={type}
        />
        <button className="primary" disabled={!paste.trim()} onClick={analyze}>
          Analyze
        </button>
      </details>
      <details className="import-options">
        <summary>Import options</summary>
        {check("Review sensitive values", reviewValues, inspect)}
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
            OpenAPI grouping
            {select(options.group, ["Tags", "Paths", "Flat"], (v) => {
              configure({ group: v as Options["group"] });
            })}
          </label>
          <label>
            URL differences
            <select
              value={options.url}
              onChange={(e) => {
                configure({ url: e.target.value as Options["url"] });
              }}
            >
              <option>Ask</option>
              <option value="Raw">Use URL</option>
              <option value="Structured">Use qryParams</option>
            </select>
          </label>
          <label>
            OAuth registration
            {select(
              options.registration,
              ["Both", "Web", "Desktop"],
              (registration) => {
                configure({ registration });
              },
            )}
          </label>
          <label>
            Stable OpenAPI identity (optional)
            <input
              value={options.apiKey}
              onChange={(e) => {
                configure({ apiKey: e.target.value });
              }}
            />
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
            Apply
          </button>
          {changed && (
            <span className="tag">
              {hasPreview
                ? "Refresh the current preview"
                : "Use for the next analysis"}
            </span>
          )}
        </div>
      </details>
      <label>
        Destination
        <select
          value={destination}
          onChange={(e) => {
            into(e.target.value);
          }}
        >
          <option value="">Workspace</option>
          {items
            .filter((i) => ["folder", "collection"].includes(i.kind))
            .map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
              </option>
            ))}
        </select>
      </label>
      <p className="tag">
        Files stay on this device during analysis. References require selected
        files or individual approval. No scripts run.
      </p>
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
        Name
        <input
          aria-label="Item name"
          maxLength={150}
          value={draft}
          onChange={(e) => {
            set(e.target.value);
          }}
        />
      </label>
      <button type="submit" disabled={!valid}>
        Save name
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
  const [working, setBusy] = useState(false),
    [error, fail] = useState("");
  const busy = working || parsing;
  const [options, setOptions] = useState(defaults),
    [sources, file] = useState<Source[]>([]),
    [paste, type] = useState("");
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
  const [sensitive, inspect] = useState(false);
  const [valueChoices, decide] = useState<ValueChoices>(new Map());
  const confirmation = useRef<HTMLDialogElement>(null);
  const [fatal, abort] = useState("");
  const [approved, review] = useState<string[]>([]);
  const [ack, accept] = useState(false);
  const [selected, mark] = useState(new Set<string>());
  const [settings, setSettings] = useState<ExportOptions>({
    ...initial,
    format:
      mode.view === "ZIP"
        ? "Swagger UI ZIP"
        : mode.view === "Preview"
          ? "OpenAPI 3.2.0"
          : initial.format,
  });

  const [reveal, see] = useState(false);
  const [name, rename] = useState("tgam");
  const dirty = c.tabs.filter((t) => t.modified);
  const importing = mode.view === "Import",
    logs = mode.view === "History",
    preview = mode.view === "Preview";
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
          mark(branch(s.items, mode.id));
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
  function reset() {
    review([]);
    accept(false);
    fail("");
    see(false);
  }
  function change(id: string, patch: Choice) {
    reset();
    choose({ ...choices, [id]: { ...choices[id], ...patch } });
    advance();
  }
  function exportOptions(patch: Partial<ExportOptions>) {
    reset();
    setSettings({ ...settings, ...patch });
  }
  function task(action: () => Promise<void>) {
    setBusy(true);
    fail("");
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
    reset();
    if (input.some((f) => f.content.length > 33554432)) {
      fail("Input exceeds 32 MiB.");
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
      fail("Parsing exceeded 30 seconds. Select fewer files.");
    }, 30000);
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
        fail(fresh.issues.join(" ") || "No supported items found.");
        return;
      }
      const next =
        refresh && original && batch
          ? refreshAnalysis(original, batch, fresh, choices)
          : { batch: fresh, choices: {} };
      generatedIds.current = e.data.generated;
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
      options: nextOptions,
      generated: refresh ? generatedIds.current : new Map<string, string>(),
    });
  }
  function load(input: FileList | null) {
    if (!input?.length || busy) return;
    const files = Array.from(input);
    if (
      files.length > 1000 ||
      files.some((f) => f.size > 33554432) ||
      files.reduce((n, f) => n + f.size, 0) > 134217728
    ) {
      fail("Select up to 1,000 files, 32 MiB each and 128 MiB total.");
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
  const detected = useMemo(() => {
    if (!sensitive || logs) return [];
    if (importing) return scan(batch?.items ?? []);
    if (!snapshot) return [];
    return (
      attempt(() => scan(selectItems(snapshot, selected, settings, [])))
        .result ?? []
    );
  }, [batch, sensitive, snapshot, settings, selected, importing, logs]);
  const findings = useMemo(
    () =>
      detected.map((f) => {
        const choice = choices[f.scope];
        return (
          importing
            ? choice?.mode === "keep" ||
              choice?.mode === "skip" ||
              Object.entries(choice?.fields ?? {}).some(
                ([key, v]) => key.includes(".variables") && v === "local",
              )
            : settings.omit.includes("Variables") ||
              settings.format.startsWith("OpenAPI") ||
              settings.format === "Swagger UI ZIP"
        )
          ? { ...f, scope: "" }
          : f;
      }),
    [detected, choices, settings, importing],
  );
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
  const valuePanel = (
    <Sensitive
      findings={findings}
      choices={valueChoices}
      change={(next) => {
        reset();
        decide(next);
      }}
    />
  );
  const optIn = (
    <label className="pick">
      <input
        type="checkbox"
        checked={sensitive}
        onChange={(e) => {
          const on = e.target.checked;
          reset();
          inspect(on);
          decide(new Map());
        }}
      />
      Review sensitive values
    </label>
  );
  const planned = useMemo(
    () =>
      attempt(() =>
        snapshot && reviewed
          ? plan(
              snapshot,
              { ...reviewed, version: "1.3", format: "TGAM" },
              choices,
              assigned,
              true,
              destination,
            )
          : undefined,
      ),
    [snapshot, reviewed, choices, assigned, destination],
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
  const generated = attempt(() =>
    snapshot && !importing && !logs
      ? generate(snapshot, selected, settings, (units) =>
          applyReview(units, findings, valueChoices, snapshot.items),
        )
      : undefined,
  );
  const exported = generated.result;
  const data = exported?.data;
  const paths = references(
    exported && Object.keys(exported.assets).length ? data : undefined,
  );
  const assets = Object.fromEntries(
    Object.entries(exported?.assets ?? {}).filter(([path]) => paths.has(path)),
  );
  const embedded = exported?.embedded ?? [];
  const unreviewed = [...embedded, ...Object.keys(assets)].some(
    (k) => !approved.includes(k),
  );
  const source = exported?.source;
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
    reset();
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
    reset();
    setBatch({
      ...batch,
      items: batch.items.map((v) => (v.id === i.id ? i : v)),
    });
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
            plan(
              fresh,
              { ...reviewed, format: "TGAM", version: "1.3" },
              choices,
              assigned,
              true,
              destination,
            ),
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
        setSnapshot(fresh);
        accept(false);
        fail(
          "Workspace changed. Preview refreshed. Review affected choices again.",
        );
        return;
      }
      throw e;
    }
    close();
    await c.refresh();
    c.report(undo ? "Import undone." : "Import applied.");
  }
  async function save() {
    if (!exported || !source || unreviewed) return;
    if (preview) {
      close();
      c.preview(forPreview(data, assets));
      return;
    }
    const filename =
      (name.replace(/[^\w.-]/g, "_").slice(0, 80) || "tgam") +
      "." +
      exported.extension;
    if (
      await download(
        filename,
        exported.extension === "zip"
          ? await portable(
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
  const problems = unresolved;
  const overwrites = rows.filter((r) => r.local && r.result).length;
  const actionable = !!(affected.size || out?.links.length);
  const issues = batch?.issues ?? exported?.issues ?? [];

  const activeView =
    view === "Item" && !rows.length
      ? batch?.remote.length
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
        {label}
        {count !== undefined && " (" + String(count) + ")"}
      </button>
    );
  }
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
        <b>
          {logs
            ? "Import history"
            : preview
              ? "Review Swagger UI"
              : mode.view === "ZIP"
                ? "Export Swagger UI"
                : mode.view}
        </b>
        <span>
          {snapshot
            ? "Workspace revision " + String(snapshot.version)
            : "Loading…"}
        </span>
        {importing && batch && !sourcing && (
          <button
            disabled={busy}
            onClick={() => {
              reset();
              changeSource(true);
            }}
          >
            Change source
          </button>
        )}
        {!importing && (
          <button disabled={busy && !parsing} onClick={close}>
            Cancel
          </button>
        )}
      </header>
      {sourcing ? (
        <div className="source-stage">
          {batch && (
            <p className="source-label">
              Current source · {sources.map((f) => f.name).join(", ")}
            </p>
          )}
          {error && (
            <p role="status" className="blocked">
              {error}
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
              reset();
              into(id);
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
                reset();
              }
            }}
          />
        </div>
      ) : (
        <div className="grid">
          <div className={importing ? "import-items" : undefined}>
            {logs ? (
              <p>
                Only the last import can be undone. Later workspace changes
                prevent undo.
              </p>
            ) : importing ? (
              <>
                <div className="list-tools">
                  <input
                    type="search"
                    aria-label="Search items"
                    placeholder="Search items"
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      selectItem("");
                    }}
                  />
                  <select
                    aria-label="Filter items"
                    value={currentFilter}
                    onChange={(e) => {
                      setFilter(e.target.value);
                      selectItem("");
                    }}
                  >
                    {[...counts].map(([key, count]) => (
                      <option value={key} key={key} disabled={!count}>
                        {key} ({count})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="item-list" ref={list}>
                  {!visible.length && <p>No matching items</p>}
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
                          {entry.description && (
                            <small>{entry.description}</small>
                          )}
                        </span>
                        {!!entry.issues.length && (
                          <span
                            role="img"
                            className="warning"
                            aria-label="Script warnings"
                            title="Script warnings"
                          >
                            ⚠
                          </span>
                        )}
                        <span className={entry.blocked ? "blocked" : "tag"}>
                          {entry.status}
                        </span>
                      </button>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <>
                {optIn}
                {!preview && mode.view !== "ZIP" && (
                  <label>
                    Format
                    {select(settings.format, formats, (v) => {
                      exportOptions({ format: v as ExportOptions["format"] });
                    })}
                  </label>
                )}
                {!settings.format.startsWith("TGAM") && (
                  <label>
                    JSON comments{" "}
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
                  !preview &&
                  check(
                    "ZIP with managed images",
                    !!settings.assetZip,
                    (assetZip) => {
                      exportOptions({ assetZip });
                    },
                  )}
                {settings.format.startsWith("OpenAPI") &&
                  !preview &&
                  check("YAML", settings.yaml, (yaml) => {
                    exportOptions({ yaml });
                  })}
                {!settings.format.startsWith("OpenAPI") &&
                  settings.format !== "Swagger UI ZIP" && (
                    <details>
                      <summary>Portability and exclusions</summary>
                      {select(
                        settings.strategy,
                        ["Preserve hierarchy", "Flatten"],
                        (strategy) => {
                          exportOptions({ strategy });
                        },
                      )}
                      {!settings.format.startsWith("TGAM") && (
                        <>
                          <label>
                            OAuth registration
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
                          {check(
                            "Omit " + x,
                            settings.omit.includes(x),
                            (on) => {
                              exportOptions({
                                omit: on
                                  ? [...settings.omit, x]
                                  : settings.omit.filter((y) => y !== x),
                              });
                            },
                          )}
                        </div>
                      ))}
                    </details>
                  )}
                <p>
                  Saved versions only. Required ancestors and OAuth references
                  are included automatically.
                </p>
                <button
                  onClick={() => {
                    reset();
                    mark(new Set());
                  }}
                >
                  Clear selection
                </button>
                <button
                  onClick={() => {
                    reset();
                    mark(branch(items, ""));
                  }}
                >
                  Select all
                </button>
                {items.map((i) => (
                  <div key={i.id}>
                    {check(
                      i.kind +
                        " · " +
                        (i.kind === "environment"
                          ? path(i.parent) + " / "
                          : "") +
                        i.name,
                      selected.has(i.id),
                      (on) => {
                        reset();
                        const ids = new Set(selected);
                        for (const id of branch(items, i.id))
                          if (on) ids.add(id);
                          else ids.delete(id);
                        mark(ids);
                      },
                    )}
                  </div>
                ))}
              </>
            )}
          </div>
          <div ref={details} className={importing ? "review-pane" : undefined}>
            {importing && batch && (
              <nav className="review-views" aria-label="Import review">
                {!!rows.length && viewButton("Item")}
                {viewButton("References", batch.remote.length)}
                {sensitive && viewButton("Sensitive values")}
                {viewButton("Import log", issues.length)}
              </nav>
            )}
            {importing && (error || planned.error) && (
              <p className="blocked" role="status">
                {error || planned.error}
              </p>
            )}
            {!!dirty.length && (
              <p className="warning drafts">
                Unsaved drafts remain local.{" "}
                {dirty.map((t) => t.item.name).join(", ")}.{" "}
                {drafts.length > 0 &&
                  "Resolve affected drafts before applying."}
              </p>
            )}
            {embedded.map((url, i) => (
              <div key={i}>
                <img alt="Embedded raster" width="80" src={url} />
                {check(
                  "Approve embedded image " + String(i + 1),
                  approved.includes(url),
                  (on) => {
                    review(
                      on
                        ? [...approved, url]
                        : approved.filter((k) => k !== url),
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
                {check(
                  "Approve image " + path,
                  approved.includes(path),
                  (on) => {
                    review(
                      on
                        ? [...approved, path]
                        : approved.filter((k) => k !== path),
                    );
                  },
                )}
              </div>
            ))}
            {(!importing || activeView === "Import log") &&
              issues.map((x, n) => (
                <p className="warning" key={n}>
                  {x}
                </p>
              ))}
            {logs ? (
              history.length ? (
                history.map((h) => (
                  <article key={h.id}>
                    {h.label} · {new Date(h.created).toLocaleString()} ·
                    Revision {h.version}{" "}
                    {h.undone
                      ? "Undone"
                      : h.version === snapshot?.version && (
                          <button
                            disabled={busy || !!drafts.length || !ack}
                            onClick={() => {
                              task(() => commit(h.id));
                            }}
                          >
                            Undo import
                          </button>
                        )}
                  </article>
                ))
              ) : (
                "No imports yet."
              )
            ) : importing ? (
              <>
                {activeView === "References" && (
                  <p>
                    Files stay on this device during analysis. References
                    require selected files or individual approval. No scripts
                    run.
                  </p>
                )}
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
                        Fetch once via {desktop ? "desktop" : "server"}
                      </button>
                    </article>
                  ))}
                {activeView === "Item" && !row && (
                  <p>No matching items. Change the filter or search.</p>
                )}
                {activeView === "Sensitive values" && sensitive && valuePanel}
                {row && (
                  <article
                    className="item-review"
                    hidden={activeView !== "Item"}
                  >
                    <b>
                      {row.item.kind} · {choices[focus]?.name || row.item.name}
                    </b>{" "}
                    <span className={selectedItem.blocked ? "blocked" : "tag"}>
                      {selectedItem.status}
                    </span>
                    {row.blocked && <p className="blocked">{row.blocked}</p>}
                    {selectedItem.draft && (
                      <p className="blocked">
                        Save or discard the affected draft before applying.
                      </p>
                    )}
                    {mismatch && (
                      <article className="url-choice">
                        <p className="blocked">
                          The URL and qryParams disagree. Choose which values to
                          import.
                        </p>
                        <p>URL</p>
                        <pre>{mismatch.raw}</pre>
                        <p>URL using qryParams</p>
                        <pre>{mismatch.structured}</pre>
                        <div className="x-row">
                          <button
                            onClick={() => {
                              resolveUrl(true);
                            }}
                          >
                            Use URL
                          </button>
                          <button
                            onClick={() => {
                              resolveUrl(false);
                            }}
                          >
                            Use qryParams
                          </button>
                        </div>
                      </article>
                    )}
                    {selectedItem.issues.map((issue, i) => (
                      <article className="script-warning" key={i}>
                        <strong className="warning">
                          ⚠{" "}
                          {issue.phase === "pre"
                            ? "Pre-request"
                            : "Post-response"}{" "}
                          script
                        </strong>
                        <pre>{issue.expression}</pre>
                        <p>{issue.message}</p>
                      </article>
                    ))}
                    <div className="x-row">
                      {select(
                        choices[focus]?.mode ??
                          (row.deletion ? "keep" : "merge"),
                        row.deletion
                          ? ["keep", "delete"]
                          : [
                              "merge",
                              "skip",
                              ...(row.local ? ["keep", "replace"] : []),
                              ...(row.item.kind === "workspace"
                                ? []
                                : ["copy"]),
                            ],
                        (v) => {
                          change(focus, {
                            mode: v as NonNullable<Choice["mode"]>,
                          });
                        },
                      )}
                      {!row.deletion && row.item.kind !== "workspace" && (
                        <select
                          aria-label="Associate with existing"
                          value={choices[focus]?.target ?? ""}
                          onChange={(e) => {
                            reset();
                            choose({
                              ...choices,
                              [focus]: { target: e.target.value },
                            });
                            advance();
                          }}
                        >
                          <option value="">Automatic identity</option>
                          {items
                            .filter((i) => i.kind === row.item.kind)
                            .map((i) => (
                              <option value={i.id} key={i.id}>
                                {i.name} · {i.id.slice(0, 8)}
                              </option>
                            ))}
                        </select>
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
                    {u && batch && (
                      <Templates unit={u} items={batch.items} change={update} />
                    )}
                    {u &&
                      (u.kind === "folder" ||
                        u.kind === "request" ||
                        u.kind === "environment") &&
                      batch && (
                        <label>
                          Parent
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
                                    Default · {path(row.item.parent)}
                                  </option>
                                )}
                                <option value="workspace">Workspace</option>
                              </>
                            ) : (
                              <option value="">Use destination</option>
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
                        <details>
                          <summary>Common base</summary>
                          <pre>{json(d.base)}</pre>
                        </details>
                        <div className="versions">
                          {(["local", "incoming"] as const).map((side) => (
                            <div key={side}>
                              <pre>{json(d[side])}</pre>
                              <button
                                className={
                                  choices[focus]?.fields?.[d.path] === side
                                    ? "primary"
                                    : ""
                                }
                                onClick={() => {
                                  if (
                                    d.path === "Entire item" ||
                                    d.path === "Deleted locally"
                                  )
                                    change(focus, {
                                      mode:
                                        side === "local" ? "keep" : "replace",
                                    });
                                  else
                                    change(focus, {
                                      fields: {
                                        ...choices[focus]?.fields,
                                        [d.path]: side,
                                      },
                                    });
                                }}
                              >
                                Use {side}
                              </button>
                            </div>
                          ))}
                        </div>
                      </article>
                    ))}
                    {u && (
                      <Incoming
                        key={json(u)}
                        u={u}
                        update={update}
                        fail={fail}
                      />
                    )}
                    <details>
                      <summary>Local and proposed versions</summary>
                      <div className="versions">
                        <pre>{json(row.local)}</pre>
                        <pre>{json(row.result ?? row.local)}</pre>
                      </div>
                    </details>
                  </article>
                )}
              </>
            ) : (
              exported && (
                <>
                  {sensitive && valuePanel}
                  <button
                    onClick={() => {
                      see(!reveal);
                    }}
                  >
                    {reveal ? "Hide" : "Inspect"} output
                  </button>
                  {reveal && (
                    <Code
                      label="Export preview"
                      value={source ?? ""}
                      lang={exported.yaml ? "YAML" : "JSON"}
                    />
                  )}
                  {!preview && (
                    <label>
                      File name
                      <div className="x-row">
                        <input
                          value={name}
                          onChange={(e) => {
                            rename(e.target.value);
                          }}
                        />
                        .{exported.extension}
                      </div>
                    </label>
                  )}
                </>
              )
            )}
          </div>
        </div>
      )}
      {!importing && (error || generated.error) && (
        <div role="alert">{error || generated.error}</div>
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
            <h3>Cannot load workspace</h3>
            <p>{fatal}</p>
            <button onClick={close}>Close</button>
          </>
        ) : (
          <>
            <h3>Apply changes to existing items?</h3>
            <p>
              {overwrites} existing items will change and{" "}
              {out?.remove.length ?? 0} will be deleted.
            </p>
            <button
              onClick={() => {
                confirmation.current?.close();
              }}
            >
              Back to review
            </button>
            <button
              className="primary"
              onClick={() => {
                confirmation.current?.close();
                task(() => commit());
              }}
            >
              Confirm import
            </button>
          </>
        )}
      </dialog>
      <footer>
        {sourcing && busy && <span>Analyzing…</span>}
        {!sourcing && out && (
          <span>
            {!actionable && !problems ? (
              "No changes to apply"
            ) : (
              <>
                {out.changes.length} changes · {out.remove.length} deletions ·{" "}
                {problems} unresolved
              </>
            )}
          </span>
        )}
        {importing ? (
          <button disabled={busy && !parsing} onClick={close}>
            Cancel
          </button>
        ) : (
          check(
            logs ? "Confirm undo" : "Reviewed contents and format limitations",
            ack,
            accept,
          )
        )}
        {sourcing && batch && (
          <button
            className="primary"
            disabled={busy}
            onClick={() => {
              reset();
              changeSource(false);
            }}
          >
            Back to review
          </button>
        )}
        {!logs && !sourcing && (
          <button
            className="primary"
            disabled={
              busy ||
              (!importing && !ack) ||
              !snapshot ||
              (importing
                ? !out || !!problems || !actionable
                : unreviewed || !source || !selected.size)
            }
            onClick={() => {
              if (importing && (overwrites || out?.remove.length))
                confirmation.current?.showModal();
              else task(() => (importing ? commit() : save()));
            }}
          >
            {busy
              ? "Working…"
              : importing
                ? "Apply import"
                : preview
                  ? "Open preview"
                  : "Export file"}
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
      <summary>Inspect or edit incoming JSON</summary>
      <Code label="Incoming definition" value={value} set={set} lang="JSON" />
      <button
        type="button"
        onClick={() => {
          try {
            const candidate: unknown = JSON.parse(value);
            if (
              !validTree(candidate) ||
              !definition(candidate) ||
              candidate.id !== u.id ||
              candidate.kind !== u.kind
            )
              throw Error("Keep the item identity and type.");
            update(candidate);
          } catch (e) {
            fail(reason(e));
          }
        }}
      >
        Update preview
      </button>
    </details>
  );
}
