import { useState } from "react";
import type { Client } from "../client";
import type { Item } from "../../../../common/api/rest";
import { tr } from "../i18n";
import { problem } from "../feedback";
import { errorMessage } from "../platform";
import { check, select } from "./options";
import {
  type Edits,
  type Edit,
  type variableReview,
  type importPlan,
} from "./variableReview";
function Value({
  value,
  set,
  load,
}: {
  value: string;
  set?: (v: string) => void;
  load?: () => Promise<string>;
}) {
  const [revealed, show] = useState<string>();
  return (
    <span className="import-value">
      <input
        aria-label={tr("Value")}
        type={revealed === undefined ? "password" : "text"}
        value={load ? (revealed ?? "••••••••") : value}
        readOnly={!set}
        autoComplete="off"
        onChange={(e) => set?.(e.target.value)}
      />
      <button
        type="button"
        onClick={() => {
          if (revealed !== undefined) show(undefined);
          else if (load)
            void load()
              .then(show)
              .catch((e: unknown) => {
                problem(errorMessage(e));
              });
          else show(value);
        }}
      >
        {tr(revealed === undefined ? "Reveal" : "Hide")}
      </button>
    </span>
  );
}
export function Variables({
  c,
  review,
  overrides,
  edits,
  update,
}: {
  c: Client;
  review: ReturnType<typeof variableReview>;
  overrides: ReturnType<typeof importPlan>["overrides"];
  edits: Edits;
  update: (v: Edits) => void;
}) {
  function set(id: string, edit: Edit) {
    update(new Map(edits).set(id, { ...edits.get(id), ...edit }));
  }
  const source = (
    id: string,
    selected: NonNullable<Edit["source"]>,
    exists: boolean,
  ) => {
    const options = ["Keep existing", "Use imported value", "Clear"];
    const values = ["existing", "incoming", "clear"] as const;
    return select(
      options[values.indexOf(selected)] ?? "",
      exists ? options : options.slice(1),
      (v) => {
        const choice = values[options.indexOf(v)];
        if (choice) set(id, { source: choice });
      },
    );
  };
  return (
    <section className="import-variables">
      {review.groups.map(
        ({
          root,
          rows,
          modelId,
          create,
          scopes,
          envs,
          imported,
          localModels,
          localEnvs,
        }) => (
          <fieldset key={root.id}>
            <legend>{root.name}</legend>
            {!imported &&
              check("Create or update Model", create, (enabled) => {
                set(modelId, { enabled });
              })}
            {rows.map(({ id, n, target, secure }) => (
              <div key={id} className="import-variable">
                <div>
                  <code>{n.key}</code>
                  {n.explicit && (
                    <small>
                      {" "}
                      · {tr("Vault")}
                      {n.ordinary ? " + {{" + n.key + "}}" : ""}
                    </small>
                  )}
                  <small>{[...n.environments].join(", ")}</small>
                  {!!n.writers.size && (
                    <small>
                      {tr("Written by script")} · {[...n.writers].join(", ")}
                    </small>
                  )}
                  {!!n.uses.size && (
                    <details>
                      <summary>
                        {tr("Used by")} ({n.uses.size})
                      </summary>
                      {[...n.uses].join(", ")}
                    </details>
                  )}
                </div>
                <select
                  aria-label={tr("Destination") + " " + n.key}
                  value={target}
                  onChange={(e) => {
                    set(id, { target: e.target.value });
                  }}
                >
                  <option value="model">
                    {create ? "Model" : tr("Environment")}
                  </option>
                  <option value="unresolved">{tr("Leave unresolved")}</option>
                  {[
                    ...scopes.filter(
                      (s) => s.kind !== "request" || n.scopes.has(s.id),
                    ),
                    ...envs,
                  ].map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                  {localEnvs.map((e) => (
                    <option value={"existing:" + e.id} key={e.id}>
                      {e.name} · {tr("Existing")}
                    </option>
                  ))}
                  {n.explicit &&
                    localModels.flatMap((e) =>
                      e.settings.variables
                        .filter((v) => v.secureId && v.secure && v.enabled)
                        .map((v) => (
                          <option
                            key={v.secureId}
                            value={"pin:" + (v.secureId ?? "")}
                          >
                            {e.name} · {v.key}
                          </option>
                        )),
                    )}
                </select>
                <input
                  aria-label={tr("Variable name")}
                  placeholder={n.key}
                  value={edits.get(id)?.name ?? ""}
                  onChange={(e) => {
                    set(id, { name: e.target.value });
                  }}
                />
                {n.explicit ? (
                  <span>{tr("Secure")}</span>
                ) : (
                  check("Secure", secure, (v) => {
                    set(id, { secure: v });
                  })
                )}
              </div>
            ))}
          </fieldset>
        ),
      )}
      {[...Map.groupBy(review.definitions, (d) => d.unit)].map(
        ([unit, items]) => (
          <fieldset key={unit.id}>
            <legend>
              {unit.name}
              {unit.personal ? " · " + tr("Private") : ""}
            </legend>
            {items.map((d) => (
              <div className="import-variable" key={d.id}>
                <code>
                  {d.row.key}
                  {d.different ? " · " + tr("Different storage") : ""}
                </code>
                {d.createdBy ? (
                  <span>{d.secure && tr("Secure")}</span>
                ) : (
                  check("Secure", d.secure, (secure) => {
                    set(d.id, { secure });
                  })
                )}
                {d.conflict && source(d.id, d.source, true)}
                <div>
                  {d.conflict && d.prior && (
                    <div>
                      {tr("Existing")}{" "}
                      <Value
                        value={d.old?.value ?? ""}
                        {...(d.old?.secure
                          ? {
                              load: async () => {
                                const item = await c.call<Item>(
                                  "/items/" + (d.prior?.id ?? ""),
                                );
                                return (
                                  item.settings.variables.find(
                                    (v) => v.key === d.row.key,
                                  )?.value ?? ""
                                );
                              },
                            }
                          : {})}
                      />
                    </div>
                  )}
                  {d.conflict && tr("Incoming")}
                  {d.secure || d.row.secure ? (
                    <Value
                      value={d.incoming}
                      set={(value) => {
                        set(d.id, { value, source: "incoming" });
                      }}
                    />
                  ) : (
                    <input
                      aria-label={tr("Value")}
                      value={d.incoming}
                      onChange={(e) => {
                        set(d.id, {
                          value: e.target.value,
                          source: "incoming",
                        });
                      }}
                    />
                  )}
                </div>
              </div>
            ))}
          </fieldset>
        ),
      )}
      {!!overrides.length && (
        <fieldset>
          {check(
            "Import personal overrides",
            edits.get("overrides")?.enabled !== false,
            (enabled) => {
              set("overrides", { enabled });
            },
          )}
          {overrides.map(({ id, v, source: choice, old }) => (
            <div className="import-variable" key={id}>
              <code>
                {v.key} ·{" "}
                {review.units.find((u) => u.id === v.environment)?.name ??
                  tr("All environments")}
              </code>
              <Value value={v.value} />
              {source(id, choice, !!old)}
            </div>
          ))}
        </fieldset>
      )}
      {!review.definitions.length &&
        !review.groups.length &&
        !overrides.length && <p>{tr("No variables")}</p>}
    </section>
  );
}
