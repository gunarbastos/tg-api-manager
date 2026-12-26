import { problem } from "../feedback";
import { publicOAuth } from "./oauth";
import { tr, labelText } from "../i18n";
import {
  ExampleChoice,
  PublicationChoice,
  exampleSource,
} from "./PublicationChoice";
import { Icon } from "../icons";
import { PublicationFields } from "./PublicationFields";
import { Operations } from "./Operations";
import { rootOf, exportZip } from "./publication";
import { CategoryPane } from "../CategoryPane";
import { Code } from "../edit/Code";
import { detect } from "../edit/language";
import { binary } from "../files";
import { promote } from "./payload";
import { useState } from "react";
import { Markdown, Description } from "../edit/Markdown";
import type { Client, Tab } from "../client";
import { Body, Auth } from "../fields";
import {
  field,
  newItem,
  type Definition,
  type Entry,
  type Field,
} from "../../../../common/api/rest";
import { pathRows } from "../../../../common/api/prepare";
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
export function update({ c, t }: Props, b: Partial<Book>) {
  c.edit(t, {
    settings: { ...t.item.settings, book: { ...t.item.settings.book, ...b } },
  });
}
export function capture(
  props: Props,
  fromSend = false,
  original?: Tab["result"],
) {
  const { t, c } = props,
    { request, settings } = fromSend && t.sent ? t.sent : t.item;
  const examples = t.item.settings.book?.examples ?? [];
  const result = fromSend ? (original ?? t.result) : null;
  const e: Example = {
    id: uid(),
    publication: "None",
    ...(result?.unmasked ? { protectedOutput: true } : {}),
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
  c.patch(t, { pane: "Examples", selectedExample: e.id });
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
      <h3>{tr("Path parameters")}</h3>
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
              aria-label={tr("Path value") + " " + p.key}
              placeholder={p.unset ? tr("Unset") : tr("Empty")}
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
              {tr("Encode")}
            </label>
            <button
              onClick={() => {
                set({ unset: !p.unset, value: "" });
              }}
            >
              {p.unset ? tr("Set empty") : tr("Unset")}
            </button>
          </div>
        );
      })}
    </>
  ) : null;
}
export function exampleDraft(
  c: Client,
  parent: string | null,
  example: Example,
) {
  if (!example.input) return;
  c.create("request", parent);
  if (c.active)
    c.edit(c.active, {
      name: example.name,
      request: example.input.request,
      settings: {
        ...c.active.item.settings,
        headers: example.input.headers,
      },
    });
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
              {tr("Original") + " "}
              {f.format} · {labelText(phase)}
            </summary>
            <Code
              value={f.source}
              label={tr("Original script")}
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
          <summary>{tr("Unsupported authentication · review")}</summary>
          <Code
            label={tr("Original authentication")}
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
            ? tr("Clear temporary authorization")
            : tr("Use temporary authorization (starts with No Auth)")}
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
            {tr("Replace with settings below")}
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
        <summary>{tr("Original imported body")}</summary>
        <Code
          value={book.originalBody}
          label={tr("Original body")}
          lang="Text"
        />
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
          {tr("Preview conversion to Form")}
        </button>
        {preview && (
          <div>
            <Code
              label={tr("Conversion preview")}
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
              {tr("Convert")}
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
          <summary>
            {tr("Review conversion to") + " "}
            {labelText(converted.mode)}
          </summary>
          <Code
            label={tr("Converted payload")}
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
            {tr("Convert to") + " "}
            {labelText(converted.mode)}
          </button>
        </details>
      )}
      <details>
        <summary>{tr("Unsupported body · original definition")}</summary>
        <Code
          value={book.unsupportedBody}
          label={tr("Unsupported body")}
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
          ? tr("Clear temporary body")
          : tr("Use temporary body or send without body")}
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
        {tr("Replace original")}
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
function ParameterCard({
  added,
  children,
}: {
  added: boolean;
  children: React.ReactNode;
}) {
  const [expanded, expand] = useState(added);
  return (
    <details
      className="pub-card"
      open={expanded}
      onToggle={(e) => {
        expand(e.currentTarget.open);
      }}
    >
      {children}
    </details>
  );
}
function unusedName(prefix: string, names: string[]) {
  let i = 1;
  while (names.includes(prefix + String(i))) i++;
  return prefix + String(i);
}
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
    const raw = fragment(model.source);
    schema = obj(raw);
    if (schema !== raw || (schema.type && schema.type !== "object"))
      error = "Edit this schema in OpenAPI JSON.";
  } catch {
    error = "Invalid JSON. Edit source to continue.";
  }
  const props = obj(schema.properties),
    required = list(schema.required);
  function patch(k: string, v: unknown, next = k, req = required) {
    const fields = { ...props };
    if (next !== k) Reflect.deleteProperty(fields, k);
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
    <details className="pub-card">
      <summary>
        {model.name}{" "}
        <small>
          {Object.keys(props).length}{" "}
          {Object.keys(props).length === 1 ? tr("property") : tr("properties")}
        </small>
      </summary>
      <div>
        <label>
          {tr("Schema name")}
          <input
            value={model.name}
            onChange={(e) => {
              change({ ...model, name: e.target.value });
            }}
          />
        </label>
        {!!samples.length && (
          <details className="pub-source">
            <summary>{tr("Infer from a sample")}</summary>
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
                {tr("Infer from sample") + " "}
                {i + 1}
              </button>
            ))}
          </details>
        )}
        {preview && (
          <>
            <Code
              label={tr("Conversion preview")}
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
              {tr("Replace schema")}
            </button>
          </>
        )}
        {!error &&
          Object.entries(props).map(([k, v]) => (
            <div className="property-fields" key={k}>
              <input
                aria-label={tr("Property name")}
                defaultValue={k}
                onBlur={(e) => {
                  const name = e.target.value.trim();
                  if (name === k) return;
                  if (
                    !name ||
                    Object.hasOwn(props, name) ||
                    Object.hasOwn(Object.prototype, name)
                  ) {
                    e.target.value = k;
                    return;
                  }
                  patch(k, v, name);
                }}
              />
              <select
                disabled={obj(v) !== v}
                aria-label={tr("Type of") + " " + k}
                value={str(obj(v).type)}
                onChange={(e) => {
                  patch(k, { ...obj(v), type: e.target.value });
                }}
              >
                {types.map((t) => (
                  <option key={t} value={t}>
                    {labelText(t)}
                  </option>
                ))}
              </select>
              <input
                disabled={obj(v) !== v}
                aria-label={tr("Description of") + " " + k}
                placeholder={tr("Description")}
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
                {tr("Required")}
              </label>
              <button
                aria-label={tr("Remove property") + " " + k}
                onClick={() => {
                  patch(k, v, "");
                }}
              >
                <Icon name="close" />
              </button>
            </div>
          ))}
        <button
          disabled={!!error}
          onClick={() => {
            patch(unusedName("property", Object.keys(props)), {
              type: "string",
            });
          }}
        >
          {tr("+ Property")}
        </button>
        <details className="pub-source">
          <summary>{tr("OpenAPI JSON")}</summary>
          <Code
            label={tr("Schema source")}
            id={"schema" + model.id}
            value={model.source}
            lang="JSON"
            set={(source) => {
              change({ ...model, source });
            }}
          />
        </details>
        <small>{labelText(error)}</small>
      </div>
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
        <h3>{tr("Internal documentation")}</h3>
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
  const root = rootOf(c, item);
  const ancestors = [
    ...c.library.entries.filter(
      (e) => e.kind === "workspace" && item.kind !== "workspace",
    ),
    ...parents,
  ].map(
    (e) =>
      c.tabs.find((x) => x.item.id === e.id && !x.historical && !x.example)
        ?.item ?? e,
  );
  const identity = (f: Parameter) =>
    f.location + ":" + (f.location === "header" ? f.key.toLowerCase() : f.key);
  const inheritedByName = new Map(
    ancestors.flatMap((e) =>
      (e.settings.book?.publish?.params ?? []).map(
        (f) => [identity(f), { source: e.name, f }] as const,
      ),
    ),
  );
  const inherited = [...inheritedByName.values()].filter(
    ({ f }) => f.enabled && !p.params?.some((x) => identity(x) === identity(f)),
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
    ? ["summary", "path", "operationId", "tags"]
    : item.kind === "collection"
      ? ["title", "version", "prefix", "tags"]
      : ["prefix", "tags"];
  const models = b.schemas ?? [],
    examples = b.examples ?? [];
  const samples = [
    item.request.body,
    ...examples.flatMap((e) => [e.input?.request.body, e.output?.body]),
  ].filter((s): s is string => !!s);
  const inheritedModels = new Map(
    ancestors.flatMap((a) =>
      (a.settings.book?.schemas ?? []).map(
        (m) => [m.name, { model: m, source: a.name }] as const,
      ),
    ),
  );
  const names = [
    ...new Set([...inheritedModels.keys(), ...models.map((m) => m.name)]),
  ];
  const auth = [...ancestors, item]
    .reverse()
    .find((x) => x.settings.auth.mode !== "Inherit")?.settings.auth;
  const config =
    auth?.mode === "OAuth 2.0"
      ? c.library.oauth?.find((x) => x.id === auth.key)
      : undefined;
  const draft = config && publicOAuth(config);
  function addScheme() {
    if (!config || !draft) return;
    const local = obj(fragment(p.schemes));
    const used = [...ancestors, item].flatMap((e) =>
      Object.keys(obj(fragment(e.settings.book?.publish?.schemes))),
    );
    const base = config.name.replace(/[^a-zA-Z0-9._-]/g, "_");
    const key =
      used.includes(base) || Object.hasOwn(Object.prototype, base)
        ? unusedName("OAuth", used)
        : base;
    set({
      schemes: json({ ...local, [key]: draft.scheme }),
      ...(![...ancestors, item].some(
        (e) => e.settings.book?.publish?.security !== undefined,
      )
        ? { security: json([{ [key]: draft.scopes }]) }
        : {}),
    });
  }
  const source = (
    k: "servers" | "schemes" | "security" | "responses" | "body",
  ) => (
    <PublicationFields
      name={k}
      publication={p}
      parents={ancestors}
      models={names}
      examples={examples.length}
      save={(value) => {
        const publish = { ...p };
        if (value === undefined) Reflect.deleteProperty(publish, k);
        else publish[k] = value;
        update({ c, t }, { publish });
      }}
      go={(publicationSection) => {
        c.patch(t, { publicationSection });
      }}
    />
  );
  return (
    <>
      {item.kind !== "workspace" && (
        <div className="publish-row">
          <PublicationChoice
            label={tr("Include in Swagger UI")}
            choices={["Include", "Exclude"] as const}
            selected={p.included ? "Include" : "Exclude"}
            eyes
            select={(v) => {
              c.include(t, v === "Include");
            }}
          />
          {!!p.included && blocked.length > 0 && (
            <small>
              {tr("Excluded by") + " "}
              {blocked.map((x) => x.name).join(", ")}
            </small>
          )}
          {root && (
            <button
              className="mini zip"
              onClick={() => {
                exportZip(c, root);
              }}
            >
              <Icon name="export" />
              {tr("Export ZIP")}
            </button>
          )}
        </div>
      )}
      <CategoryPane
        label={tr("Swagger UI settings")}
        active={t.publicationSection}
        onSelect={(publicationSection) => {
          c.patch(t, { publicationSection });
        }}
        sections={[
          ...(root && !request
            ? [
                {
                  name: "Operations",
                  icon: "branch" as const,
                  content: <Operations c={c} t={t} />,
                },
              ]
            : []),
          {
            name: "General",
            icon: "sliders",
            content: (
              <div className="book">
                <div className="x-row">
                  <label>
                    {tr("Try it out")}
                    <select
                      value={String(p.tryIt ?? "inherit")}
                      onChange={(e) => {
                        const next = { ...p };
                        if (e.target.value === "inherit") delete next.tryIt;
                        else next.tryIt = e.target.value === "true";
                        update({ c, t }, { publish: next });
                      }}
                    >
                      <option value="inherit">{tr("Inherit")}</option>
                      <option value="true">{tr("Allow")}</option>
                      <option value="false">{tr("Disable")}</option>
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
                      {tr("Deprecated")}
                    </label>
                  )}
                </div>
                {fields.map((k) => (
                  <label key={k}>
                    {k === "path"
                      ? tr("Public path")
                      : k === "prefix"
                        ? tr("Path prefix")
                        : k === "operationId"
                          ? tr("Operation ID")
                          : labelText(k.charAt(0).toUpperCase() + k.slice(1))}
                    <input
                      aria-label={k === "path" ? tr("Public path") : undefined}
                      placeholder={k === "path" ? "/products/{id}" : undefined}
                      value={str(p[k])}
                      onChange={(e) => {
                        set({ [k]: e.target.value });
                      }}
                    />
                    {k === "path" && p.path && (
                      <small>
                        {item.request.method}{" "}
                        {(p.prefix ??
                          ancestors.findLast(
                            (a) =>
                              a.settings.book?.publish?.prefix !== undefined,
                          )?.settings.book?.publish?.prefix ??
                          "") + p.path}
                      </small>
                    )}
                  </label>
                ))}
              </div>
            ),
          },
          {
            name: "Description",
            icon: "book",
            content: (
              <Markdown
                key="public"
                id="public"
                copy={b.docs ?? ""}
                value={p.description ?? ""}
                set={(description) => {
                  set({ description });
                }}
              />
            ),
          },
          {
            name: "Parameters",
            icon: "sliders",
            content: (
              <div className="book pub-fields">
                {inherited.map(({ source, f }, i) => (
                  <div className="pub-line" key={i}>
                    <span>
                      {f.key} · {labelText(f.location)} · {labelText(f.type)}
                    </span>
                    <small>
                      {tr("From") + " "}
                      {source}
                    </small>
                    <button
                      onClick={() => {
                        set({ params: [...params, { ...f }] });
                      }}
                    >
                      {tr("Override")}
                    </button>
                    <button
                      onClick={() => {
                        set({ params: [...params, { ...f, enabled: false }] });
                      }}
                    >
                      {tr("Exclude")}
                    </button>
                  </div>
                ))}
                <div className="pub-line">
                  {(["path", "query", "header", "cookie"] as const).map(
                    (loc) => (
                      <button
                        key={loc}
                        onClick={() => {
                          add(loc);
                        }}
                      >
                        + {labelText(loc)}
                      </button>
                    ),
                  )}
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
                        {tr("Document") + " "}
                        {f.key}
                      </button>
                    ))}
                </div>
                {params.map((f, i) => {
                  const change = (v: Partial<Parameter>) => {
                    set({
                      params: params.map((x) => (x === f ? { ...x, ...v } : x)),
                    });
                  };
                  return (
                    <ParameterCard key={i} added={!f.key}>
                      <summary>
                        {f.key || tr("New parameter")}{" "}
                        <small>
                          {labelText(f.location)} ·{" "}
                          {f.enabled ? f.type : tr("Excluded")}
                        </small>
                      </summary>
                      <div>
                        <div className="pub-line">
                          <label>
                            <input
                              type="checkbox"
                              checked={f.enabled}
                              onChange={() => {
                                change({ enabled: !f.enabled });
                              }}
                            />
                            {tr("Include")}
                          </label>
                          <label>
                            {tr("Location")}
                            <select
                              value={f.location}
                              onChange={(e) => {
                                const location = e.target
                                  .value as Parameter["location"];
                                change({
                                  location,
                                  required: location === "path" || f.required,
                                });
                              }}
                            >
                              {["path", "query", "header", "cookie"].map(
                                (k) => (
                                  <option key={k} value={k}>
                                    {labelText(k)}
                                  </option>
                                ),
                              )}
                            </select>
                          </label>
                          <label>
                            {tr("Name")}
                            <input
                              placeholder={tr("Name")}
                              value={f.key}
                              onChange={(e) => {
                                change({ key: e.target.value });
                              }}
                            />
                          </label>
                          <label>
                            {tr("Type")}
                            <select
                              value={f.type}
                              onChange={(e) => {
                                change({ type: e.target.value, schema: "" });
                              }}
                            >
                              {types.map((v) => (
                                <option key={v} value={v}>
                                  {labelText(v)}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label>
                            <input
                              type="checkbox"
                              disabled={f.location === "path"}
                              checked={f.required || f.location === "path"}
                              onChange={() => {
                                change({ required: !f.required });
                              }}
                            />
                            {tr("Required")}
                          </label>
                        </div>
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
                          {inheritedByName.has(identity(f))
                            ? tr("Restore inherited")
                            : tr("Remove parameter")}
                        </button>
                      </div>
                    </ParameterCard>
                  );
                })}
              </div>
            ),
          },
          { name: "Servers", icon: "server", content: source("servers") },
          {
            name: "Security schemes",
            icon: "key",
            content: (
              <>
                {draft && (
                  <details>
                    <summary>{tr("Use request OAuth settings")}</summary>
                    <pre>{json(draft.scheme)}</pre>
                    <p>
                      {tr(
                        "Check public URLs and scopes. Existing security requirements are preserved.",
                      )}
                    </p>
                    <button
                      onClick={() => {
                        try {
                          addScheme();
                        } catch {
                          problem(tr("Check security scheme JSON."));
                        }
                      }}
                    >
                      {tr("Add OAuth scheme")}
                    </button>
                  </details>
                )}
                {source("schemes")}
              </>
            ),
          },
          { name: "Security", icon: "shield", content: source("security") },
          ...(request
            ? [
                {
                  name: "Request body",
                  icon: "export" as const,
                  content: source("body"),
                },
              ]
            : []),
          { name: "Responses", icon: "import", content: source("responses") },
          {
            name: "Schemas",
            icon: "layers",
            content: (
              <div className="book pub-fields">
                {[...inheritedModels]
                  .filter(([name]) => !models.some((m) => m.name === name))
                  .map(([name, { model, source }]) => (
                    <div key={model.id} className="pub-line">
                      <span>{name}</span>
                      <small>
                        {tr("From") + " "}
                        {source}
                      </small>
                      <button
                        onClick={() => {
                          update(
                            { c, t },
                            { schemas: [...models, { ...model, id: uid() }] },
                          );
                        }}
                      >
                        {tr("Override")}
                      </button>
                    </div>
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
                        update(
                          { c, t },
                          { schemas: models.filter((x) => x !== m) },
                        );
                      }}
                    >
                      {tr("Delete schema")}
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
                            name: unusedName("Model", names),
                            source: json({ type: "object", properties: {} }),
                          },
                        ],
                      },
                    );
                  }}
                >
                  {tr("+ Schema")}
                </button>
              </div>
            ),
          },
          ...(examples.length
            ? [
                {
                  name: "Examples",
                  icon: "bookmark" as const,
                  content: (
                    <div className="publish-examples">
                      {examples.map((e) => (
                        <div className="publish-row" key={e.id}>
                          <span>
                            <strong>{e.name}</strong>
                            {e.output && (
                              <small>
                                HTTP {(e.publicOutput ?? e.output).status}
                              </small>
                            )}
                            <small>{labelText(exampleSource(e))}</small>
                          </span>
                          <ExampleChoice
                            example={e}
                            set={(next) => {
                              update(
                                { c, t },
                                {
                                  examples: examples.map((x) =>
                                    x === e ? next : x,
                                  ),
                                },
                              );
                            }}
                          />
                          <button
                            className="mini"
                            aria-label={tr("Edit example") + " " + e.name}
                            onClick={() => {
                              c.patch(t, {
                                pane: "Examples",
                                selectedExample: e.id,
                                publicationSection: "Examples",
                                fromPublication: true,
                              });
                            }}
                          >
                            <Icon name="edit" />
                            {tr("Edit")}
                          </button>
                        </div>
                      ))}
                    </div>
                  ),
                },
              ]
            : []),
        ]}
      />
    </>
  );
}
