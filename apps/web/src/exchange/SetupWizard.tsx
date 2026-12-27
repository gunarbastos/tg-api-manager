import { WsdlSetup } from "./WsdlBook";
import { Findings } from "./Findings";
import { diagnose } from "../../../../common/api/swagger-check";
import { tr, labelText, quantity, formatMessage } from "../i18n";
import {
  useRef,
  useEffect,
  useState,
  type ReactNode,
  type ComponentProps,
} from "react";
import type {
  Example,
  Snapshot,
  Unit,
} from "../../../../common/api/interchange";
import type { Client } from "../client";
import { Icon } from "../icons";
import { problem } from "../feedback";
import { errorMessage } from "../platform";
import { branch, configure, publicationDrafts } from "./publication";
import {
  areas,
  setupData,
  publicPath,
  selectedChanges,
  setupChanges,
  setupError,
  syncPath,
  types,
  type Area,
  type Proposal,
  type Change,
  type Target,
  type Names,
} from "./setup";
import {
  PublicationChoice,
  ExampleChoice,
  exampleSource,
} from "./PublicationChoice";
import { json } from "./data";
import "./setup.less";

type Mode = NonNullable<Client["swaggerSetup"]>;
type Props = { c: Client; mode: Mode };
type Glyph = ComponentProps<typeof Icon>["name"];
const steps = ["Requests", "Suggestions", "Review"];
const choices = ["None", "Request Only", "Response Only", "Full"] as const;
const captions: Record<Area, [Glyph, string]> = {
  "Include in Swagger UI": [
    "eye",
    "Operations → Include selected requests and parent folders",
  ],
  "Public paths": ["branch", "General → Public path"],
  "Query parameters": [
    "sliders",
    "Parameters → Enabled query keys and inferred types",
  ],
  "Path parameters": ["sliders", "Parameters → Required path parameters"],
  "Request body": [
    "export",
    "Schemas → JSON properties linked from Request body",
  ],
  Responses: [
    "import",
    "Schemas → Response fields by status from saved examples",
  ],
  Examples: ["flask", "Examples → Publication of request and response values"],
};
function multi(
  label: string,
  count: number,
  total: number,
  select: (on: boolean) => void,
  disabled = false,
) {
  return (
    <input
      type="checkbox"
      aria-label={labelText(label)}
      checked={total > 0 && count === total}
      disabled={disabled || !total}
      ref={(input) => {
        if (input) input.indeterminate = count > 0 && count < total;
      }}
      onChange={(e) => {
        select(e.target.checked);
      }}
    />
  );
}
function changeSet<T>(set: Set<T>, rows: T[], on: boolean) {
  const next = new Set(set);
  for (const x of rows) {
    if (on) next.add(x);
    else next.delete(x);
  }
  return next;
}
function Requests({
  items,
  scope,
  picked,
  choose,
}: {
  items: Unit[];
  scope: Unit;
  picked: Set<string>;
  choose: (next: Set<string>) => void;
}) {
  const [folded, fold] = useState(new Set<string>());
  const groups = Map.groupBy(items, (u) => u.parent);
  function row(unit: Unit, depth: number): ReactNode {
    const request = unit.kind === "request";
    const ids = request
      ? [unit.id]
      : branch(items, unit.id)
          .filter((x) => x.unit.kind === "request")
          .map((x) => x.unit.id);
    const count = ids.filter((id) => picked.has(id)).length;
    const open = !folded.has(unit.id);
    return (
      <div key={unit.id}>
        <div
          className={"seed-node" + (request ? "" : " group")}
          style={{ paddingInlineStart: 10 + Math.min(6, depth) * 18 }}
        >
          <label>
            {multi(unit.name, count, ids.length, (on) => {
              choose(changeSet(picked, ids, on));
            })}
            {request ? (
              <strong
                className={
                  unit.request.mode === "SOAP" ? "SOAP" : unit.request.method
                }
              >
                {unit.request.mode === "SOAP" ? "SOAP" : unit.request.method}
              </strong>
            ) : (
              <Icon name={unit.kind === "folder" ? "folder" : "box"} />
            )}
            <span>{unit.name}</span>
            {request ? (
              <code>{publicPath(unit.request.base, "")}</code>
            ) : (
              <small>
                {count} / {ids.length}
              </small>
            )}
          </label>
          {!request && (
            <button
              aria-label={
                (open ? tr("Collapse") + " " : tr("Expand") + " ") + unit.name
              }
              aria-expanded={open}
              onClick={() => {
                fold(changeSet(folded, [unit.id], open));
              }}
            >
              <Icon name={open ? "down" : "next"} />
            </button>
          )}
        </div>
        {open &&
          !request &&
          groups
            .get(unit.id)
            ?.filter((x) => x.kind === "request" || x.kind === "folder")
            .map((x) => row(x, depth + 1))}
      </div>
    );
  }
  return (
    <div className="seed-page">
      <h3>{tr("Choose requests")}</h3>
      <div className="seed-list">{row(scope, 0)}</div>
    </div>
  );
}

function Suggestions({
  plans,
  sections,
  choose,
}: {
  plans: Proposal[];
  sections: Set<Area>;
  choose: (v: Set<Area>) => void;
}) {
  const changes = plans.flatMap((p) => p.changes);
  return (
    <div className="seed-page">
      <h3>{tr("What should TGAM suggest?")}</h3>
      <div className="seed-list">
        {areas.map((area) => {
          const rows = changes.filter((x) => x.area === area);
          const kept = plans.flatMap((p) =>
            p.kept
              .filter((x) => x.area === area)
              .map((x) => p.unit.name + " · " + x.detail),
          );
          const n = rows.filter((x) => x.current !== undefined).length;
          const [icon, detail] = captions[area];
          return (
            <div key={area}>
              <label className="seed-option">
                <input
                  type="checkbox"
                  checked={!!rows.length && sections.has(area)}
                  disabled={!rows.length}
                  onChange={(e) => {
                    choose(changeSet(sections, [area], e.target.checked));
                  }}
                />
                <Icon name={icon} />
                <span>
                  {labelText(area)}
                  <small>{labelText(detail)}</small>
                </span>
                <small>
                  {[
                    rows.length > n
                      ? formatMessage("{count} new", { count: rows.length - n })
                      : "",
                    n ? formatMessage("{count} different", { count: n }) : "",
                  ]
                    .filter(Boolean)
                    .join(" · ") ||
                    (kept.length ? tr("Unchanged") : tr("No suggestions"))}
                </small>
              </label>
              {!!kept.length && (
                <details>
                  <summary>
                    {tr("Kept unchanged (")}
                    {kept.length})
                  </summary>
                  {kept.map((text, i) => (
                    <div key={i}>{labelText(text)}</div>
                  ))}
                </details>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
function destination(glyph: Glyph, category: string, ...parts: string[]) {
  return (
    <span className="seed-destination">
      <Icon name={glyph} />
      {labelText(category)}
      {parts.map((p, i) => (
        <span key={i}>
          <Icon name="next" />
          {labelText(p)}
        </span>
      ))}
    </span>
  );
}
type Edit = (changes: Change[], patch: Partial<Change>) => void;
function choice(row: Change, edit: Edit) {
  return (
    <input
      aria-label={tr("Apply") + " " + row.name}
      type="checkbox"
      checked={row.selected}
      onChange={(e) => {
        edit([row], { selected: e.target.checked });
      }}
    />
  );
}
function typeRow(row: Change, edit: Edit, i: number) {
  const detail = row.parameter
    ? row.parameter.location === "query"
      ? "Query parameter"
      : "Path parameter · Required"
    : row.whole
      ? "Root value"
      : "Property";
  return (
    <div className="seed-prop" key={i}>
      <label>
        {choice(row, edit)}
        <code>{row.name}</code>
        <small>{labelText(detail)}</small>
        {row.current && (
          <small className="changed">
            {tr("Current type ·") + " "}
            {row.current}
          </small>
        )}
      </label>
      <label>
        {row.current ? tr("Proposed type") : tr("Type")}
        <select
          aria-label={tr("Type of") + " " + row.name}
          value={row.value}
          onChange={(e) => {
            edit([row], { selected: true, value: e.target.value });
          }}
        >
          {types.map((t) => (
            <option key={t} value={t}>
              {labelText(t)}
            </option>
          ))}
        </select>
      </label>
      {row.property &&
        (row.property.items || row.property.properties) !== undefined &&
        row.property.type === row.value && (
          <details>
            <summary>{tr("Nested fields")}</summary>
            <pre>{json(row.property)}</pre>
          </details>
        )}
    </div>
  );
}

type Publication = Example["publication"];
function valueFor(ex: Example, v: Publication): Publication {
  if (v === "Full")
    return ex.input && ex.output
      ? "Full"
      : ex.input
        ? "Request Only"
        : "Response Only";
  return (v === "Request Only" && !ex.input) ||
    (v === "Response Only" && !ex.output)
    ? "None"
    : v;
}
function exampleField(row: Change, edit: Edit) {
  if (!row.example) return null;
  const ex = { ...row.example, publication: row.value as Publication };
  const input = ex.publicInput ?? ex.input,
    output = ex.publicOutput ?? ex.output;
  return (
    <div key={ex.id} className="seed-section">
      <div className="seed-caption">
        {destination("flask", "Examples", ex.name)}
        <small>{labelText(exampleSource(ex))}</small>
      </div>
      <div className="seed-example">
        <span>{tr("Include in Swagger UI")}</span>
        <ExampleChoice
          example={ex}
          set={(e) => {
            edit([row], {
              selected: e.publication !== "None",
              value: e.publication,
            });
          }}
        />
      </div>
      {row.selected && (
        <div className="seed-values">
          {input && ex.publication !== "Response Only" && (
            <>
              <small>{tr("Request")}</small>
              <pre>{input.request.body || tr("Empty body")}</pre>
            </>
          )}
          {output && ex.publication !== "Request Only" && (
            <>
              <small>
                {tr("Response ·") + " "}
                {output.status}
              </small>
              <pre>
                {output.bytes !== undefined
                  ? quantity("bytes", output.bytes)
                  : output.body || tr("Empty body")}
              </pre>
            </>
          )}
        </div>
      )}
    </div>
  );
}
function fields(
  plan: Proposal,
  sections: Set<Area>,
  names: Names,
  rename: (t: Target, name: string) => void,
  edit: Edit,
) {
  const { unit } = plan;
  const rows = plan.changes.filter((x) => sections.has(x.area));
  const inc = rows.find((x) => x.area === "Include in Swagger UI"),
    path = rows.find((x) => x.area === "Public paths");
  const params = rows.filter((x) => x.parameter);
  return (
    <>
      <h3>
        <strong className={unit.request.method}>{unit.request.method}</strong>{" "}
        {unit.name} <Icon name="next" />
        <Icon name="swagger" />
        {" " + tr("Swagger UI")}
      </h3>
      {(inc || path) && (
        <div className="seed-section">
          {inc && (
            <div className="seed-prop">
              <label>
                {choice(inc, edit)}
                {destination("branch", "Operations", "Include")}
              </label>
              <small>
                {[...plan.parents.filter((u) => u.kind !== "workspace"), unit]
                  .map((u) => u.name)
                  .join(" / ")}
              </small>
            </div>
          )}
          {path && (
            <div className="seed-prop">
              <label>
                {choice(path, edit)}
                {destination("sliders", "General", "Public path")}
                {path.current && (
                  <small className="changed">
                    {tr("Current ·") + " "}
                    {path.current}
                  </small>
                )}
              </label>
              <label>
                {plan.prefix && <code>{plan.prefix}</code>}
                <input
                  aria-label={tr("Public path for") + " " + unit.name}
                  value={path.value}
                  placeholder="/products/{id}"
                  onChange={(e) => {
                    edit([path], { value: e.target.value, selected: true });
                  }}
                />
              </label>
            </div>
          )}
        </div>
      )}
      {!!params.length && (
        <div className="seed-section">
          <div className="seed-caption">
            {destination("sliders", "Parameters")}
            <small>
              {params.length}
              {" " + tr("suggested")}
            </small>
          </div>
          {params.map((x, i) => typeRow(x, edit, i))}
        </div>
      )}
      {Array.from(
        Map.groupBy(rows, (x) => x.target),
        ([target, fields], index) => {
          if (!target) return null;
          const { status, media, existing } = target,
            name = names.get(target) ?? target.name;
          const any = fields.some((x) => x.selected && x.value !== x.current);
          return (
            <div className="seed-section" key={index}>
              <div className="seed-caption">
                <div>
                  {destination("layers", "Schemas", "")}
                  {existing ? (
                    <code>{name}</code>
                  ) : (
                    <input
                      aria-label={
                        tr("Schema name for") +
                        " " +
                        (status
                          ? tr("response") + " " + status
                          : tr("request body")) +
                        " " +
                        media
                      }
                      value={name}
                      onChange={(e) => {
                        rename(target, e.target.value);
                      }}
                    />
                  )}
                </div>
                <small className={existing ? "update" : "create"}>
                  {any
                    ? existing
                      ? tr("Update schema")
                      : tr("Create schema")
                    : existing
                      ? tr("Keep schema")
                      : tr("Skipped")}
                </small>
              </div>
              {fields.map((x, i) => typeRow(x, edit, i))}
              <div className="seed-bind">
                {status
                  ? destination("import", "Responses", status, media, "Schema")
                  : destination("export", "Request body", media, "Schema")}
                <Icon name="next" />
                <code>{any || existing ? name : tr("None")}</code>
                <small>
                  {existing
                    ? tr("Existing reference")
                    : any
                      ? tr("New reference")
                      : tr("Skipped")}
                </small>
              </div>
            </div>
          );
        },
      )}
      {rows.map((row) => exampleField(row, edit))}
      {plan.kept
        .filter((x) => sections.has(x.area))
        .map((x, i) => (
          <p key={i}>
            <small>
              {labelText(x.area)} · {labelText(x.detail)}
              {" " + tr("· Kept")}
            </small>
          </p>
        ))}
    </>
  );
}

interface Data extends Snapshot {
  scopeItem: Unit;
  plans: Proposal[];
}
function Setup({
  c,
  mode,
  data,
  busy,
  setBusy,
}: {
  c: Client;
  mode: Mode;
  data: Data;
  busy: boolean;
  setBusy: (v: boolean) => void;
}) {
  const [step, move] = useState(0);
  const [plans, setPlans] = useState(data.plans);
  const [picked, choose] = useState(() => {
    const enabled = data.plans.filter(
      (p) => p.unit.settings.book?.publish?.included,
    );
    const focused = data.plans.find((p) => p.unit.id === mode.focus);
    return new Set(
      (focused ? [focused] : enabled.length ? enabled : data.plans).map(
        (p) => p.unit.id,
      ),
    );
  });
  const [sections, select] = useState<Set<Area>>(
    () => new Set(areas.filter((a) => a !== "Examples")),
  );
  const [names, label] = useState<Names>(new Map());
  const [current, show] = useState("");
  const selected = plans.filter((p) => picked.has(p.unit.id));
  const review = selected.filter(
    (p) =>
      p.changes.some((x) => sections.has(x.area)) ||
      p.kept.some((x) => sections.has(x.area)),
  );
  const active = review.find((p) => p.unit.id === current) ?? review[0];
  const count = selected.reduce(
    (n, p) => n + selectedChanges(p, sections).length,
    0,
  );
  const possible = selected.reduce(
    (n, p) => n + p.changes.filter((x) => sections.has(x.area)).length,
    0,
  );
  const samples = sections.has("Examples")
    ? selected.flatMap((p) => p.changes.filter((x) => x.example))
    : [];
  const issue =
    step === 2
      ? setupError(data.items, mode.root, selected, sections, names)
      : "";
  const summary =
    step === 0
      ? formatMessage("{count} of {total} selected", {
          count: picked.size,
          total: plans.length,
        })
      : step === 1
        ? quantity("suggestions", possible)
        : quantity("changes", count);
  function update(rows: Change[], patch: (x: Change) => Partial<Change>) {
    const affected = new Set(rows);
    setPlans((prev) =>
      prev.map((p) => {
        if (!p.changes.some((x) => affected.has(x))) return p;
        const next = {
          ...p,
          changes: p.changes.map((x) =>
            affected.has(x) ? { ...x, ...patch(x) } : x,
          ),
        };
        return p.changes.some(
          (x) => x.area === "Public paths" && affected.has(x),
        )
          ? syncPath(next, sections.has("Public paths"))
          : next;
      }),
    );
  }
  const edit: Edit = (rows, patch) => {
    update(rows, () => patch);
  };
  function next() {
    if (step < 2) {
      move(step + 1);
      return;
    }
    if (issue || busy || !count) return;
    setBusy(true);
    c.run(async () => {
      try {
        const changes = setupChanges(data.items, selected, sections, names);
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
        <b>{tr("Set up Swagger UI")}</b>
        <span>{data.scopeItem.name}</span>
        <div className="seed-steps">
          {steps.map((name, i) => (
            <span key={name} aria-current={i === step ? "step" : undefined}>
              <span>{i < step ? <Icon name="check" /> : i + 1}</span>
              {labelText(name)}
            </span>
          ))}
        </div>
      </header>
      <fieldset className="seed-body" disabled={busy}>
        {step === 0 &&
          (plans.length ? (
            <Requests
              items={data.items}
              scope={data.scopeItem}
              picked={picked}
              choose={choose}
            />
          ) : (
            <div className="seed-page">
              {tr("No requests in") + " "}
              {data.scopeItem.name}.
            </div>
          ))}
        {step === 1 && (
          <Suggestions
            plans={selected}
            sections={sections}
            choose={(next) => {
              if (sections.has("Public paths") !== next.has("Public paths"))
                setPlans((prev) =>
                  prev.map((p) => syncPath(p, next.has("Public paths"))),
                );
              select(next);
            }}
          />
        )}
        {step === 2 && active && (
          <div className="seed-review">
            <nav aria-label={tr("Review requests")}>
              <h3>{tr("Review requests")}</h3>
              {review.map((p) => {
                const rows = p.changes.filter((x) => sections.has(x.area));
                const fresh = rows.filter(
                  (x) => x.current === undefined && !x.example,
                );
                const n = selectedChanges(p, sections).length;
                return (
                  <div className="seed-request" key={p.unit.id}>
                    {!!fresh.length &&
                      multi(
                        "New fields for " + p.unit.name,
                        fresh.filter((x) => x.selected).length,
                        fresh.length,
                        (on) => {
                          edit(fresh, { selected: on });
                        },
                      )}
                    <button
                      aria-current={active === p ? "page" : undefined}
                      onClick={() => {
                        show(p.unit.id);
                      }}
                    >
                      {p.unit.name}
                      <span>
                        <strong className={p.unit.request.method}>
                          {p.unit.request.method}
                        </strong>
                        <small>
                          {rows.length
                            ? String(n) +
                              " / " +
                              String(rows.length) +
                              " " +
                              tr("selected")
                            : tr("Kept")}
                        </small>
                      </span>
                    </button>
                  </div>
                );
              })}
              {!!samples.length && (
                <div className="seed-bulk">
                  <b>{tr("All new examples")}</b>
                  <small>
                    {samples.some(
                      (x) =>
                        x.example &&
                        ((x.example.input && !x.example.publicInput) ||
                          (x.example.output && !x.example.publicOutput)),
                    )
                      ? tr("Includes original values")
                      : tr("Public copies")}
                  </small>
                  <PublicationChoice
                    label={tr("All new examples")}
                    choices={choices}
                    selected={
                      choices.find((v) =>
                        samples.every(
                          (x) =>
                            x.example && valueFor(x.example, v) === x.value,
                        ),
                      ) ?? ""
                    }
                    select={(v) => {
                      if (!v) return;
                      update(samples, (x) => {
                        const value = x.example
                          ? valueFor(x.example, v)
                          : "None";
                        return { selected: value !== "None", value };
                      });
                    }}
                  />
                </div>
              )}
            </nav>
            <div className="seed-fields" key={active.unit.id}>
              {fields(
                active,
                sections,
                names,
                (target, name) => {
                  label(new Map(names).set(target, name));
                },
                edit,
              )}
            </div>
          </div>
        )}
      </fieldset>
      {step === 2 &&
        !issue &&
        (() => {
          const changes = setupChanges(data.items, selected, sections, names);
          const items = data.items.map((u) => {
            const book = changes.get(u.id);
            return book ? { ...u, settings: { ...u.settings, book } } : u;
          });
          return (
            <Findings
              c={c}
              data={data}
              root={mode.root}
              findings={diagnose(items, mode.root)}
              canDismiss={false}
              resolve={() => null}
            />
          );
        })()}
      {issue && (
        <div className="seed-issue" role="alert">
          {labelText(issue)}
        </div>
      )}
      <footer>
        <span>{summary}</span>
        <button
          disabled={busy}
          onClick={() => {
            c.setupSwagger("");
          }}
        >
          {tr("Cancel")}
        </button>
        <button
          disabled={!step || busy}
          onClick={() => {
            move(step - 1);
          }}
        >
          {tr("Back")}
        </button>
        <button
          className="primary"
          disabled={
            busy ||
            !picked.size ||
            (step === 1 && !possible) ||
            (step === 2 && (!count || !!issue))
          }
          onClick={next}
        >
          {busy
            ? tr("Applying…")
            : step === 0
              ? tr("Next")
              : step === 1
                ? tr("Review changes")
                : tr("Apply to drafts")}
        </button>
      </footer>
    </>
  );
}
export function SetupWizard({ c, mode }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [data, load] = useState<Data>();
  const soap =
    c.library.entries.find((e) => e.id === mode.root)?.settings.protocol ===
    "SOAP";
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    dialog.current?.showModal();
    void c
      .call<Snapshot>("/exchange")
      .then((snapshot) => {
        if (!live) return;
        const drafts = publicationDrafts(c, mode.root);
        load(setupData(snapshot, drafts, mode.root, mode.scope));
      })
      .catch((e: unknown) => {
        if (!live) return;
        c.setupSwagger("");
        problem(
          e instanceof Error ? e.message : errorMessage(e),
          soap ? tr("Cannot set up WSDL Web") : tr("Cannot set up Swagger UI"),
        );
      });
    return () => {
      live = false;
    };
  }, [c, mode, soap]);
  return (
    <dialog
      aria-label={soap ? tr("Set up WSDL Web") : tr("Set up Swagger UI")}
      className="exchange setup-wizard"
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) c.setupSwagger("");
      }}
    >
      {data ? (
        data.scopeItem.settings.protocol === "SOAP" ? (
          <WsdlSetup
            c={c}
            mode={mode}
            data={data}
            busy={busy}
            setBusy={setBusy}
            requests={(picked, choose) => (
              <Requests
                items={data.items}
                scope={data.scopeItem}
                picked={picked}
                choose={choose}
              />
            )}
          />
        ) : (
          <Setup c={c} mode={mode} data={data} busy={busy} setBusy={setBusy} />
        )
      ) : (
        <header>
          <b>{tr("Loading requests…")}</b>
          <button
            onClick={() => {
              c.setupSwagger("");
            }}
          >
            {tr("Cancel")}
          </button>
        </header>
      )}
    </dialog>
  );
}
