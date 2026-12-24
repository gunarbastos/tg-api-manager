import { forPreview, references } from "./assets";
import { Code } from "../edit/Code";
import LocalReader from "./reader.worker?worker&inline";
import { useEffect, useRef, useState } from "react";
import { stringify } from "yaml";
import {
  type ImportRecord,
  type Snapshot,
  type Unit,
  validTree,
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
  download,
  portable,
  type ExportOptions,
} from "./write";
import { scan, replace } from "./review";
import "./book.less";

function reason(e: unknown) {
  return e instanceof Error ? e.message : errorMessage(e);
}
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
  data,
  update,
}: {
  data: unknown;
  update: (p: string[], v: string) => void;
}) {
  const findings = scan(data);
  return findings.length ? (
    <article>
      <strong className="warning">{findings.length} possible secrets</strong>
      <p>
        Review each value before sharing. Replacements change only this
        operation. Inspect raw URL rows, examples and script copies too.
      </p>
      {findings.map((f) => (
        <div className="x-row" key={json(f.path)}>
          <code>{f.label}</code>
          <button
            onClick={() => {
              update(f.path, "{{PRIVATE_VALUE}}");
            }}
          >
            Use placeholder
          </button>
          <button
            onClick={() => {
              update(f.path, "");
            }}
          >
            Clear
          </button>
        </div>
      ))}
    </article>
  ) : null;
}
export function Exchange({ c, mode }: { c: Client; mode: Mode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [parsing, setParsing] = useState(false);
  const worker = useRef<Worker | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [history, setHistory] = useState<ImportRecord[]>([]);
  const [busy, setBusy] = useState(false),
    [error, fail] = useState("");
  const [options, setOptions] = useState(defaults),
    [sources, file] = useState<Source[]>([]),
    [paste, type] = useState("");
  const [batch, setBatch] = useState<Batch>();
  const [destination, into] = useState(mode.id);
  const [choices, choose] = useState<Decisions>({});
  const [focus, show] = useState("");
  const [assigned] = useState(() => new Map<string, string>());
  const [activate, enable] = useState(false);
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
  const [redacted, edit] = useState<unknown>();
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
        if (active) fail(reason(e));
      });
    return () => {
      active = false;
      worker.current?.terminate();
    };
  }, [c, logs, mode.id]);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  function close() {
    c.dismissExchange();
  }
  function reset() {
    review([]);
    accept(false);
    edit(undefined);
    fail("");
    see(false);
  }
  function change(id: string, patch: Choice) {
    reset();
    choose({ ...choices, [id]: { ...choices[id], ...patch } });
  }
  function configure(patch: Partial<Options>) {
    reset();
    setOptions({ ...options, ...patch });
    setBatch(undefined);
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
  function parse(input: Source[]) {
    reset();
    file(input);
    choose({});
    enable(false);
    setBatch(undefined);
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
    w.onmessage = (e: MessageEvent<{ batch?: Batch; error?: string }>) => {
      finish();
      setBatch(e.data.batch);
      show(e.data.batch?.items[0]?.id ?? "");
      fail(e.data.error ?? "");
    };
    w.postMessage({ sources: input, options });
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
    type("");
    void Promise.all(
      files.map(async (f) => ({
        name: f.webkitRelativePath || f.name,
        content: new TextDecoder("utf-8", { fatal: true }).decode(
          await f.arrayBuffer(),
        ),
      })),
    )
      .then(parse)
      .catch((e: unknown) => {
        setBusy(false);
        fail(reason(e));
      });
  }
  const items = snapshot?.items ?? [];
  const planned = attempt(() =>
    snapshot && batch
      ? plan(
          snapshot,
          { ...batch, version: "1.3", format: "TGAM" },
          choices,
          assigned,
          activate,
          destination,
        )
      : undefined,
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
  const row = rows.find((r) => r.uid === focus);
  const affected = new Set([
    ...(out?.changes.map((i) => i.id) ?? []),
    ...(out?.remove ?? []),
  ]);
  const drafts = dirty.filter((t) => logs || affected.has(t.item.id));
  const generated = attempt(() =>
    snapshot && !importing && !logs
      ? generate(snapshot, selected, settings)
      : undefined,
  );
  const exported = generated.result;
  const data = redacted ?? exported?.data;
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
  const source =
    redacted === undefined
      ? exported?.source
      : exported?.yaml
        ? stringify(data)
        : json(data);
  const u = batch?.items.find((i) => i.id === focus);
  const update = (i: Unit) => {
    show(i.id);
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
            batch &&
            plan(
              fresh,
              { ...batch, format: "TGAM", version: "1.3" },
              choices,
              assigned,
              activate,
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
  const problems = rows.filter((r) => r.blocked).length;
  const issues = batch?.issues ?? exported?.issues ?? [];
  return (
    <dialog
      className="exchange"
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
        <button disabled={busy && !parsing} onClick={close}>
          Cancel
        </button>
      </header>
      <div className="grid">
        <div>
          {logs ? (
            <p>
              Only the last import can be undone. Later workspace changes
              prevent undo.
            </p>
          ) : importing ? (
            <>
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
              <details open={!sources.length}>
                <summary>Paste JSON or YAML</summary>
                <Code
                  label="Paste JSON or YAML"
                  lang={/^\s*[[{]/.test(paste) ? "JSON" : "YAML"}
                  value={paste}
                  set={type}
                />{" "}
              </details>
              <details open={!batch}>
                <summary>Import options</summary>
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
                {check(
                  "Map shared script writes to session",
                  options.privateWrites,
                  (privateWrites) => {
                    configure({ privateWrites });
                  },
                )}
                <label>
                  OpenAPI grouping
                  {select(options.group, ["Tags", "Paths", "Flat"], (v) => {
                    configure({ group: v as Options["group"] });
                  })}
                </label>
                <label>
                  URL differences
                  {select(options.url, ["Ask", "Raw", "Structured"], (v) => {
                    configure({ url: v as Options["url"] });
                  })}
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
              </details>
              <button
                disabled={busy || (!paste && !sources.length)}
                onClick={() => {
                  parse(
                    paste
                      ? [
                          {
                            name: paste.trimStart().startsWith("{")
                              ? "paste.json"
                              : "paste.yaml",
                            content: paste,
                          },
                        ]
                      : sources,
                  );
                }}
              >
                Analyze
              </button>
              <label>
                Destination
                <select
                  value={destination}
                  onChange={(e) => {
                    reset();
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
              {rows.map((r) => (
                <div
                  key={r.uid}
                  className={"pick " + (focus === r.uid ? "active" : "")}
                >
                  <button
                    onClick={() => {
                      show(r.uid);
                    }}
                  >
                    {r.item.kind === "environment" &&
                      path((r.result ?? r.local ?? r.item).parent) + " / "}
                    {r.item.name}{" "}
                    <span className={r.blocked ? "blocked" : "tag"}>
                      {r.blocked ? "Needs review" : r.status}
                    </span>
                  </button>
                </div>
              ))}
            </>
          ) : (
            <>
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
                        {check("Omit " + x, settings.omit.includes(x), (on) => {
                          exportOptions({
                            omit: on
                              ? [...settings.omit, x]
                              : settings.omit.filter((y) => y !== x),
                          });
                        })}
                      </div>
                    ))}
                  </details>
                )}
              <p>
                Saved versions only. Required ancestors and OAuth references are
                included automatically.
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
                      (i.kind === "environment" ? path(i.parent) + " / " : "") +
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
        <div>
          {!!dirty.length && (
            <p className="warning">
              Unsaved drafts remain local.{" "}
              {dirty.map((t) => t.item.name).join(", ")}.{" "}
              {drafts.length > 0 && "Resolve affected drafts before applying."}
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
          {issues.map((x, n) => (
            <p className="warning" key={n}>
              {x}
            </p>
          ))}
          {logs ? (
            history.length ? (
              history.map((h) => (
                <article key={h.id}>
                  {h.label} · {new Date(h.created).toLocaleString()} · Revision{" "}
                  {h.version}{" "}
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
              <p>
                Files stay on this device during analysis. References require
                selected files or individual approval. No scripts run.
              </p>
              {batch?.remote.map((url) => (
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
                            "Reference returned HTTP " + String(result.status),
                          );
                        parse([
                          ...sources,
                          { name: url, content: result.body },
                        ]);
                      });
                    }}
                  >
                    Fetch once via {desktop ? "desktop" : "server"}
                  </button>
                </article>
              ))}
              {batch?.mismatches.map((m, k) => (
                <article key={k}>
                  URL mismatch<pre>{m.raw}</pre>
                  <pre>{m.structured}</pre>
                  {["Raw", "Structured"].map((v) => (
                    <button
                      key={v}
                      onClick={() => {
                        reset();
                        setBatch({
                          ...batch,
                          items: batch.items.map((i) =>
                            i.id === m.id
                              ? {
                                  ...i,
                                  request: {
                                    ...i.request,
                                    params: v === "Raw" ? m.rawRows : m.rows,
                                  },
                                }
                              : i,
                          ),
                          mismatches: batch.mismatches.filter((x) => x !== m),
                        });
                      }}
                    >
                      Use {v}
                    </button>
                  ))}
                </article>
              ))}
              {batch && (
                <Sensitive
                  data={batch.items}
                  update={(path, v) => {
                    reset();
                    setBatch({
                      ...batch,
                      items: replace(batch.items, path, v),
                    });
                  }}
                />
              )}
              {row && (
                <article>
                  <strong>
                    {row.item.kind} · {row.item.name}
                  </strong>{" "}
                  <span className="tag">{row.status}</span>
                  <div className="x-row">
                    {select(
                      choices[focus]?.mode ?? (row.deletion ? "keep" : "merge"),
                      row.deletion
                        ? ["keep", "delete"]
                        : [
                            "merge",
                            "skip",
                            ...(row.local ? ["keep", "replace"] : []),
                            ...(row.item.kind === "workspace" ? [] : ["copy"]),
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
                    <label>
                      Name
                      <input
                        value={choices[focus]?.name ?? u.name}
                        onChange={(e) => {
                          change(focus, { name: e.target.value });
                        }}
                      />
                    </label>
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
                              update({ ...u, parent: e.target.value || null });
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
                  <p className="blocked">{row.blocked}</p>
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
                                    mode: side === "local" ? "keep" : "replace",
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
                    <Incoming key={json(u)} u={u} update={update} fail={fail} />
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
              {batch?.items.some((i) => i.settings.scripts) &&
                check(
                  "Retain enabled state of trusted native scripts",
                  activate,
                  (v) => {
                    reset();
                    enable(v);
                  },
                )}
            </>
          ) : (
            exported && (
              <>
                <Sensitive
                  data={data}
                  update={(path, v) => {
                    review([]);
                    edit(replace(data, path, v));
                    accept(false);
                  }}
                />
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
      <div role="alert">{error || planned.error || generated.error}</div>
      <footer>
        {out && (
          <span>
            {out.changes.length} changes · {out.remove.length} deletions ·{" "}
            {problems} unresolved
          </span>
        )}
        {check(
          logs
            ? "Confirm undo"
            : importing
              ? "Reviewed changes, scripts and shared values"
              : "Reviewed contents, losses and possible secrets",
          ack,
          accept,
        )}
        {!logs && (
          <button
            className="primary"
            disabled={
              busy ||
              !ack ||
              !snapshot ||
              (importing
                ? !out ||
                  !!problems ||
                  !!drafts.length ||
                  !!batch?.mismatches.length ||
                  !(affected.size || out.links.length)
                : unreviewed || !source || !selected.size)
            }
            onClick={() => {
              task(() => (importing ? commit() : save()));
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
