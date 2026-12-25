import { labelText, tr } from "../i18n";
import { useState } from "react";
import type { Publication } from "../../../../common/api/interchange";
import type { Entry } from "../../../../common/api/rest";
import { Code } from "../edit/Code";
import { Icon } from "../icons";
import { fragment } from "./spec";
import { obj, str, json, list, type Obj } from "./data";
import { PublicationChoice } from "./PublicationChoice";
import "./publication-fields.less";

type Section = "schemes" | "servers" | "security" | "body" | "responses";
type Write = (v: Obj) => void;
interface Props {
  name: Section;
  publication: Publication;
  parents: Pick<Entry, "name" | "settings">[];
  models: string[];
  examples: number;
  save: (source?: string) => void;
  go: (section: string) => void;
}

function text(label: string, value: unknown, set: (v: string) => void) {
  return (
    <label>
      {labelText(label)}
      <input
        value={str(value)}
        onChange={(e) => {
          set(e.target.value);
        }}
      />
    </label>
  );
}
function select(
  label: string,
  value: string,
  values: string[],
  set: (v: string) => void,
) {
  return (
    <label>
      {labelText(label)}
      <select
        value={value}
        onChange={(e) => {
          set(e.target.value);
        }}
      >
        {values.map((v) => (
          <option key={v} value={v}>
            {labelText(v)}
          </option>
        ))}
      </select>
    </label>
  );
}
function remove(data: Obj, k: string) {
  const next = { ...data };
  Reflect.deleteProperty(next, k);
  return next;
}
function record(x: unknown): x is Obj {
  return x !== null && typeof x === "object" && !Array.isArray(x);
}
function complex() {
  return <small>{tr("Edit this definition in OpenAPI JSON.")}</small>;
}
function read(raw?: string) {
  try {
    return fragment(raw);
  } catch {
    return null;
  }
}
const schemes = ["HTTP bearer", "HTTP basic", "API key", "OAuth 2.0"];
function kind(v: Obj) {
  if (v.type === "apiKey") return "API key";
  if (v.type === "http" && (v.scheme === "basic" || v.scheme === "bearer"))
    return "HTTP " + v.scheme;
  if (v.type === "oauth2" && record(obj(v.flows).clientCredentials))
    return "OAuth 2.0";
  return "";
}
function Scheme({ value: v, save }: { value: Obj; save: Write }) {
  const type = kind(v);
  if (!type) return complex();
  const flows = obj(v.flows),
    grant = obj(flows.clientCredentials);
  return (
    <>
      {select("Type", type, schemes, (next) => {
        const base = { ...v };
        for (const k of ["scheme", "bearerFormat", "flows", "name", "in"])
          Reflect.deleteProperty(base, k);
        if (next === "API key")
          save({ ...base, type: "apiKey", name: "X-API-Key", in: "header" });
        else if (next === "OAuth 2.0")
          save({
            ...base,
            type: "oauth2",
            flows: { clientCredentials: { tokenUrl: "", scopes: {} } },
          });
        else
          save({
            ...base,
            type: "http",
            scheme: next === "HTTP basic" ? "basic" : "bearer",
          });
      })}
      {type === "HTTP bearer" &&
        text("Bearer format", v.bearerFormat, (bearerFormat) => {
          save({ ...v, bearerFormat });
        })}
      {type === "API key" && (
        <>
          {text("Key name", v.name, (name) => {
            save({ ...v, name });
          })}
          {select(
            "Location",
            str(v.in),
            ["header", "query", "cookie"],
            (location) => {
              save({ ...v, in: location });
            },
          )}
        </>
      )}
      {type === "OAuth 2.0" &&
        text("Client credentials · Token URL", grant.tokenUrl, (tokenUrl) => {
          save({
            ...v,
            flows: { ...flows, clientCredentials: { ...grant, tokenUrl } },
          });
        })}
      {text("Description", v.description, (description) => {
        save({ ...v, description });
      })}
    </>
  );
}

const ref = "#/components/schemas/";
const mediaTypes = [
  "application/json",
  "application/xml",
  "text/plain",
  "text/html",
  "application/x-www-form-urlencoded",
  "multipart/form-data",
  "application/octet-stream",
];
function Content({
  value: v,
  save,
  models,
  body = false,
}: {
  value: Obj;
  save: Write;
  models: string[];
  body?: boolean;
}) {
  if (v.$ref || (v.content !== undefined && !record(v.content)))
    return complex();
  const content = obj(v.content);
  const add = mediaTypes.find((k) => !Object.hasOwn(content, k));
  return (
    <>
      {body && (
        <label>
          <input
            type="checkbox"
            checked={v.required === true}
            onChange={(e) => {
              save({ ...v, required: e.target.checked });
            }}
          />
          {tr("Required")}
        </label>
      )}
      {text("Description", v.description, (description) => {
        save({ ...v, description });
      })}
      {Object.entries(content).map(([media, x]) => {
        if (!record(x))
          return (
            <div key={media}>
              {media} {complex()}
            </div>
          );
        const schema = obj(x.schema),
          array = schema.type === "array",
          target = array ? obj(schema.items) : schema;
        const name = str(target.$ref).startsWith(ref)
          ? str(target.$ref).slice(ref.length)
          : "";
        const inline = x.schema !== undefined && !name;
        const update = (value: Obj) => {
          save({ ...v, content: { ...content, [media]: value } });
        };
        return (
          <div key={media} className="pub-line">
            {select(
              "Media type",
              media,
              [media, ...mediaTypes.filter((k) => !Object.hasOwn(content, k))],
              (type) => {
                save({
                  ...v,
                  content: { ...remove(content, media), [type]: x },
                });
              },
            )}
            {inline ? (
              <small>{tr("Inline schema · OpenAPI JSON")}</small>
            ) : (
              <>
                <label>
                  {tr("Schema")}
                  <select
                    value={name}
                    onChange={(e) => {
                      const key = e.target.value;
                      if (!key) {
                        update(remove(x, "schema"));
                        return;
                      }
                      const next = { ...target, $ref: ref + key };
                      update({
                        ...x,
                        schema: array ? { ...schema, items: next } : next,
                      });
                    }}
                  >
                    <option value="">{tr("None")}</option>
                    {[...new Set([...models, name])]
                      .filter(Boolean)
                      .map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                  </select>
                </label>
                {name && (
                  <label>
                    <input
                      type="checkbox"
                      checked={array}
                      onChange={() => {
                        update({
                          ...x,
                          schema: array
                            ? target
                            : { type: "array", items: target },
                        });
                      }}
                    />
                    {tr("Array")}
                  </label>
                )}
              </>
            )}
            <button
              aria-label={tr("Remove") + " " + media}
              onClick={() => {
                const next = remove(content, media);
                save(
                  Object.keys(next).length
                    ? { ...v, content: next }
                    : remove(v, "content"),
                );
              }}
            >
              <Icon name="close" />
            </button>
          </div>
        );
      })}
      {add && (
        <button
          onClick={() => {
            save({ ...v, content: { ...content, [add]: {} } });
          }}
        >
          <Icon name="add" />
          {" " + tr("Add media type")}
        </button>
      )}
    </>
  );
}

function Security({
  local,
  inherited,
  available,
  write,
}: {
  local: unknown;
  inherited: unknown;
  available: Obj;
  write: (data?: unknown) => void;
}) {
  const [logic, choose] = useState("Any one");
  const current = local === undefined ? inherited : local;
  const rows = list(current),
    active = rows.flatMap((r) => Object.keys(obj(r)));
  const all = active.length > 1 ? rows.length === 1 : logic === "All selected";
  if (
    current !== undefined &&
    (!Array.isArray(current) ||
      rows.some(
        (r) =>
          !record(r) ||
          !Object.keys(r).length ||
          Object.values(r).some((x) => !Array.isArray(x) || x.length),
      ) ||
      (rows.length > 1 && active.length !== rows.length) ||
      new Set(active).size !== active.length)
  )
    return complex();
  const keys = [...new Set([...Object.keys(available), ...active])];
  const apply = (names: string[], together: boolean) => {
    const groups = names.map((k) => ({ [k]: [] }));
    write(
      together && names.length
        ? [Object.fromEntries(names.map((k) => [k, []]))]
        : groups,
    );
  };
  const mode =
    local === undefined
      ? "Inherit"
      : rows.length
        ? "Require authentication"
        : "None";
  return (
    <>
      <PublicationChoice
        label={tr("Authentication")}
        choices={["Inherit", "None", "Require authentication"] as const}
        selected={mode}
        disabled={(s) => s === "Require authentication" && !keys.length}
        select={(s) => {
          if (s === "Inherit") write();
          else if (s === "None") write([]);
          else if (active.length) write(rows);
          else if (keys[0]) apply([keys[0]], all);
        }}
      />
      {mode === "Inherit" && (
        <small>
          {active.length
            ? active.join(all ? " + " : " or ")
            : tr("No authentication required")}
        </small>
      )}
      {mode === "Require authentication" && (
        <>
          {select(
            "Required schemes",
            all ? "All selected" : "Any one",
            ["Any one", "All selected"],
            (v) => {
              choose(v);
              apply(active, v === "All selected");
            },
          )}
          {keys.map((k) => (
            <label className="pub-check" key={k}>
              <input
                type="checkbox"
                checked={active.includes(k)}
                onChange={(e) => {
                  apply(
                    e.target.checked
                      ? [...active, k]
                      : active.filter((x) => x !== k),
                    all,
                  );
                }}
              />
              {k}
              <small>
                {Object.hasOwn(available, k)
                  ? kind(obj(available[k]))
                  : tr("Missing scheme")}
              </small>
            </label>
          ))}
        </>
      )}
    </>
  );
}

function inheritedMap(parents: Props["parents"], key: "schemes" | "responses") {
  const map = new Map<string, { value: unknown; source: string }>();
  for (const parent of parents) {
    for (const [name, value] of Object.entries(
      obj(read(parent.settings.book?.publish?.[key])),
    )) {
      if (value === null) map.delete(name);
      else map.set(name, { value, source: parent.name });
    }
  }
  return map;
}
function Definitions({
  name,
  local,
  parents,
  models,
  write,
}: {
  name: "schemes" | "responses";
  local: Obj;
  parents: Props["parents"];
  models: string[];
  write: (data?: unknown) => void;
}) {
  const schemes = name === "schemes",
    singular = schemes ? "scheme" : "response";
  const inherited = inheritedMap(parents, name);
  function update(next: Obj) {
    write(Object.keys(next).length ? next : undefined);
  }
  const [opened, open] = useState("");
  const unused = (k: string) => !Object.hasOwn(local, k) && !inherited.has(k);
  function add() {
    let n = 1;
    while (!unused("Scheme" + String(n))) n++;
    const k = schemes
      ? "Scheme" + String(n)
      : [
          "200",
          "201",
          "204",
          "400",
          "401",
          "403",
          "404",
          "500",
          "default",
          ...Array.from({ length: 500 }, (_, i) => String(i + 100)),
        ].find(unused);
    if (!k) return;
    open(k);
    write({
      ...local,
      [k]: schemes ? { type: "http", scheme: "bearer" } : { description: "" },
    });
  }
  return (
    <>
      <button onClick={add}>
        <Icon name="add" />
        {tr("Add") + " "}
        {labelText(singular)}
      </button>
      {Object.entries(local).map(([k, x]) => {
        const v = obj(x);
        const save = (next: Obj) => {
          write({ ...local, [k]: next });
        };
        return x === null ? (
          <div className="pub-line" key={k}>
            {k}
            {" " + tr("· Excluded")}
            <button
              onClick={() => {
                update(remove(local, k));
              }}
            >
              {tr("Restore")}
            </button>
          </div>
        ) : (
          <details
            className="pub-card"
            key={k}
            open={opened === k}
            onToggle={(e) => {
              if (e.currentTarget.open) open(k);
              else if (opened === k) open("");
            }}
          >
            <summary>
              {k}{" "}
              <small>
                {schemes ? kind(v) || str(v.type) : str(v.description)}
              </small>
            </summary>
            <div>
              <label>
                {schemes ? tr("Scheme name") : tr("HTTP status")}
                <input
                  defaultValue={k}
                  onBlur={(e) => {
                    const input = e.target,
                      next = input.value.trim();
                    if (next === k) return;
                    if (
                      Object.hasOwn(local, next) ||
                      Object.hasOwn(Object.prototype, next) ||
                      !(
                        schemes
                          ? /^[a-zA-Z0-9._-]+$/
                          : /^(default|[1-5](?:[0-9]{2}|XX))$/
                      ).test(next)
                    ) {
                      input.value = k;
                      input.setCustomValidity(
                        "Choose a valid, unused " +
                          (schemes ? "scheme name" : "HTTP status") +
                          ".",
                      );
                      input.reportValidity();
                      input.setCustomValidity("");
                      return;
                    }
                    open(next);
                    write({ ...remove(local, k), [next]: v });
                  }}
                />
              </label>
              {!record(x) ? (
                complex()
              ) : schemes ? (
                <Scheme value={v} save={save} />
              ) : (
                <Content value={v} save={save} models={models} />
              )}
              <button
                onClick={() => {
                  update(remove(local, k));
                }}
              >
                {tr("Remove") + " "}
                {labelText(singular)}
              </button>
            </div>
          </details>
        );
      })}
      {[...inherited]
        .filter(([k]) => !Object.hasOwn(local, k))
        .map(([k, { value, source }]) => (
          <div className="pub-line" key={k}>
            <span>
              {k} · {schemes ? kind(obj(value)) : str(obj(value).description)}
            </span>
            <small>
              {tr("From") + " "}
              {source}
            </small>
            <button
              onClick={() => {
                open(k);
                write({ ...local, [k]: value });
              }}
            >
              {tr("Override")}
            </button>
            {!schemes && (
              <button
                onClick={() => {
                  write({ ...local, [k]: null });
                }}
              >
                {tr("Exclude")}
              </button>
            )}
          </div>
        ))}
    </>
  );
}

export function PublicationFields({
  name,
  publication,
  parents,
  models,
  examples,
  save,
  go,
}: Props) {
  const source = publication[name];
  const local = read(source);
  const owner = parents.findLast(
    (p) => p.settings.book?.publish?.[name] !== undefined,
  );
  const inherited = read(owner?.settings.book?.publish?.[name]);
  const effective = local === undefined ? inherited : local;
  const inheritedHere = local === undefined && owner;
  const write = (data?: unknown) => {
    save(data === undefined ? undefined : json(data));
  };
  const goTo = (section: string, label: string) => (
    <button
      onClick={() => {
        go(section);
      }}
    >
      {labelText(label)}
      <Icon name="next" />
    </button>
  );
  function fields() {
    if (name === "servers") {
      if (
        effective !== undefined &&
        (!Array.isArray(effective) || !effective.every(record))
      )
        return complex();
      const rows = list(effective);
      const set = (i: number, v: Obj) => {
        write(rows.map((x, j) => (i === j ? v : x)));
      };
      return (
        <>
          <button
            onClick={() => {
              write([...rows, { url: "" }]);
            }}
          >
            <Icon name="add" />
            {tr("Add server")}
          </button>
          {inheritedHere && (
            <div className="pub-line">
              {tr("From") + " "}
              {inheritedHere.name}
              <button
                onClick={() => {
                  write(rows);
                }}
              >
                {tr("Override")}
              </button>
            </div>
          )}
          {rows.map((x, i) => {
            const v = obj(x);
            return inheritedHere ? (
              <div key={i}>
                {str(v.description)} <code>{str(v.url)}</code>
              </div>
            ) : (
              <div className="pub-line" key={i}>
                {text("Name", v.description, (description) => {
                  set(i, { ...v, description });
                })}
                {text("URL", v.url, (url) => {
                  set(i, { ...v, url });
                })}
                <button
                  aria-label={tr("Remove server") + " " + String(i + 1)}
                  onClick={() => {
                    write(rows.filter((_, j) => j !== i));
                  }}
                >
                  <Icon name="close" />
                </button>
              </div>
            );
          })}
        </>
      );
    }
    if (name === "security") {
      const available = Object.fromEntries(
        [...inheritedMap(parents, "schemes")].map(([k, r]) => [k, r.value]),
      );
      return (
        <>
          <Security
            local={local}
            inherited={inherited}
            available={{ ...available, ...obj(read(publication.schemes)) }}
            write={write}
          />
          {goTo("Security schemes", "Manage schemes")}
        </>
      );
    }
    if (name === "body") {
      if (effective !== undefined && !record(effective)) return complex();
      if (inheritedHere)
        return (
          <div className="pub-line">
            {tr("From") + " "}
            {inheritedHere.name}
            <button
              onClick={() => {
                write(inherited);
              }}
            >
              {tr("Override")}
            </button>
          </div>
        );
      return (
        <Content value={obj(effective)} models={models} save={write} body />
      );
    }
    if (local !== undefined && !record(local)) return complex();
    return (
      <Definitions
        name={name}
        local={obj(local)}
        models={models}
        parents={parents}
        write={write}
      />
    );
  }
  return (
    <div className="book pub-fields">
      {fields()}
      {name === "schemes" && goTo("Security", "Security requirements")}
      {(name === "body" || name === "responses") && (
        <div className="pub-line">
          {goTo("Schemas", "Manage schemas")}
          {examples > 0 &&
            goTo("Examples", "Examples (" + String(examples) + ")")}
        </div>
      )}
      {source !== undefined &&
        (name === "body" ||
          name === "servers" ||
          (name === "security" && local === null)) && (
          <button
            onClick={() => {
              save();
            }}
          >
            {owner ? tr("Restore inherited") : tr("Reset")}
          </button>
        )}
      <details className="pub-source">
        <summary>{tr("OpenAPI JSON")}</summary>
        <Code
          label={tr("OpenAPI") + " " + name}
          id={"publish" + name}
          value={source ?? ""}
          lang="JSON"
          set={(v) => {
            save(v || undefined);
          }}
        />
      </details>
    </div>
  );
}
