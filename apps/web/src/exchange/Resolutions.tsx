import { useState } from "react";
import type {
  Book,
  Snapshot,
  Unit,
  Publication,
} from "../../../../common/api/interchange";
import type { Diagnostic } from "../../../../common/api/swagger-check";
import { equal } from "../../../../common/api/interchange";
import { tr, labelText } from "../i18n";
import type { Client } from "../client";
import { configure } from "./publication";
import { Findings } from "./Findings";
import { parameter } from "./consistency";
import { decide } from "../feedback";

export interface Resolutions {
  books: Map<string, Book>;
  omitted: Set<string>;
}
export function emptyReview(): Resolutions {
  return { books: new Map(), omitted: new Set() };
}
export function resolved(data: Snapshot, plan: Resolutions) {
  return {
    ...data,
    items: data.items.map((u) => {
      const book = plan.books.get(u.id);
      return book ? { ...u, settings: { ...u.settings, book } } : u;
    }),
  };
}
type Props = {
  c: Client;
  data: Snapshot;
  root: string;
  findings: Diagnostic[];
  plan: Resolutions;
  committed: boolean;
  onDismissals: (keys: string[]) => void;
  done: () => void;
  change: (next: Resolutions, upgrade?: boolean) => void;
  task: (run: () => Promise<void>) => void;
};
const sections: Record<
  string,
  "body" | "responses" | "schemes" | "servers" | "security"
> = {
  "Request body": "body",
  Responses: "responses",
  "Security schemes": "schemes",
  Servers: "servers",
  Security: "security",
};
function EditField({
  unit,
  d,
  apply,
}: {
  unit: Unit;
  d: Diagnostic;
  apply: (book: Book) => void;
}) {
  const book = unit.settings.book ?? {},
    p = book.publish ?? {};
  const field = sections[d.section];
  const schema =
    d.section === "Schemas"
      ? book.schemas?.find(
          (m) => d.field === m.name || d.field.startsWith(m.name + "/"),
        )
      : undefined;
  const path =
    unit.kind === "request" &&
    ["invalid_path", "duplicate_operation", "path_mismatch"].includes(d.code);
  const initial = path
    ? p.path
    : (schema?.source ?? (field ? p[field] : undefined));
  const [value, edit] = useState(initial ?? "");
  if (!field && !schema && !path) return null;
  function submit() {
    if (schema)
      apply({
        ...book,
        schemas:
          book.schemas?.map((m) =>
            m === schema ? { ...m, source: value } : m,
          ) ?? [],
      });
    else if (path || field)
      apply({
        ...book,
        publish: { ...p, [path ? "path" : (field ?? "path")]: value },
      });
  }
  return (
    <details>
      <summary>{path ? tr("Public path") : labelText(d.section)}</summary>
      <label>
        {path ? tr("Public path") : labelText(d.section)}
        {path ? (
          <input
            value={value}
            onChange={(e) => {
              edit(e.target.value);
            }}
          />
        ) : (
          <textarea
            rows={5}
            value={value}
            onChange={(e) => {
              edit(e.target.value);
            }}
          />
        )}
      </label>
      <button
        className="mini"
        disabled={value === (initial ?? "")}
        onClick={submit}
      >
        {tr("Apply")}
      </button>
    </details>
  );
}
export function DocumentationReview({
  c,
  data,
  root,
  findings,
  plan,
  change,
  task,
  committed,
  onDismissals,
  done,
}: Props) {
  const next = resolved(data, plan);
  const changed = next.items.filter((u) => plan.books.has(u.id));
  const name = (id: string) => data.items.find((i) => i.id === id)?.name ?? id;

  function apply(u: Unit, book: Book) {
    const books = new Map(plan.books);
    if (equal(data.items.find((i) => i.id === u.id)?.settings.book, book))
      books.delete(u.id);
    else books.set(u.id, book);
    change({ ...plan, books });
  }
  function resolve(d: Diagnostic) {
    const ids = new Set([
      d.id,
      ...(d.code === "duplicate_operation" ||
      d.code === "excluded_ancestor" ||
      d.severity === "error"
        ? d.affected
        : []),
    ]);
    return (
      <>
        {d.code === "unsupported_method" && (
          <button
            onClick={() => {
              change(plan, true);
            }}
          >
            {tr("Use OpenAPI 3.2")}
          </button>
        )}
        {next.items
          .filter((u) => ids.has(u.id))
          .map((u) => {
            const book = u.settings.book ?? {},
              p = book.publish ?? {};
            const update = (patch: Partial<Publication>) => {
              apply(u, { ...book, publish: { ...p, ...patch } });
            };
            const entry = c.library.entries.find((e) => e.id === u.id);
            return (
              <div className="resolution" key={u.id}>
                {ids.size > 1 && <strong>{u.name}</strong>}
                {d.code !== "wsdl" &&
                (u.id === d.id || d.code === "duplicate_operation") ? (
                  <EditField
                    key={JSON.stringify([
                      d.key,
                      p.path,
                      book.publish?.responses,
                      book.publish?.schemes,
                    ])}
                    unit={u}
                    d={d}
                    apply={(b) => {
                      apply(u, b);
                    }}
                  />
                ) : null}
                {d.code === "missing_path_parameter" && (
                  <button
                    className="mini"
                    onClick={() => {
                      const k = d.field.slice(5);
                      update({
                        params: [
                          ...(p.params?.filter(
                            (f) => f.location !== "path" || f.key !== k,
                          ) ?? []),
                          parameter(k, "path"),
                        ],
                      });
                    }}
                  >
                    {tr("Generate parameter")}
                  </button>
                )}
                {d.code === "excluded_ancestor" && u.id === d.id && (
                  <button
                    className="mini"
                    onClick={() => {
                      update({ included: true });
                    }}
                  >
                    {tr("Include in Swagger UI")}
                  </button>
                )}
                <button
                  className="mini"
                  onClick={() => {
                    c.dismissExchange();
                    c.run(() => configure(c, u.id, d.section));
                  }}
                >
                  {tr("Edit documentation")}
                </button>
                {d.code === "invalid_example" &&
                  u.id === d.id &&
                  book.examples && (
                    <button
                      className="mini"
                      onClick={() => {
                        apply(u, {
                          ...book,
                          examples:
                            book.examples?.map((e) =>
                              e.id === d.field
                                ? { ...e, publication: "None" }
                                : e,
                            ) ?? [],
                        });
                      }}
                    >
                      {tr("Exclude example")}
                    </button>
                  )}
                {u.kind === "request" && d.severity !== "suggestion" && (
                  <>
                    <button
                      className="mini"
                      onClick={() => {
                        change({
                          ...plan,
                          omitted: new Set(plan.omitted).add(u.id),
                        });
                      }}
                    >
                      {tr("Omit from this export")}
                    </button>
                    <button
                      className="mini"
                      onClick={() => {
                        update({ included: false });
                      }}
                    >
                      {tr("Exclude from publication")}
                    </button>
                    {entry && d.severity === "error" && (
                      <button
                        className="mini"
                        onClick={() => {
                          c.dismissExchange();
                          c.askDelete(entry);
                        }}
                      >
                        {tr("Delete request")}
                      </button>
                    )}
                  </>
                )}
              </div>
            );
          })}
      </>
    );
  }
  async function persist(drafts: boolean) {
    if (!changed.length || committed) return;
    if (
      c.tabs.some(
        (t) =>
          !t.historical &&
          plan.books.has(t.item.id) &&
          (t.modified || t.conflict || t.saving || t.running),
      )
    )
      throw Error(tr("Review draft changes before saving."));
    if (drafts) await c.stagePublication(data.items, data.version, plan.books);
    else {
      if (
        !(await decide({
          title: tr("Save to documentation"),
          message: tr("Check the selected definition before applying changes."),
          groups: [
            {
              title: tr("Documentation changes"),
              items: changed.map((u) => u.name),
            },
          ],
          accept: tr("Save to documentation"),
        }))
      )
        return;
      await c.call("/exchange", {
        label: tr("Documentation changes"),
        version: data.version,
        changes: changed,
        remove: [],
        links: [],
      });
      await c.refresh();
    }
    done();
  }
  const modified = changed.length > 0 || plan.omitted.size > 0;
  return (
    <>
      {modified && (
        <div className="resolution-plan">
          <strong>
            {committed ? tr("Documentation changes") : tr("This export only")}
          </strong>
          {changed.map((u) => {
            const original = data.items.find((i) => i.id === u.id)?.settings
              .book;
            const current = u.settings.book;
            const fields = Object.entries(current?.publish ?? {}).filter(
              ([key, v]) =>
                !equal(v, original?.publish?.[key as keyof Publication]),
            );
            return (
              <details key={u.id}>
                <summary>
                  {u.name} ·{" "}
                  {fields
                    .map(([k]) => k)
                    .concat(
                      equal(original?.schemas, current?.schemas)
                        ? []
                        : ["schemas"],
                    )
                    .join(", ")}
                </summary>
                <pre>
                  {JSON.stringify(
                    {
                      ...Object.fromEntries(fields),
                      ...(!equal(original?.schemas, current?.schemas)
                        ? { schemas: current?.schemas }
                        : {}),
                    },
                    null,
                    2,
                  )}
                </pre>
              </details>
            );
          })}
          {!!plan.omitted.size && (
            <div>
              {tr("Omitted requests")} ·{" "}
              {[...plan.omitted].map(name).join(", ")}
            </div>
          )}
          {!committed && (
            <>
              {!!changed.length && (
                <>
                  <button
                    onClick={() => {
                      task(() => persist(true));
                    }}
                  >
                    {tr("Apply to drafts")}
                  </button>
                  <button
                    onClick={() => {
                      task(() => persist(false));
                    }}
                  >
                    {tr("Save to documentation")}
                  </button>
                </>
              )}
              <button
                onClick={() => {
                  change(emptyReview());
                }}
              >
                {tr("Undo changes")}
              </button>
            </>
          )}
        </div>
      )}
      <Findings
        expanded
        c={c}
        data={data}
        root={root}
        findings={findings}
        canDismiss={!modified}
        onDismissals={onDismissals}
        resolve={committed ? () => null : resolve}
      />
    </>
  );
}
