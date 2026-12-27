import { SoapValidation } from "./SoapValidation";
import { formModel, xsi } from "../../../common/api/soap-form";
import { useMemo, useState } from "react";
import { editUrl } from "../../../common/api/prepare";
import type { Definition } from "../../../common/api/rest";
import {
  envelope,
  envelopes,
  readEnvelope,
  soapSource,
  escapeXml,
} from "../../../common/api/soap";
import type { Generation } from "../../../common/api/wsdl";
import { inspectWsdl, retrieve, type Catalogue } from "./wsdl-client";
import {
  newItem,
  type Item,
  type Settings,
  messageFields,
} from "../../../common/api/rest";
import { compareOperation, operations } from "../../../common/api/soap-import";
import type { Client } from "./client";
import type {
  Snapshot,
  Unit,
  ImportPlan,
} from "../../../common/api/interchange";
import { Modal } from "./controls";
import { Template } from "./edit/Template";
import { Code } from "./edit/Code";
import { labelText, tr } from "./i18n";

type Change = (
  patch: Partial<Definition>,
  publication?: import("../../../common/api/interchange").WsdlPublication,
) => void;

export function startSoap(d: Definition, fresh: boolean): Partial<Definition> {
  let version = d.soap?.version ?? "1.2";
  if (d.body && !d.soap) {
    try {
      version = readEnvelope(d.body).version;
    } catch {
      /* Keep malformed drafts editable. */
    }
  }
  return {
    soap: d.soap ?? { version, action: "" },
    ...(!d.body ? { body: envelope(version) } : {}),
    ...(fresh && d.method === "GET" && d.mode === "None" && !d.body
      ? { method: "POST" }
      : {}),
  };
}

export function SoapOptions({ d, change }: { d: Definition; change: Change }) {
  const [open, show] = useState(false);
  const soap = d.soap ?? { version: "1.2", action: "" };
  const other = soap.version === "1.2" ? "1.1" : "1.2";
  return (
    <>
      <div className="soap-options">
        {!!soap.contract?.schemas.length && (
          <SoapValidation source={d.body} schemas={soap.contract.schemas} />
        )}
        <select
          aria-label={tr("SOAP version")}
          value={soap.version}
          onChange={(e) => {
            const version = e.target.value === "1.1" ? "1.1" : "1.2";
            change({
              soap: { ...soap, version },
              ...(d.body === envelope(soap.version)
                ? { body: envelope(version) }
                : {}),
            });
          }}
        >
          {["1.1", "1.2"].map((v) => (
            <option key={v} value={v}>
              {"SOAP " + v}
            </option>
          ))}
        </select>
        <Template
          aria-label={tr("SOAP action")}
          placeholder={tr("SOAP action")}
          value={soap.action}
          onChange={(e) => {
            change({ soap: { ...soap, action: e.target.value } });
          }}
        />
        <button
          onClick={() => {
            show(true);
          }}
        >
          {tr("From WSDL")}
        </button>
      </div>
      {d.body.includes(envelopes[other]) &&
        !d.body.includes(envelopes[soap.version]) && (
          <small>
            {tr(
              "The envelope namespace differs from the selected SOAP version.",
            )}{" "}
            <button
              className="mini"
              onClick={() => {
                change({
                  body: d.body.replace(
                    envelopes[other],
                    envelopes[soap.version],
                  ),
                });
              }}
            >
              {tr("Update namespace")}
            </button>
          </small>
        )}
      <label className="check">
        <input
          type="checkbox"
          checked={!!soap.addressing}
          onChange={(e) => {
            change({ soap: { ...soap, addressing: e.target.checked } });
          }}
        />
        {"WS-Addressing"}
      </label>
      <details>
        <summary>
          {tr("SOAP attachments")} ({soap.attachments?.length ?? 0})
        </summary>
        <label className="check">
          <input
            type="checkbox"
            checked={!!soap.mtom}
            onChange={(e) => {
              change({ soap: { ...soap, mtom: e.target.checked } });
            }}
          />
          {"MTOM / XOP"}
        </label>
        <small>
          {tr("Attachment contents are saved and shared with the request.")}
        </small>
        {(soap.attachments ?? []).map((a, i) => (
          <div key={i} className="line">
            {(["id", "type"] as const).map((k) => (
              <input
                key={k}
                aria-label={k === "id" ? "Content-ID" : "Content-Type"}
                value={a[k]}
                onChange={(e) => {
                  change({
                    soap: {
                      ...soap,
                      attachments:
                        soap.attachments?.map((v, j) =>
                          i === j ? { ...v, [k]: e.target.value } : v,
                        ) ?? [],
                    },
                  });
                }}
              />
            ))}
            <button
              onClick={() => {
                change({
                  soap: {
                    ...soap,
                    attachments:
                      soap.attachments?.filter((_, j) => j !== i) ?? [],
                  },
                });
              }}
            >
              {tr("Remove")}
            </button>
          </div>
        ))}
        <input
          type="file"
          aria-label={tr("SOAP attachments")}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            if (file.size > 1048576) {
              e.target.setCustomValidity("1 MiB");
              e.target.reportValidity();
              return;
            }
            e.target.setCustomValidity("");
            e.target.value = "";
            const reader = new FileReader();
            reader.onload = () => {
              if (typeof reader.result === "string")
                change({
                  soap: {
                    ...soap,
                    attachments: [
                      ...(soap.attachments ?? []),
                      {
                        id:
                          file.name.replace(/[^a-zA-Z0-9_.-]/g, "_") + "@tgam",
                        type: file.type || "application/octet-stream",
                        data: reader.result.split(",")[1] ?? "",
                      },
                    ],
                  },
                });
            };
            reader.readAsDataURL(file);
          }}
        />
      </details>
      {soap.contract && (
        <details>
          <summary>
            {soap.contract.service} · {soap.contract.operation}
          </summary>
          <p>
            {soap.contract.port} · {soap.contract.binding} ·{" "}
            {soap.contract.style}
          </p>
          <p>{soap.contract.documentation}</p>
          <p>{soap.contract.policies.join(", ")}</p>
          {soap.contract.schemas.map((schema, i) => (
            <pre key={i}>{schema}</pre>
          ))}
        </details>
      )}
      {open && (
        <WsdlDialog
          d={d}
          change={change}
          close={() => {
            show(false);
          }}
        />
      )}
    </>
  );
}

function diagnostic(error: unknown) {
  const [message, ...details] = (
    error instanceof Error ? error.message : ""
  ).split(" · ");
  return [labelText(message || "Malformed XML."), ...details].join(" · ");
}
export function SoapImport({ c, item }: { c: Client; item: Item }) {
  const [open, show] = useState(false);
  const [snapshot, set] = useState<Snapshot>();
  const [docs, list] = useState<Unit[]>();
  return (
    <>
      <button
        disabled={!item.id}
        onClick={() => {
          c.run(async () => {
            const info = await c.call<Snapshot>("/exchange");
            set(info);
            show(true);
          });
        }}
      >
        {tr("From WSDL")}
      </button>
      <button
        disabled={!item.id}
        onClick={() => {
          c.run(async () => {
            const info = await c.call<Snapshot>("/exchange");
            list(operations(info.items, item.id));
          });
        }}
      >
        {tr("Service documentation")}
      </button>
      {docs && (
        <Modal
          close={() => {
            list(undefined);
          }}
        >
          <div className="wsdl">
            <h2>{tr("Service documentation")}</h2>
            {!docs.length && <p>{tr("No imported operations.")}</p>}
            {docs.map((unit) => {
              const info = unit.request.soap?.contract;
              return (
                info && (
                  <details key={unit.id}>
                    <summary>
                      {info.service} · {info.port} · {info.operation}
                    </summary>
                    <button
                      onClick={() => {
                        list(undefined);
                        c.run(() => c.open(unit.id));
                      }}
                    >
                      {unit.name}
                    </button>
                    <p>
                      {info.binding} · {info.style} ·{" "}
                      {unit.request.soap?.version}
                    </p>
                    <p>{info.documentation}</p>
                    <p>{info.policies.join(", ")}</p>
                    {info.schemas.map((schema, i) => (
                      <pre key={i}>{schema}</pre>
                    ))}
                  </details>
                )
              );
            })}
          </div>
        </Modal>
      )}
      {open && snapshot && (
        <WsdlDialog
          d={item.request}
          change={() => undefined}
          destination={{ c, item, snapshot }}
          close={() => {
            show(false);
          }}
        />
      )}
    </>
  );
}
function WsdlDialog({
  d,
  change,
  close,
  destination,
}: {
  d: Definition;
  change: Change;
  close: () => void;
  destination?: { c: Client; item: Item; snapshot: Snapshot };
}) {
  const [data, set] = useState<Catalogue>();
  const [problem, report] = useState("");
  const [source, edit] = useState("");
  const [url, address] = useState("");
  const [authorization, auth] = useState("");
  const [documents, store] = useState<string[]>([]);
  const [options, configure] = useState<Generation>({
    mode: "Required",
    defaults: true,
  });
  const [busy, reading] = useState(false);
  const [remove, drop] = useState<string[]>([]);
  const [selected, pick] = useState<number[]>([]);
  const [[s, p, o], select] = useState<[number, number, number]>([0, 0, 0]);
  const service = data?.services[s],
    port = service?.ports[p],
    operation = port?.operations[o];
  const draft = operation?.draft;
  const issue = problem || port?.problem || operation?.problem;
  async function load(files: File[], remote = false, append = false) {
    report("");
    reading(true);
    set(undefined);
    pick([]);
    drop([]);
    try {
      if (files.length > 32 || files.reduce((n, f) => n + f.size, 0) > 2097152)
        throw Error("WSDL and schemas exceed the import limit.");
      const sources = append
        ? [...documents]
        : await Promise.all(files.map((f) => f.text()));
      if (remote) sources.push(await retrieve(url, authorization));
      else if (source.trim() && !append) sources.unshift(source);
      if (
        sources.length > 32 ||
        sources.reduce((n, v) => n + v.length, 0) > 2097152
      )
        throw Error("WSDL and schemas exceed the import limit.");
      store(sources);
      set(await inspectWsdl(sources, options));
      select([0, 0, 0]);
    } catch (e) {
      report(diagnostic(e));
    } finally {
      reading(false);
    }
  }
  async function preview(service: number, endpoint: number, next = options) {
    reading(true);
    report("");
    pick([]);
    drop([]);
    configure(next);
    select([service, endpoint, 0]);
    try {
      set(await inspectWsdl(documents, next, [service, endpoint]));
    } catch (e) {
      set(undefined);
      report(diagnostic(e));
    } finally {
      reading(false);
    }
  }
  const existing = useMemo(
    () =>
      destination
        ? operations(destination.snapshot.items, destination.item.id)
        : [],
    [destination],
  );
  const scoped = existing.filter((i) => {
    const old = i.request.soap?.contract;
    return (
      old &&
      old.port === port?.name &&
      old.service === service?.name.split(" · ")[0]
    );
  });
  const missing = scoped.filter(
    (i) =>
      !port?.operations.some(
        (op) => op.name === i.request.soap?.contract?.operation,
      ),
  );
  function match(soap: Definition["soap"]) {
    const info = soap?.contract;
    return scoped.filter((i) => {
      const old = i.request.soap?.contract;
      return (
        old &&
        info &&
        old.service === info.service &&
        old.port === info.port &&
        old.operation === info.operation
      );
    });
  }
  async function apply() {
    if (!port || !destination) return;
    const { c, item, snapshot } = destination;
    const changes: Unit[] = [];
    if (c.tabs.some((t) => t.modified && remove.includes(t.item.id)))
      throw Error("Save changes before importing.");
    const parents = new Set(scoped.map((i) => i.parent));
    for (const index of selected) {
      const fresh = port.operations[index]?.draft;
      if (!fresh) continue;
      const old = match(fresh.soap)[0];
      if (old && c.tabs.some((t) => t.item.id === old.id && t.modified))
        throw Error("Save changes before importing.");
      const unit = old ?? {
        ...newItem(
          "request",
          parents.size === 1 ? (scoped[0]?.parent ?? item.id) : item.id,
          fresh.soap.contract.operation,
        ),
        id: crypto.randomUUID(),
        position: snapshot.items.length + changes.length,
      };
      changes.push({
        ...unit,
        settings: {
          ...unit.settings,
          book: {
            ...unit.settings.book,
            wsdl: { ...fresh.wsdl, ...unit.settings.book?.wsdl },
          },
        },
        request: compareOperation(unit.request, fresh.soap.contract).request,
      });
    }
    await c.call("/exchange", {
      version: snapshot.version,
      label: "WSDL · " + item.name,
      changes,
      remove,
      links: [],
    } satisfies ImportPlan);
    close();
    await c.refresh();
  }
  return (
    <Modal close={close}>
      <div className="wsdl">
        <h2>{tr("From WSDL")}</h2>
        <small>
          {tr("Select WSDL and XSD files together. TGAM reads them locally.")}
        </small>
        <div className="line">
          <input
            type="url"
            aria-label={tr("WSDL URL")}
            placeholder={tr("WSDL URL")}
            value={url}
            onChange={(e) => {
              address(e.target.value);
              auth("");
            }}
          />
          <input
            type="password"
            autoComplete="off"
            aria-label={tr("WSDL Authorization")}
            placeholder={tr("Authorization")}
            value={authorization}
            onChange={(e) => {
              auth(e.target.value);
            }}
          />
          <button disabled={!url || busy} onClick={() => void load([], true)}>
            {tr("Read URL")}
          </button>
        </div>
        {data?.links.map((link) => (
          <button
            key={link}
            className="mini"
            disabled={busy}
            onClick={() => {
              try {
                address(new URL(link, url || undefined).href);
                auth("");
              } catch {
                report(tr("Expected an HTTP or HTTPS endpoint."));
              }
            }}
          >
            {link}
          </button>
        ))}
        {!!documents.length && (
          <button
            disabled={busy || !url}
            onClick={() => void load([], true, true)}
          >
            {tr("Add reference URL")}
          </button>
        )}
        <label>
          {tr("Paste WSDL")}
          <textarea
            spellCheck={false}
            rows={3}
            disabled={busy}
            value={source}
            onChange={(e) => {
              edit(e.target.value);
              set(undefined);
              report("");
            }}
          />
        </label>
        <div className="line">
          <label>
            {tr("Folder")}
            <input
              type="file"
              multiple
              ref={(e) => {
                if (e) e.setAttribute("webkitdirectory", "");
              }}
              disabled={busy}
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []).filter((f) =>
                  /\.(wsdl|xml|xsd)$/i.test(f.name),
                );
                e.target.value = "";
                void load(files);
              }}
            />
          </label>
          <input
            type="file"
            aria-label={tr("WSDL and schema files")}
            multiple
            disabled={busy}
            accept=".wsdl,.xml,.xsd"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = "";
              if (files.length) void load(files);
            }}
          />
          <button
            disabled={!source.trim() || busy}
            onClick={() => void load([])}
          >
            {tr("Read WSDL")}
          </button>
        </div>
        {data && (
          <>
            <label>
              {tr("Service")}
              <select
                value={s}
                onChange={(e) => {
                  void preview(Number(e.target.value), 0);
                }}
              >
                {data.services.map((v, i) => (
                  <option key={i} value={i}>
                    {v.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {tr("Endpoint")}
              <select
                value={p}
                onChange={(e) => {
                  void preview(s, Number(e.target.value));
                }}
              >
                {service?.ports.map((v, i) => (
                  <option key={i} value={i}>
                    {v.name + " · " + v.address}
                  </option>
                ))}
              </select>
            </label>
            {!port && <p role="alert">{tr("No service ports found.")}</p>}
            {port && port.operations.length > 0 && (
              <label>
                {tr("Operation")}
                <select
                  value={o}
                  onChange={(e) => {
                    select([s, p, Number(e.target.value)]);
                  }}
                >
                  {port.operations.map((v, i) => (
                    <option key={i} value={i}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="line">
              <select
                aria-label={tr("Template")}
                disabled={busy}
                value={options.mode}
                onChange={(e) =>
                  void preview(s, p, {
                    ...options,
                    mode: e.target.value as Generation["mode"],
                  })
                }
              >
                {(
                  [
                    "Required",
                    "All",
                    "Examples",
                    "Placeholders",
                    "Empty",
                  ] as const
                ).map((mode) => (
                  <option key={mode} value={mode}>
                    {tr(mode)}
                  </option>
                ))}
              </select>
              <label>
                <input
                  type="checkbox"
                  checked={options.defaults}
                  disabled={busy}
                  onChange={(e) =>
                    void preview(s, p, {
                      ...options,
                      defaults: e.target.checked,
                    })
                  }
                />
                {tr("Schema defaults")}
              </label>
            </div>
            {destination &&
              port?.operations.map((op, i) => {
                const found = match(op.draft?.soap),
                  old = found[0]?.request,
                  base = old?.soap?.contract?.baseline;
                const diff =
                  old && op.draft?.soap.contract
                    ? compareOperation(old, op.draft.soap.contract)
                    : undefined;
                const unchanged =
                  base &&
                  JSON.stringify(old.soap?.contract) ===
                    JSON.stringify(op.draft?.soap.contract);
                return (
                  <label className="check" key={i}>
                    <input
                      type="checkbox"
                      disabled={!op.draft || found.length > 1}
                      checked={selected.includes(i)}
                      onChange={(e) => {
                        pick(
                          e.target.checked
                            ? [...selected, i]
                            : selected.filter((n) => n !== i),
                        );
                      }}
                    />
                    {op.name} ·{" "}
                    {found.length > 1
                      ? tr("Conflict")
                      : op.problem
                        ? labelText(op.problem)
                        : unchanged
                          ? tr("Unchanged")
                          : old
                            ? tr("Update")
                            : tr("New")}{" "}
                    {!!diff?.conflicts.length &&
                      tr("Conflict") + " (" + diff.conflicts.join(", ") + ") "}
                    {!!diff?.edited.length && tr("Keep local edits")}
                  </label>
                );
              })}
            {missing.map((i) => (
              <label className="check" key={i.id}>
                <input
                  type="checkbox"
                  checked={remove.includes(i.id)}
                  onChange={(e) => {
                    drop(
                      e.target.checked
                        ? [...remove, i.id]
                        : remove.filter((id) => id !== i.id),
                    );
                  }}
                />
                {tr("Remove")} · {i.name} · {tr("Missing from WSDL")}
              </label>
            ))}
            {draft && port && (
              <>
                <p>{"POST " + port.address}</p>
                <small>
                  {"SOAP " + draft.soap.version + " · " + draft.soap.action}
                </small>
                <pre>{draft.body}</pre>
              </>
            )}
            {[...data.warnings, ...(draft?.warnings ?? [])].map((w) => (
              <p key={w}>{labelText(w)}</p>
            ))}
          </>
        )}
        {issue && <p role="alert">{labelText(issue)}</p>}
        <footer>
          <button onClick={close}>{tr("Cancel")}</button>
          <button
            className="primary"
            disabled={
              busy ||
              (destination
                ? !selected.length && !remove.length
                : !draft || !port)
            }
            onClick={() => {
              if (destination) {
                reading(true);
                void apply()
                  .catch((e: unknown) => {
                    report(diagnostic(e));
                  })
                  .finally(() => {
                    reading(false);
                  });
                return;
              }
              if (!draft || !port) return;
              change(
                {
                  ...editUrl(d, port.address),
                  method: "POST",
                  body: draft.body,
                  soap: { ...d.soap, ...draft.soap },
                },
                draft.wsdl,
              );
              close();
            }}
          >
            {destination ? tr("Import") : tr("Replace URL and envelope")}
          </button>
        </footer>
      </div>
    </Modal>
  );
}

function inspect(source: string) {
  try {
    return soapSource(source);
  } catch {
    return null;
  }
}
export function SoapBody({
  d,
  change,
  id,
}: {
  d: Definition;
  change: Change;
  id: string;
}) {
  const [view, setView] = useState<"Full XML" | "Body XML" | "Form">(
    "Full XML",
  );
  const parsed = useMemo(() => inspect(d.body), [d.body]);
  // Keep the outer source stable while the user types temporarily invalid XML.
  const [frame, remember] = useState({ prefix: "", suffix: "", blank: "" });
  const fragment =
    view === "Body XML" &&
    (d.body === frame.blank ||
      (d.body.startsWith(frame.prefix) && d.body.endsWith(frame.suffix)));
  const set = (body: string) => {
    change({ body });
  };
  return (
    <>
      <SoapOptions d={d} change={change} />
      <div className="tabs">
        {(["Full XML", "Body XML", "Form"] as const).map((v) => (
          <button
            key={v}
            disabled={!parsed && v !== "Full XML" && v !== view}
            aria-pressed={v === view}
            onClick={() => {
              if (v === "Body XML" && parsed)
                remember({
                  blank: parsed.range(parsed.body).outer.endsWith("/>")
                    ? d.body
                    : "",
                  prefix: parsed.range(parsed.body).prefix,
                  suffix: parsed.range(parsed.body).suffix,
                });
              setView(v);
            }}
          >
            {tr(v)}
          </button>
        ))}
      </div>
      {!parsed && (
        <small>
          {tr("Body and form views require a readable envelope.")}{" "}
          {tr("Full XML")}
        </small>
      )}
      {view === "Form" && parsed ? (
        <SoapForm
          parsed={parsed}
          set={set}
          schemas={d.soap?.contract?.schemas ?? []}
        />
      ) : (
        <Code
          key={view}
          id={id + "-" + view}
          lang="XML"
          template
          label={fragment ? tr("Body XML") : tr("SOAP envelope")}
          value={
            fragment
              ? d.body === frame.blank
                ? ""
                : d.body.slice(
                    frame.prefix.length,
                    d.body.length - frame.suffix.length,
                  )
              : d.body
          }
          set={(text) => {
            set(fragment ? frame.prefix + text + frame.suffix : text);
          }}
        />
      )}
    </>
  );
}
function SoapForm({
  parsed,
  set,
  schemas,
}: {
  parsed: ReturnType<typeof soapSource>;
  set: (body: string) => void;
  schemas: string[];
}) {
  const { body, range } = parsed;
  const model = useMemo(() => {
    try {
      return formModel(schemas);
    } catch {
      return formModel([]);
    }
  }, [schemas]);
  type Member = (typeof model.roots)[number];
  let budget = 512;
  function rows(
    parent: typeof body,
    expected: Member[],
    depth: number,
  ): React.ReactNode {
    if (depth > 24 || budget <= 0)
      return <small>{tr("Edit mixed content in XML.")}</small>;
    const fields = Array.from(parent.children);
    const matches = (element: typeof body, f: Member) =>
      element.localName === f.name && (element.namespaceURI ?? "") === f.ns;
    const items = fields.slice(0, budget).map((node, i) => {
      if (--budget < 0) return null;
      const member = expected.find((f) => matches(node, f));
      const span = range(node);
      const nil = node.getAttributeNodeNS(xsi, "nil");
      const plain = Array.from(node.childNodes).every((n) => n.nodeType === 3);
      const previous = fields[i - 1];
      const attributes = Array.from(node.attributes).filter(
        (a) => !a.name.startsWith("xmlns") && a !== nil,
      );
      const members = model.members(member?.type);
      const leaf = plain && !members.length;
      return (
        <fieldset key={i} className="soap-node">
          <legend>
            {node.tagName} {member?.required ? "*" : ""} {member?.label}{" "}
            {member?.multiple ? "[]" : ""}
          </legend>
          {attributes.map((a) => (
            <label key={a.name}>
              @{a.name}
              <Template
                value={a.value}
                onChange={(e) => {
                  set(span.attribute(a.name, e.target.value));
                }}
              />
              <button
                className="mini"
                onClick={() => {
                  set(span.attribute(a.name, null));
                }}
              >
                {tr("Remove")}
              </button>
            </label>
          ))}
          {model
            .attributes(member?.type)
            .filter((n) => !node.hasAttribute(n))
            .map((n) => (
              <button
                key={n}
                className="mini"
                onClick={() => {
                  set(span.attribute(n, ""));
                }}
              >
                + @{n}
              </button>
            ))}
          {leaf && !nil && (
            <Template
              aria-label={node.tagName}
              value={node.textContent ?? ""}
              onChange={(e) => {
                set(span.fill(escapeXml(e.target.value)));
              }}
            />
          )}
          {leaf &&
            !nil &&
            member?.options.map((v) => (
              <button
                className="mini"
                key={v}
                onClick={() => {
                  set(span.fill(escapeXml(v)));
                }}
              >
                {v}
              </button>
            ))}
          {!plain && !node.children.length && (
            <small>{tr("Edit mixed content in XML.")}</small>
          )}
          {!nil && rows(node, members, depth + 1)}
          {(nil || !node.childNodes.length) && (
            <button
              className="mini"
              aria-pressed={!!nil}
              onClick={() => {
                if (nil) set(span.attribute(nil.name, null));
                else {
                  let prefix = "xsi";
                  while (
                    node.lookupNamespaceURI(prefix) &&
                    node.lookupNamespaceURI(prefix) !== xsi
                  )
                    prefix += "_";
                  const tag = span.outer.replace(
                    /^<[^\s/>]+/,
                    (tag) =>
                      tag +
                      (node.lookupNamespaceURI(prefix) === xsi
                        ? " "
                        : " xmlns:" + prefix + '="' + xsi + '" ') +
                      prefix +
                      ':nil="true"',
                  );
                  set(span.replace(tag));
                }
              }}
            >
              {"xsi:nil"}
            </button>
          )}
          {previous && (
            <button
              className="mini"
              onClick={() => {
                set(span.swapBefore(previous));
              }}
            >
              {tr("Move up")}
            </button>
          )}
          <button
            className="mini"
            onClick={() => {
              set(span.replace(span.outer + span.outer));
            }}
          >
            {tr("Duplicate")}
          </button>
          <button
            className="mini"
            onClick={() => {
              set(span.replace(""));
            }}
          >
            {tr("Remove")}
          </button>
        </fieldset>
      );
    });
    return (
      <>
        {items}
        {expected
          .filter((f) => f.multiple || !fields.some((n) => matches(n, f)))
          .map((f, i) => (
            <button
              className="mini"
              key={i}
              onClick={() => {
                const span = range(parent);
                const later = fields.find(
                  (n) =>
                    expected.findIndex((g) => matches(n, g)) >
                    expected.indexOf(f),
                );
                if (later) {
                  const next = range(later);
                  set(next.replace(f.xml + next.outer));
                } else set(span.fill(span.inner + f.xml));
              }}
            >
              + {f.name}
              {f.choice ? " · " + tr("Choice") : ""}
            </button>
          ))}
      </>
    );
  }
  return (
    <div className="soap-form">
      {rows(body, model.roots, 0)}
      {(!body.children.length || budget <= 0) && (
        <small>{tr("Edit mixed content in XML.")}</small>
      )}
    </div>
  );
}
export function SoapSecurity({
  s,
  change,
}: {
  s: Settings;
  change: (patch: Settings) => void;
}) {
  const policy = s.messageSecurity;
  const labels = {
    username: "Username",
    password: "Password",
    sign: "Signing key (PEM)",
    verify: "Verification key (PEM)",
    encrypt: "Encryption key",
    decrypt: "Decryption key",
    token: "Security token XML",
  } as const;
  return (
    <fieldset className="soap-node">
      <legend>{tr("Message security")}</legend>
      <select
        aria-label={tr("Message security")}
        value={policy?.mode ?? "Inherit"}
        onChange={(e) => {
          const mode = e.target.value;
          if (mode === "Inherit") {
            const next = { ...s };
            delete next.messageSecurity;
            change(next);
          } else
            change({
              ...s,
              messageSecurity: {
                ...policy,
                mode: mode === "None" ? "None" : "Enabled",
              },
            });
        }}
      >
        <option value="Inherit">{tr("Inherit")}</option>
        <option value="None">{tr("No Auth")}</option>
        <option value="Enabled">{"WS-Security"}</option>
      </select>
      {policy?.mode === "Enabled" && (
        <>
          <small>
            {tr(
              "Literal values are saved with this item. Use personal references for private keys and credentials.",
            )}
          </small>
          <p>{"UsernameToken · X.509 · SAML · AES-256-GCM"}</p>
          {messageFields.map((key) => (
            <label key={key}>
              {tr(labels[key])}
              <Template
                placeholder={"{{" + key + "}}"}
                value={policy[key] ?? ""}
                onChange={(e) => {
                  change({
                    ...s,
                    messageSecurity: { ...policy, [key]: e.target.value },
                  });
                }}
              />
            </label>
          ))}
          <label>
            <input
              type="checkbox"
              checked={policy.digest === true}
              onChange={(e) => {
                change({
                  ...s,
                  messageSecurity: { ...policy, digest: e.target.checked },
                });
              }}
            />
            {"PasswordDigest"}
          </label>
          <label>
            <input
              type="checkbox"
              checked={policy.timestamp === true}
              onChange={(e) => {
                change({
                  ...s,
                  messageSecurity: { ...policy, timestamp: e.target.checked },
                });
              }}
            />
            {tr("Timestamp")}
          </label>
        </>
      )}
    </fieldset>
  );
}
