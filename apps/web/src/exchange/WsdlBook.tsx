import { useState } from "react";
import type {
  Book,
  Snapshot,
  Unit,
  WsdlPublication,
} from "../../../../common/api/interchange";
import type { Entry } from "../../../../common/api/rest";
import { suggestWsdl, xmlName } from "../../../../common/api/wsdl-publication";
import { diagnose } from "../../../../common/api/swagger-check";
import { CategoryPane } from "../CategoryPane";
import type { Client, Tab } from "../client";
import { Code } from "../edit/Code";
import { Icon } from "../icons";
import { tr, labelText } from "../i18n";
import { Findings } from "./Findings";
import { ExampleChoice, PublicationChoice } from "./PublicationChoice";
import {
  branch,
  configure,
  exportZip,
  includeParents,
  rootOf,
} from "./publication";
import { Operations } from "./Operations";

const labels = {
  service: "Service",
  namespace: "Target namespace",
  port: "Port",
  binding: "Binding",
  endpoint: "Endpoint",
  operation: "Operation",
  action: "SOAP action",
  description: "Public description",
  authentication: "Authentication",
  input: "Input element",
  output: "Output element",
  faults: "Faults",
  schemas: "Schemas",
  version: "SOAP version",
};
type Key = keyof typeof labels;
export function WsdlBook({
  c,
  t,
  parents,
}: {
  c: Client;
  t: Tab;
  parents: Entry[];
}) {
  const item = t.item,
    book = item.settings.book ?? {},
    w = book.wsdl ?? {},
    request = item.kind === "request",
    collection = item.kind === "collection",
    root = rootOf(c, item);
  const ancestors = parents
    .filter((p) => p.kind === "folder" || p.kind === "collection")
    .map(
      (e) =>
        c.tabs.find((x) => x.item.id === e.id && !x.historical && !x.example)
          ?.item ?? e,
    );
  const inherited = ancestors.reduce<WsdlPublication>(
    (prev, x) => ({ ...prev, ...x.settings.book?.wsdl }),
    {},
  );
  const blocked = ancestors.filter((e) => !e.settings.book?.wsdl?.included);
  function save(patch: Partial<Book>) {
    c.edit(t, { settings: { ...item.settings, book: { ...book, ...patch } } });
  }
  function set(key: Key | "tryIt", value: string | boolean | undefined) {
    const wsdl = { ...w, [key]: value };
    if (value === undefined || (value === "" && key !== "action"))
      Reflect.deleteProperty(wsdl, key);
    save({ wsdl });
  }
  function field(key: Key, placeholder = "") {
    const label = labelText(labels[key]);
    const hint = placeholder || inherited[key] || "";
    return (
      <label key={key}>
        {label}
        {key === "version" ? (
          <select
            value={w.version ?? ""}
            onChange={(e) => {
              set(key, e.target.value);
            }}
          >
            <option value="">
              {tr("Inherit")} · {hint || "1.2"}
            </option>
            <option>1.1</option>
            <option>1.2</option>
          </select>
        ) : key === "description" || key === "faults" ? (
          <textarea
            value={w[key] ?? ""}
            placeholder={placeholder}
            onChange={(e) => {
              set(key, e.target.value);
            }}
          />
        ) : (
          <input
            value={w[key] ?? ""}
            placeholder={hint}
            onChange={(e) => {
              set(key, e.target.value);
            }}
          />
        )}
      </label>
    );
  }
  return (
    <>
      <div className="publish-row">
        <PublicationChoice
          label={tr("Include in WSDL Web")}
          choices={["Include", "Exclude"] as const}
          selected={w.included ? "Include" : "Exclude"}
          eyes
          select={(v) => {
            c.include(t, v === "Include");
          }}
        />
        {w.included && blocked.length > 0 && (
          <small>
            {tr("Excluded by")} {blocked.map((x) => x.name).join(", ")}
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
      <CategoryPane
        label="WSDL Web"
        active={t.publicationSection}
        onSelect={(publicationSection) => {
          c.patch(t, { publicationSection });
        }}
        sections={[
          ...(!request && root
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
              <div className="book wsdl-fields">
                {collection ? (
                  <>
                    {field("service", xmlName(item.name))}
                    {field(
                      "namespace",
                      "urn:" + (w.service || xmlName(item.name)),
                    )}
                  </>
                ) : (
                  field("service")
                )}
                {request && field("operation")}
                {field("port")}
                {field("binding")}
                {field("endpoint")}
                {field("version")}
                {request && field("action")}
                <label>
                  {tr("Try it out")}
                  <select
                    value={String(w.tryIt ?? "")}
                    onChange={(e) => {
                      set(
                        "tryIt",
                        e.target.value ? e.target.value === "true" : undefined,
                      );
                    }}
                  >
                    <option value="">
                      {tr("Inherit")} ·{" "}
                      {labelText(inherited.tryIt ? "Enabled" : "Disabled")}
                    </option>
                    <option value="true">{labelText("Enabled")}</option>
                    <option value="false">{labelText("Disabled")}</option>
                  </select>
                </label>
                {field("authentication")}
                {field("description")}
              </div>
            ),
          },
          ...(request
            ? [
                {
                  name: "Messages",
                  icon: "layers" as const,
                  content: (
                    <div className="book wsdl-fields">
                      {field("input", "{urn:service}Lookup")}
                      {field("output", "{urn:service}Product")}
                      {field(
                        "faults",
                        "UnknownProduct {urn:service}ProductFault",
                      )}
                    </div>
                  ),
                },
              ]
            : []),
          {
            name: "Schemas",
            icon: "code",
            content: (
              <div className="book">
                {ancestors.map(
                  (x) =>
                    x.settings.book?.wsdl?.schemas && (
                      <details key={x.id}>
                        <summary>{x.name}</summary>
                        <pre>{x.settings.book.wsdl.schemas}</pre>
                      </details>
                    ),
                )}
                <Code
                  label="XSD"
                  lang="XML"
                  value={w.schemas ?? ""}
                  set={(value) => {
                    set("schemas", value);
                  }}
                />
              </div>
            ),
          },
          ...(request
            ? [
                {
                  name: "Examples",
                  icon: "flask" as const,
                  content: (
                    <div className="book">
                      {(book.examples ?? []).map((e) => (
                        <div key={e.id} className="x-row">
                          <button
                            onClick={() => {
                              c.patch(t, {
                                pane: "Examples",
                                selectedExample: e.id,
                                fromPublication: true,
                              });
                            }}
                          >
                            {e.name}
                          </button>
                          <ExampleChoice
                            example={e}
                            set={(v) => {
                              save({
                                examples: (book.examples ?? []).map((x) =>
                                  x === e ? v : x,
                                ),
                              });
                            }}
                          />
                        </div>
                      ))}
                      <button
                        onClick={() => {
                          c.patch(t, {
                            pane: "Examples",
                            fromPublication: true,
                          });
                        }}
                      >
                        {tr("Examples")} <Icon name="next" />
                      </button>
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

type Proposal = { unit: Unit; values: WsdlPublication; keys: Key[] };
function propose(unit: Unit): Proposal {
  const values = suggestWsdl(unit);
  const keys = (Object.keys(values) as Key[]).filter(
    (k) => values[k] !== unit.settings.book?.wsdl?.[k],
  );
  return { unit, keys, values };
}
export function WsdlSetup({
  c,
  mode,
  data,
  busy,
  setBusy,
  requests,
}: {
  c: Client;
  mode: NonNullable<Client["swaggerSetup"]>;
  data: Snapshot & { scopeItem: Unit };
  busy: boolean;
  setBusy: (v: boolean) => void;
  requests: (
    selected: Set<string>,
    choose: (v: Set<string>) => void,
  ) => React.ReactNode;
}) {
  const [plans, updatePlans] = useState(() =>
    branch(data.items, mode.scope)
      .filter((x) => x.unit.kind === "request")
      .map((x) => propose(x.unit)),
  );
  const [picked, choose] = useState(() => {
    const included = plans.filter((p) => p.unit.settings.book?.wsdl?.included);
    const focused = plans.find((p) => p.unit.id === mode.focus);
    return new Set(
      (focused ? [focused] : included.length ? included : plans).map(
        (p) => p.unit.id,
      ),
    );
  });
  const [review, show] = useState(false);
  const [enabled, toggle] = useState(
    () =>
      new Set(
        plans.flatMap(({ unit, keys }) =>
          keys
            .filter((k) => unit.settings.book?.wsdl?.[k] === undefined)
            .map((k) => unit.id + ":" + k),
        ),
      ),
  );
  const changes = new Map<string, Book>();
  const selected = plans.filter((p) => picked.has(p.unit.id));
  for (const { unit, keys, values } of selected) {
    const wsdl = { ...unit.settings.book?.wsdl, included: true };
    for (const k of keys)
      if (enabled.has(unit.id + ":" + k))
        Object.assign(wsdl, { [k]: values[k] });
    changes.set(unit.id, { ...unit.settings.book, wsdl });
  }
  includeParents(data.items, changes);
  const next = data.items.map((u) => {
    const book = changes.get(u.id);
    return book ? { ...u, settings: { ...u.settings, book } } : u;
  });
  function apply() {
    if (!review) {
      show(true);
      return;
    }
    setBusy(true);
    c.run(async () => {
      try {
        await c.stagePublication(data.items, data.version, changes);
        await configure(c, mode.scope);
        c.setupSwagger("");
      } finally {
        setBusy(false);
      }
    });
  }
  return (
    <>
      <header>
        <b>{tr("Set up WSDL Web")}</b>
        <span>{data.scopeItem.name}</span>
        <span>{review ? tr("Review changes") : tr("Choose requests")}</span>
      </header>
      <fieldset className="seed-body" disabled={busy}>
        {!review ? (
          requests(picked, choose)
        ) : (
          <div className="seed-page">
            <h3>
              {tr("Include in WSDL Web")} · {picked.size}
            </h3>
            <div className="seed-list">
              {selected.map(({ unit, keys, values }) => (
                <details
                  className="wsdl-proposal"
                  key={unit.id}
                  open={selected.length === 1}
                >
                  <summary>{unit.name}</summary>
                  {keys.map((k) => {
                    const id = unit.id + ":" + k;
                    return (
                      <label key={k}>
                        <input
                          type="checkbox"
                          checked={enabled.has(id)}
                          onChange={(e) => {
                            const copy = new Set(enabled);
                            if (e.target.checked) copy.add(id);
                            else copy.delete(id);
                            toggle(copy);
                          }}
                        />
                        {labelText(labels[k])}
                        {unit.settings.book?.wsdl?.[k] && (
                          <del>{unit.settings.book.wsdl[k]}</del>
                        )}
                        {["endpoint", "action", "operation"].includes(k) ? (
                          <input
                            type="text"
                            aria-label={labelText(labels[k])}
                            value={values[k] ?? ""}
                            onChange={(e) => {
                              const value = e.target.value;
                              updatePlans(
                                plans.map((p) =>
                                  p.unit === unit
                                    ? {
                                        ...p,
                                        values: { ...p.values, [k]: value },
                                      }
                                    : p,
                                ),
                              );
                              toggle(new Set(enabled).add(id));
                            }}
                          />
                        ) : (
                          <code>{values[k]}</code>
                        )}
                      </label>
                    );
                  })}
                </details>
              ))}
            </div>
          </div>
        )}
      </fieldset>
      {review && (
        <Findings
          c={c}
          data={data}
          root={mode.root}
          findings={diagnose(next, mode.root)}
          canDismiss={false}
          resolve={() => null}
        />
      )}
      <footer>
        <button
          disabled={busy}
          onClick={() => {
            c.setupSwagger("");
          }}
        >
          {tr("Cancel")}
        </button>
        {review && (
          <button
            disabled={busy}
            onClick={() => {
              show(false);
            }}
          >
            {tr("Back")}
          </button>
        )}
        <button
          className="primary"
          disabled={busy || !picked.size}
          onClick={apply}
        >
          {review ? tr("Apply to drafts") : tr("Review changes")}
        </button>
      </footer>
    </>
  );
}
