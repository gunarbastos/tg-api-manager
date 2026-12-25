import { labelText, tr, quantity } from "../i18n";
import {
  decision,
  type Finding,
  type Action,
  type Decisions as ValueChoices,
} from "./review";

export function select(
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
        <option key={x} value={x}>
          {labelText(x)}
        </option>
      ))}
    </select>
  );
}
export function check(
  label: string,
  on: boolean,
  change: (on: boolean) => void,
) {
  return (
    <label className="pick">
      <input
        type="checkbox"
        checked={on}
        onChange={(e) => {
          change(e.target.checked);
        }}
      />
      {labelText(label)}
    </label>
  );
}
export function Sensitive({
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
            hidden={!list.some((f) => eligible(f, action))}
            title={
              String(list.filter((f) => eligible(f, action)).length) +
              " " +
              tr("eligible")
            }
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
              ? tr("Extract all to shared variables")
              : action === "Extract to variable"
                ? tr("Extract to shared variable")
                : bulk
                  ? tr(action === "Keep" ? "Keep all" : "Clear all")
                  : tr(action)}
          </button>
        ))}
      </div>
    );
  }
  return (
    <section className="sensitive">
      <h3>
        {quantity("credentials", groups.size)}
        {findings.length > groups.size &&
          " · " + quantity("occurrences", findings.length)}
      </h3>

      {actions(findings, true)}
      {[...groups.values()].map((list) => {
        const first = list[0];
        if (!first) return null;
        const occurrence = (f: Finding) => (
          <div key={f.id}>
            {f.label}
            {f.manual ? <p>{tr("Manual")}</p> : <>{actions([f])}</>}
          </div>
        );
        return (
          <article key={first.id}>
            {list.length === 1 ? (
              occurrence(first)
            ) : (
              <>
                <strong>
                  {first.key} · {quantity("occurrences", list.length)}
                </strong>
                {actions(list)}
                <details>
                  <summary>{tr("Review occurrences")}</summary>
                  {list.map(occurrence)}
                </details>
              </>
            )}
            <details>
              <summary>{tr("Reveal original value")}</summary>
              <pre>{first.value}</pre>
            </details>
          </article>
        );
      })}
    </section>
  );
}
