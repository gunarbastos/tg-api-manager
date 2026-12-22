import { Hex } from "../edit/Hex";
import { Code } from "../edit/Code";
import { detect } from "../edit/language";
import { binary } from "../files";
import { promote } from "./payload";
import { useState } from "react";
import { Markdown, Description } from "../edit/Markdown";
import type { Client, Tab } from "../client";
import { Rows, Body, Auth } from "../fields";
import {
  field,
  methods,
  newItem,
  type Definition,
  type Entry,
  type Field,
} from "../../../../common/api/rest";
import { editUrl, urlText, pathRows } from "../../../../common/api/prepare";
import type {
  Book,
  Example,
  Publication,
  Parameter,
  Model,
} from "../../../../common/api/interchange";
import { infer, fragment } from "./spec";
import { obj, str, list, json, uid } from "./data";

interface Props {
  c: Client;
  t: Tab;
}
function update({ c, t }: Props, b: Partial<Book>) {
  c.edit(t, {
    settings: { ...t.item.settings, book: { ...t.item.settings.book, ...b } },
  });
}
export function capture(props: Props, fromSend = false) {
  const { t, c } = props,
    { request, settings } = fromSend && t.sent ? t.sent : t.item;
  const examples = t.item.settings.book?.examples ?? [];
  const result = fromSend ? t.result : null;
  const e: Example = {
    id: uid(),
    publication: "None",
    description: "",
    name: result
      ? "HTTP " + String(result.status)
      : "Example " + String(examples.length + 1),
    input: { request, headers: settings.headers },
  };
  if (result)
    e.output = {
      status: result.status,
      reason: result.statusText ?? "",
      headers: result.headers
        .filter(
          ([k]) =>
            !/^(?:set-cookie|authorization|proxy-authorization)$/i.test(k),
        )
        .map(([k, v]) => field(k, v)),
      ...(binary(result) || result.truncated
        ? { bytes: result.bytes, hex: "" }
        : {}),
      body: binary(result) || result.truncated ? "" : result.body,
    };
  update(props, { examples: [...examples, e] });
  c.patch(t, { pane: "Examples" });
}
export function Paths({
  d,
  change,
}: {
  d: Definition;
  change: (a: Partial<Definition>) => void;
}) {
  const paths = pathRows(d.base, d.paths);
  return paths.length ? (
    <>
      <h3>Path parameters</h3>
      {paths.map((p, i) => {
        const set = (v: Partial<Field>) => {
          change({
            paths: paths.map((f, j) => (i === j ? { ...f, ...v } : f)),
          });
        };
        return (
          <div className="x-row" key={p.key}>
            <b>{p.key}</b>
            <input
              aria-label={"Path value " + p.key}
              placeholder={p.unset ? "Unset" : "Empty"}
              value={p.value}
              onChange={(e) => {
                set({ value: e.target.value, unset: false });
              }}
            />
            <Description
              id={"path" + p.key}
              value={p.description}
              set={(description) => {
                set({ description });
              }}
            />
            <label>
              <input
                type="checkbox"
                checked={!p.literal}
                onChange={() => {
                  set({ literal: !p.literal });
                }}
              />
              Encode
            </label>
            <button
              onClick={() => {
                set({ unset: !p.unset, value: "" });
              }}
            >
              {p.unset ? "Set empty" : "Unset"}
            </button>
          </div>
        );
      })}
    </>
  ) : null;
}
function publication(e: Example, set: (v: Example) => void) {
  return (
    <select
      aria-label={"Publish " + e.name}
      value={e.publication}
      onChange={(x) => {
        set({ ...e, publication: x.target.value as Example["publication"] });
      }}
    >
      <option>None</option>
      {e.input && e.output && <option>Full</option>}
      {e.input && <option>Request Only</option>}
      {e.output && <option>Response Only</option>}
    </select>
  );
}
export function Examples({ c, t }: Props) {
  const examples = t.item.settings.book?.examples ?? [];
  const save = (entries: Example[]) => {
    update({ c, t }, { examples: entries });
  };
  return (
    <div className="book">
      <p className="note">
        Review captured data before saving. Examples are shared. Publication
        defaults to None.
      </p>
      {!t.example && (
        <button
          onClick={() => {
            capture({ c, t });
          }}
        >
          + New example
        </button>
      )}
      {t.example && !examples.some((e) => e.id === t.example) && (
        <p>Example removed. Reopen the request.</p>
      )}
      {examples.map((e, i) => {
        if (t.example && t.example !== e.id) return null;
        const set = (next: Example) => {
          save(examples.map((x) => (x === e ? next : x)));
        };
        const remove = (key: "input" | "output") => {
          const copy = { ...e };
          Reflect.deleteProperty(copy, key);
          if (key === "input") delete copy.publicInput;
          else delete copy.publicOutput;
          set({ ...copy, publication: "None" });
        };
        const request = (
          input: NonNullable<Example["input"]>,
          key: "input" | "publicInput",
        ) => {
          const d = input.request,
            change = (v: Partial<Definition>) => {
              set({ ...e, [key]: { ...input, request: { ...d, ...v } } });
            };
          return (
            <>
              <div className="x-row">
                <select
                  value={d.method}
                  onChange={(x) => {
                    change({ method: x.target.value as Definition["method"] });
                  }}
                >
                  {methods.map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
                <input
                  value={urlText(d)}
                  onChange={(x) => {
                    change(editUrl(d, x.target.value));
                  }}
                />
              </div>
              <Paths d={d} change={change} />
              <Rows
                rows={input.headers}
                change={(headers) => {
                  set({ ...e, [key]: { ...input, headers } });
                }}
              />
              <Body editorId={e.id + key} d={d} change={change} />
            </>
          );
        };
        const response = (
          out: NonNullable<Example["output"]>,
          key: "output" | "publicOutput",
        ) => {
          const change = (v: Partial<typeof out>) => {
            set({ ...e, [key]: { ...out, ...v } });
          };
          return (
            <>
              <div className="x-row">
                <input
                  type="number"
                  aria-label="Status"
                  value={out.status}
                  onChange={(x) => {
                    change({ status: Number(x.target.value) });
                  }}
                />
                <input
                  placeholder="Reason"
                  value={out.reason}
                  onChange={(x) => {
                    change({ reason: x.target.value });
                  }}
                />
              </div>
              <Rows
                rows={out.headers}
                change={(headers) => {
                  change({ headers });
                }}
              />
              {out.bytes !== undefined && (
                <label>
                  {out.bytes} bytes · optional shared hex sample
                  <Hex
                    id={e.id + key + "hex"}
                    value={out.hex ?? ""}
                    set={(hex) => {
                      change({ hex });
                    }}
                  />
                </label>
              )}
              <Code
                label="Example response"
                id={e.id + key}
                value={out.body}
                set={(body) => {
                  change({ body });
                }}
                lang={detect(
                  out.headers.find(
                    (x) => x.key.toLowerCase() === "content-type",
                  )?.value ?? "",
                  out.body,
                )}
              />
            </>
          );
        };
        return (
          <details key={e.id} open={!!t.example || undefined}>
            <summary>
              {e.output?.status} {e.name} · {e.publication}
            </summary>
            <div className="x-row">
              <input
                value={e.name}
                onChange={(x) => {
                  set({ ...e, name: x.target.value });
                }}
              />
              {publication(e, set)}
            </div>
            <Description
              id={e.id}
              value={e.description}
              set={(description) => {
                set({ ...e, description });
              }}
            />
            <div className="x-row">
              {!t.example && (
                <>
                  <button
                    disabled={!t.item.id || t.modified}
                    onClick={() => {
                      c.run(() => c.example(t.item.id, e.id));
                    }}
                  >
                    Open saved
                  </button>
                  <button
                    onClick={() => {
                      save([
                        ...examples,
                        {
                          ...e,
                          id: uid(),
                          name: e.name + " copy",
                          publication: "None",
                        },
                      ]);
                    }}
                  >
                    Duplicate
                  </button>
                  <button
                    disabled={!i}
                    onClick={() => {
                      const rows = examples.filter((x) => x !== e);
                      rows.splice(i - 1, 0, e);
                      save(rows);
                    }}
                  >
                    Move up
                  </button>
                  <button
                    onClick={() => {
                      save(examples.filter((x) => x !== e));
                    }}
                  >
                    Delete
                  </button>
                </>
              )}
              {e.input && (
                <button
                  onClick={() => {
                    if (!e.input) return;
                    c.create("request", t.item.parent);
                    if (c.active)
                      c.edit(c.active, {
                        name: e.name,
                        request: e.input.request,
                        settings: {
                          ...c.active.item.settings,
                          headers: e.input.headers,
                        },
                      });
                  }}
                >
                  Open as draft
                </button>
              )}
            </div>
            <h3>Request</h3>
            {e.input ? (
              <>
                {request(e.input, "input")}
                <button
                  disabled={!e.output}
                  onClick={() => {
                    remove("input");
                  }}
                >
                  Remove request
                </button>
                <button
                  onClick={() => {
                    set({
                      ...e,
                      publicInput: e.publicInput ? undefined : e.input,
                    });
                  }}
                >
                  {e.publicInput
                    ? "Discard public override"
                    : "Customize public request"}
                </button>
                {e.publicInput && (
                  <>
                    <h3>Public request</h3>
                    {request(e.publicInput, "publicInput")}
                  </>
                )}
              </>
            ) : (
              <button
                onClick={() => {
                  set({
                    ...e,
                    input: {
                      request: t.item.request,
                      headers: t.item.settings.headers,
                    },
                  });
                }}
              >
                Add request
              </button>
            )}
            <h3>Response</h3>
            {e.output ? (
              <>
                {response(e.output, "output")}
                <button
                  disabled={!e.input}
                  onClick={() => {
                    remove("output");
                  }}
                >
                  Remove response
                </button>
                <button
                  onClick={() => {
                    set({
                      ...e,
                      publicOutput: e.publicOutput ? undefined : e.output,
                    });
                  }}
                >
                  {e.publicOutput
                    ? "Discard public override"
                    : "Customize public response"}
                </button>
                {e.publicOutput && (
                  <>
                    <h3>Public response</h3>
                    {response(e.publicOutput, "publicOutput")}
                  </>
                )}
              </>
            ) : (
              <button
                onClick={() => {
                  set({
                    ...e,
                    output: {
                      status: 200,
                      reason: "OK",
                      headers: [],
                      body: "",
                    },
                  });
                }}
              >
                Add response
              </button>
            )}
          </details>
        );
      })}
    </div>
  );
}
export function Alternatives({
  c,
  t,
  parents,
}: {
  c: Client;
  t: Tab;
  parents: Entry[];
}) {
  const book = t.item.settings.book;
  const [preview, show] = useState("");
  if (t.pane === "Scripts")
    return (
      <>
        {Object.entries(book?.foreign ?? {}).map(([phase, f]) => (
          <details key={phase}>
            <summary>
              Original {f.format} · {phase}
            </summary>
            <Code
              value={f.source}
              label="Original script"
              lang="JavaScript"
              fixed
            />
          </details>
        ))}
      </>
    );
  if (t.pane === "Authorization") {
    const inherited = [...parents, t.item]
      .reverse()
      .find((x) => x.settings.auth.mode !== "Inherit");
    const code = inherited?.settings.book?.unsupportedAuth;
    if (!code) return null;
    return (
      <div className="book">
        <details>
          <summary>Unsupported authentication · review</summary>
          <Code
            label="Original authentication"
            value={code}
            lang={detect("", code)}
          />
        </details>
        <button
          onClick={() => {
            c.patch(t, {
              authChoice: t.authChoice
                ? undefined
                : { ...newItem("collection").settings.auth },
            });
          }}
        >
          {t.authChoice
            ? "Clear temporary authorization"
            : "Use temporary authorization (starts with No Auth)"}
        </button>
        {t.authChoice && (
          <Auth
            collection
            parents={[]}
            settings={{ ...t.item.settings, auth: t.authChoice }}
            change={(v) => {
              c.patch(t, { authChoice: v.auth });
            }}
          />
        )}
        {book?.unsupportedAuth && (
          <button
            onClick={() => {
              const b = { ...book };
              delete b.unsupportedAuth;
              update({ c, t }, b);
              c.edit(t, { settings: { ...t.item.settings, book: b } });
            }}
          >
            Replace with settings below
          </button>
        )}
      </div>
    );
  }
  if (t.pane !== "Body") return null;
  const d = t.item.request;
  if (book?.originalBody && !book.unsupportedBody)
    return (
      <details>
        <summary>Original imported body</summary>
        <Code value={book.originalBody} label="Original body" lang="Text" />
      </details>
    );
  if (!book?.unsupportedBody)
    return d.mode === "Text" && d.body ? (
      <>
        <button
          onClick={() => {
            show(new URLSearchParams(d.body).toString());
          }}
        >
          Preview conversion to Form
        </button>
        {preview && (
          <div>
            <Code
              label="Conversion preview"
              value={preview}
              lang={detect("", preview)}
            />
            <button
              onClick={() => {
                c.edit(t, {
                  request: {
                    ...d,
                    mode: "Form",
                    form: Array.from(new URLSearchParams(d.body), ([k, v]) =>
                      field(k, v),
                    ),
                  },
                });
              }}
            >
              Convert
            </button>
          </div>
        )}
      </>
    ) : null;
  const converted = promote(book.unsupportedBody, d);
  return (
    <div className="book">
      {converted && (
        <details>
          <summary>Review conversion to {converted.mode}</summary>
          <Code
            label="Converted payload"
            value={json(converted.payload)}
            lang="JSON"
          />
          <button
            onClick={() => {
              const b = { ...book, originalBody: book.unsupportedBody ?? "" };
              delete b.unsupportedBody;
              c.edit(t, {
                settings: { ...t.item.settings, book: b },
                request: converted,
              });
              c.patch(t, { alternative: undefined });
            }}
          >
            Convert to {converted.mode}
          </button>
        </details>
      )}
      <details>
        <summary>Unsupported body · original definition</summary>
        <Code
          value={book.unsupportedBody}
          label="Unsupported body"
          lang="Text"
        />
      </details>
      <button
        onClick={() => {
          c.patch(t, {
            alternative: t.alternative
              ? undefined
              : { ...d, mode: d.body ? "Text" : "None" },
          });
        }}
      >
        {t.alternative
          ? "Clear temporary body"
          : "Use temporary body or send without body"}
      </button>
      <button
        onClick={() => {
          const b = { ...book };
          delete b.unsupportedBody;
          c.edit(t, {
            settings: { ...t.item.settings, book: b },
            request: t.alternative ?? d,
          });
          c.patch(t, { alternative: undefined });
        }}
      >
        Replace original
      </button>
      {t.alternative && (
        <Body
          context={{ c, t }}
          d={t.alternative}
          change={(v) => {
            c.patch(t, { alternative: { ...(t.alternative ?? d), ...v } });
          }}
        />
      )}
    </div>
  );
}
const types = [
  "string",
  "integer",
  "number",
  "boolean",
  "object",
  "array",
  "null",
];
function Schema({
  model,
  change,
  samples,
}: {
  model: Model;
  change: (next: Model) => void;
  samples: string[];
}) {
  const [preview, show] = useState("");
  let error = "",
    schema: ObjLike = {};
  try {
    schema = obj(fragment(model.source));
  } catch {
    error = "Invalid JSON. Edit source to continue.";
  }
  const props = obj(schema.properties),
    required = list(schema.required);
  function patch(k: string, v: unknown, next = k, req = required) {
    const fields = { ...props };
    Reflect.deleteProperty(fields, k);
    if (next) fields[next] = v;
    change({
      ...model,
      source: json({
        ...schema,
        properties: fields,
        required: req.map((x) => (x === k ? next : x)).filter(Boolean),
      }),
    });
  }
  return (
    <details>
      <summary>{model.name}</summary>
      <input
        value={model.name}
        onChange={(e) => {
          change({ ...model, name: e.target.value });
        }}
      />
      {samples.map((s, i) => (
        <button
          key={i}
          onClick={() => {
            try {
              show(json(infer(JSON.parse(s))));
            } catch {
              show("Invalid JSON sample");
            }
          }}
        >
          Infer from sample {i + 1}
        </button>
      ))}
      {preview && (
        <>
          <Code
            label="Conversion preview"
            value={preview}
            lang={detect("", preview)}
          />
          <button
            disabled={!preview.startsWith("{")}
            onClick={() => {
              change({ ...model, source: preview });
              show("");
            }}
          >
            Replace schema
          </button>
        </>
      )}
      {!error &&
        Object.entries(props).map(([k, v]) => (
          <div className="x-row" key={k}>
            <input
              defaultValue={k}
              onBlur={(e) => {
                patch(k, v, e.target.value);
              }}
            />
            <select
              value={str(obj(v).type)}
              onChange={(e) => {
                patch(k, { ...obj(v), type: e.target.value });
              }}
            >
              {types.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
            <input
              placeholder="Description"
              value={str(obj(v).description)}
              onChange={(e) => {
                patch(k, { ...obj(v), description: e.target.value });
              }}
            />
            <label>
              <input
                type="checkbox"
                checked={required.includes(k)}
                onChange={() => {
                  patch(
                    k,
                    v,
                    k,
                    required.includes(k)
                      ? required.filter((x) => x !== k)
                      : [...required, k],
                  );
                }}
              />
              Required
            </label>
          </div>
        ))}
      <button
        disabled={!!error}
        onClick={() => {
          patch("property" + String(Object.keys(props).length + 1), {
            type: "string",
          });
        }}
      >
        + Property
      </button>
      <Code
        label="Schema source"
        id={"schema" + model.id}
        value={model.source}
        lang="JSON"
        set={(source) => {
          change({ ...model, source });
        }}
      />
      <small>{error}</small>
    </details>
  );
}
type ObjLike = Record<string, unknown>;
export function Documentation({ c, t, parents }: Props & { parents: Entry[] }) {
  const item = t.item,
    b = item.settings.book ?? {},
    p = b.publish ?? {},
    request = item.kind === "request";
  const set = (v: Partial<Publication>) => {
    update({ c, t }, { publish: { ...p, ...v } });
  };
  if (t.pane === "Docs")
    return (
      <div className="book internal-docs">
        <h3>Internal documentation</h3>
        <Markdown
          key="docs"
          id="docs"
          copy={p.description ?? ""}
          value={b.docs ?? ""}
          set={(docs) => {
            update({ c, t }, { docs });
          }}
        />
      </div>
    );
  const ancestors = [
    ...c.library.entries.filter(
      (e) => e.kind === "workspace" && item.kind !== "workspace",
    ),
    ...parents,
  ];
  const inherited = ancestors.flatMap((e) =>
    (e.settings.book?.publish?.params ?? []).map((f) => ({
      source: e.name,
      f,
    })),
  );
  const blocked = ancestors.filter(
    (e) => e.kind !== "workspace" && !e.settings.book?.publish?.included,
  );
  const params = p.params ?? [];
  const add = (location: Parameter["location"], row = field()) => {
    set({
      params: [
        ...params,
        {
          ...row,
          location,
          enabled: true,
          required: location === "path",
          type: "string",
        },
      ],
    });
  };
  const fields: (keyof Publication)[] = request
    ? ["summary", "operationId", "path", "tags"]
    : item.kind === "collection"
      ? ["title", "version", "prefix", "tags"]
      : ["prefix", "tags"];
  const models = b.schemas ?? [],
    examples = b.examples ?? [];
  const samples = [
    item.request.body,
    ...examples.flatMap((e) => [e.input?.request.body, e.output?.body]),
  ].filter((s): s is string => !!s);
  return (
    <div className="book">
      {item.kind !== "workspace" && (
        <label>
          <input
            type="checkbox"
            checked={!!p.included}
            onChange={() => {
              set({ included: !p.included });
            }}
          />
          Include in Swagger UI
        </label>
      )}
      {blocked.length > 0 && (
        <p className="note">
          Publication blocked by {blocked.map((x) => x.name).join(", ")}
        </p>
      )}
      <div className="x-row">
        <label>
          Try it out
          <select
            value={String(p.tryIt ?? "inherit")}
            onChange={(e) => {
              const next = { ...p };
              if (e.target.value === "inherit") delete next.tryIt;
              else next.tryIt = e.target.value === "true";
              update({ c, t }, { publish: next });
            }}
          >
            <option value="inherit">Inherit</option>
            <option value="true">Allow</option>
            <option value="false">Disable</option>
          </select>
        </label>
        {request && (
          <label>
            <input
              type="checkbox"
              checked={!!p.deprecated}
              onChange={() => {
                set({ deprecated: !p.deprecated });
              }}
            />
            Deprecated
          </label>
        )}
      </div>
      {fields.map((k) => (
        <label key={k}>
          {k}
          <input
            value={str(p[k])}
            onChange={(e) => {
              set({ [k]: e.target.value });
            }}
          />
        </label>
      ))}
      <h3>Public description</h3>
      <Markdown
        key="public"
        id="public"
        copy={b.docs ?? ""}
        value={p.description ?? ""}
        set={(description) => {
          set({ description });
        }}
      />
      <details>
        <summary>Parameters and headers</summary>
        {inherited.map(({ source, f }, i) => (
          <div key={i}>
            {source} · {f.key}{" "}
            <button
              onClick={() => {
                add(f.location, f);
              }}
            >
              Override
            </button>
            <button
              onClick={() => {
                set({ params: [...params, { ...f, enabled: false }] });
              }}
            >
              Exclude
            </button>
          </div>
        ))}
        {(["path", "query", "header", "cookie"] as const).map((loc) => (
          <button
            key={loc}
            onClick={() => {
              add(loc);
            }}
          >
            + {loc}
          </button>
        ))}
        {[
          ...item.settings.headers,
          ...item.request.params,
          ...(item.request.paths ?? []),
        ]
          .filter((f) => !params.some((x) => x.key === f.key))
          .map((f, i) => (
            <button
              key={i}
              onClick={() => {
                add(
                  item.settings.headers.includes(f)
                    ? "header"
                    : item.request.params.includes(f)
                      ? "query"
                      : "path",
                  field(f.key),
                );
              }}
            >
              Document {f.key}
            </button>
          ))}
        {params.map((f, i) => {
          const change = (v: Partial<Parameter>) => {
            set({ params: params.map((x) => (x === f ? { ...x, ...v } : x)) });
          };
          return (
            <div className="x-row" key={i}>
              <label>
                <input
                  type="checkbox"
                  checked={f.enabled}
                  onChange={() => {
                    change({ enabled: !f.enabled });
                  }}
                />
                {f.location}
              </label>
              <input
                placeholder="Name"
                value={f.key}
                onChange={(e) => {
                  change({ key: e.target.value });
                }}
              />
              <select
                value={f.type}
                onChange={(e) => {
                  change({ type: e.target.value, schema: "" });
                }}
              >
                {types.map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
              <label>
                <input
                  type="checkbox"
                  checked={f.required}
                  onChange={() => {
                    change({ required: !f.required });
                  }}
                />
                Required
              </label>
              <Description
                id={"param" + String(i)}
                value={f.description}
                set={(description) => {
                  change({ description });
                }}
              />
              <button
                onClick={() => {
                  set({ params: params.filter((x) => x !== f) });
                }}
              >
                Remove override
              </button>
            </div>
          );
        })}
      </details>
      <details>
        <summary>Servers, security, media and responses</summary>
        <p>
          OpenAPI JSON fragments. Leave blank to inherit. Set an inherited
          response code to null to exclude it.
        </p>
        {(
          [
            "servers",
            "schemes",
            "security",
            "responses",
            ...(request ? ["body" as const] : []),
          ] as const
        ).map((k) => (
          <label key={k}>
            {k}
            <Code
              label={"OpenAPI " + k}
              id={"publish" + k}
              value={p[k] ?? ""}
              lang="JSON"
              set={(v) => {
                set({ [k]: v });
              }}
            />
          </label>
        ))}
      </details>
      <details>
        <summary>Reusable schemas</summary>
        {ancestors
          .flatMap((a) => a.settings.book?.schemas ?? [])
          .map((m) => (
            <code key={m.id}>#/components/schemas/{m.name} </code>
          ))}
        {models.map((m) => (
          <div key={m.id}>
            <Schema
              model={m}
              samples={samples}
              change={(next) => {
                update(
                  { c, t },
                  { schemas: models.map((x) => (x === m ? next : x)) },
                );
              }}
            />
            <button
              onClick={() => {
                update({ c, t }, { schemas: models.filter((x) => x !== m) });
              }}
            >
              Delete schema
            </button>
          </div>
        ))}
        <button
          onClick={() => {
            update(
              { c, t },
              {
                schemas: [
                  ...models,
                  {
                    id: uid(),
                    name: "Model" + String(models.length + 1),
                    source: json({ type: "object", properties: {} }),
                  },
                ],
              },
            );
          }}
        >
          + Schema
        </button>
      </details>
      {examples.length > 0 && (
        <>
          <h3>Publish examples</h3>
          {examples.map((e) => (
            <div className="x-row" key={e.id}>
              {publication(e, (next) => {
                update(
                  { c, t },
                  { examples: examples.map((x) => (x === e ? next : x)) },
                );
              })}
              {e.output?.status} {e.name}
            </div>
          ))}
        </>
      )}
    </div>
  );
}
