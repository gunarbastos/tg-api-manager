import { parse, Kind } from "graphql/language";
import { useState } from "react";
import { Code } from "./edit/Code";
import { tr } from "./i18n";

function unpack(text: string) {
  try {
    const parsed: unknown = JSON.parse(text || '{"query":""}');
    if (
      parsed &&
      typeof parsed === "object" &&
      "query" in parsed &&
      typeof parsed.query === "string"
    )
      return parsed as Record<string, unknown> & { query: string };
  } catch {
    /* Keep nonstandard wire bodies editable in raw mode. */
  }
  return null;
}
export function GraphqlBody({
  body,
  change,
  id,
}: {
  body: string;
  change: (body: string) => void;
  id: string;
}) {
  const data = unpack(body);
  const [raw, show] = useState(false);
  const [draft, edit] = useState<{ source: string; text: string } | null>(null);
  const variables =
    draft?.source === body
      ? draft.text
      : JSON.stringify(data?.variables ?? {}, null, 2);
  const operation =
    typeof data?.operationName === "string" ? data.operationName : "";
  const names: string[] = [];
  let problem = "";
  try {
    for (const definition of parse(data?.query ?? "").definitions)
      if (definition.kind === Kind.OPERATION_DEFINITION)
        names.push(definition.name?.value ?? "");
    if (
      !names.length ||
      (operation ? !names.includes(operation) : names.length !== 1) ||
      names.length !== new Set(names).size
    )
      problem = tr("Select an operation");
  } catch (e) {
    problem = e instanceof Error ? e.message : String(e);
  }
  const toggle = (
    <button
      aria-pressed={raw || !data}
      onClick={() => {
        show(!raw);
      }}
    >
      {tr("Raw")}
    </button>
  );
  if (raw || !data)
    return (
      <>
        {data && toggle}
        <Code
          lang="JSON"
          label={tr("Request body")}
          id={id}
          value={body}
          set={change}
          template
        />
      </>
    );
  function update(patch: Record<string, unknown>) {
    const next = JSON.stringify({ ...data, ...patch }, null, 2);
    edit({ source: next, text: variables });
    change(next);
  }
  let invalid = false;
  try {
    const obj: unknown = JSON.parse(variables);
    invalid = !obj || typeof obj !== "object" || Array.isArray(obj);
  } catch {
    invalid = true;
  }
  return (
    <>
      <div className="line">
        <label>
          {tr("GraphQL operation")}{" "}
          <select
            value={operation}
            onChange={(e) => {
              update({ operationName: e.target.value || undefined });
            }}
          >
            <option value="">—</option>
            {[...new Set([...names, operation])].filter(Boolean).map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
        {toggle}
      </div>
      <Code
        lang="GraphQL"
        label={tr("GraphQL query")}
        id={id + ":query"}
        value={data.query}
        set={(query) => {
          update({ query });
        }}
        template
      />
      {problem && <small className="bad">{problem}</small>}
      <Code
        lang="JSON"
        label={tr("GraphQL variables")}
        id={id + ":variables"}
        value={variables}
        set={(text) => {
          let value: unknown;
          try {
            value = JSON.parse(text);
          } catch {
            value = text;
          }
          const source = JSON.stringify({ ...data, variables: value }, null, 2);
          edit({ source, text });
          change(source);
        }}
        template
      />
      {invalid && (
        <small className="bad">{tr("Variables must be a JSON object.")}</small>
      )}
    </>
  );
}
