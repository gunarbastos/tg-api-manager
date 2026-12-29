import { desktop, local } from "../platform";
import { useEffect as useObserveFile } from "react";
function LocalFile({ c, id }: { c: Client; id: string }) {
  const [found, set] = useState(false);
  useObserveFile(() => {
    if (desktop)
      void local<boolean>("has-example", {}, c.workspace, id)
        .then(set)
        .catch(() => {
          set(false);
        });
  }, [id, c]);
  return found ? (
    <button
      onClick={() => {
        c.run(() => local("save-body", "response", c.workspace, id));
      }}
    >
      {tr("Save original response body")}
    </button>
  ) : (
    <small>{tr("Local attachment unavailable.")}</small>
  );
}
import { tr, labelText, quantity } from "../i18n";
import { useState } from "react";
import type { Example } from "../../../../common/api/interchange";
import type { Definition } from "../../../../common/api/rest";
import { type Client, type Tab, requestPane } from "../client";
import { Code } from "../edit/Code";
import { Markdown } from "../edit/Markdown";
import { Hex } from "../edit/Hex";
import { detect } from "../edit/language";
import { Body, RequestAddress, Rows } from "../fields";
import { Icon, PaneIcon } from "../icons";
import { useTreeActions } from "../TreeActions";
import { capture, exampleDraft, Paths, update } from "./book";
import { uid } from "./data";
import { ExampleChoice, exampleSource } from "./PublicationChoice";
import "./examples.less";

type Input = NonNullable<Example["input"]>;
type Output = NonNullable<Example["output"]>;
type Props = { c: Client; t: Tab };

export function Examples({ c, t }: Props) {
  const examples = t.item.settings.book?.examples ?? [];
  const id = t.example ?? t.selectedExample;
  const example =
    examples.find((x) => x.id === id) ?? (t.example ? undefined : examples[0]);
  const select = (selectedExample: string) => {
    c.patch(t, { selectedExample });
  };
  const save = (next: Example[]) => {
    update({ c, t }, { examples: next });
  };
  const add = () => {
    capture({ c, t });
  };
  return (
    <div className="example-layout">
      {!t.example && (
        <nav aria-label={tr("Request examples")}>
          {t.fromPublication && (
            <button
              className="mini"
              onClick={() => {
                c.patch(t, {
                  pane:
                    t.item.request.mode === "SOAP" ? "WSDL Web" : "Swagger UI",
                  fromPublication: false,
                  publicationSection: "Examples",
                });
              }}
            >
              <Icon name="back" />
              {t.item.request.mode === "SOAP" ? "WSDL Web" : tr("Swagger UI")}
            </button>
          )}
          <button className="mini" onClick={add}>
            <Icon name="add" />
            {tr("New example")}
          </button>
          {examples.map((x) => (
            <button
              key={x.id}
              aria-current={x === example ? "page" : undefined}
              onClick={() => {
                select(x.id);
              }}
              title={x.name}
            >
              <strong>{x.name || tr("Untitled")}</strong>
              <small>
                {x.input && (
                  <b className={x.input.request.method}>
                    {x.input.request.method}
                  </b>
                )}
                {x.output && <span>HTTP {x.output.status}</span>}
                {x.publication !== "None" && (
                  <span
                    title={
                      (t.item.request.mode === "SOAP"
                        ? "WSDL Web ·"
                        : tr("Swagger UI ·")) +
                      " " +
                      x.publication
                    }
                    aria-label={
                      (t.item.request.mode === "SOAP"
                        ? "WSDL Web ·"
                        : tr("Swagger UI ·")) +
                      " " +
                      x.publication
                    }
                  >
                    <Icon name="globe" />
                  </span>
                )}
              </small>
            </button>
          ))}
        </nav>
      )}
      {example ? (
        <ExampleEditor
          key={example.id}
          c={c}
          t={t}
          e={example}
          examples={examples}
          save={save}
          select={select}
        />
      ) : t.example ? (
        <p>{tr("Example removed. Reopen the request.")}</p>
      ) : (
        <div className="example-empty">
          <Icon name="bookmark" />
          <strong>{tr("No examples yet")}</strong>
          <button onClick={add}>{tr("Create from request")}</button>
        </div>
      )}
    </div>
  );
}
const requestTabs = ["Params", "Body", "Headers"];
function Tabs({
  items,
  current,
  select,
}: {
  items: string[];
  current: string;
  select: (name: string) => void;
}) {
  return (
    <div className="tabs">
      {items.map((k) => (
        <button
          key={k}
          aria-pressed={k === current}
          onClick={() => {
            select(k);
          }}
        >
          <PaneIcon label={k} />
          {labelText(k)}
        </button>
      ))}
    </div>
  );
}

function ExampleEditor({
  c,
  t,
  e,
  examples,
  save,
  select,
}: Props & {
  e: Example;
  examples: Example[];
  save: (next: Example[]) => void;
  select: (id: string) => void;
}) {
  const { trigger, popover } = useTreeActions(tr("Example actions"));
  const preferred =
    t.fromPublication &&
    e.output &&
    (e.publication === "Response Only" || (!e.publicInput && e.publicOutput))
      ? "Response"
      : e.input
        ? requestPane(e.input.request.method)
        : "Response";
  const [tab, show] = useState(
    requestTabs.includes(preferred) ? preferred : e.input ? "Body" : "Response",
  );
  const [audience, choose] = useState(
    t.fromPublication &&
      (preferred === "Response" ? e.publicOutput : e.publicInput)
      ? "Public copy"
      : "Original",
  );
  const shared = audience === "Public copy" && tab !== "Description";
  const input = shared ? e.publicInput : e.input;
  const output = shared ? e.publicOutput : e.output;
  const index = examples.indexOf(e);
  function set(next: Example) {
    save(examples.map((x) => (x === e ? next : x)));
  }
  function change(patch: Partial<Example>) {
    set({ ...e, ...patch });
  }
  function editInput(patch: Partial<Input>) {
    if (input)
      change({ [shared ? "publicInput" : "input"]: { ...input, ...patch } });
  }
  function editRequest(patch: Partial<Definition>) {
    if (input) editInput({ request: { ...input.request, ...patch } });
  }
  function remove(part: "input" | "output") {
    const next = { ...e };
    Reflect.deleteProperty(next, part);
    if (part === "input") delete next.publicInput;
    else delete next.publicOutput;
    set({ ...next, publication: "None" });
    choose("Original");
    show(part === "input" ? "Response" : "Body");
  }
  function move(delta: number) {
    const next = examples.filter((x) => x !== e);
    next.splice(index + delta, 0, e);
    save(next);
  }
  const id = e.id + "-" + audience;
  const tabs = [
    ...(e.input ? requestTabs : []),
    ...(e.output ? ["Response"] : []),
    "Description",
  ];
  const current = tabs.includes(tab) ? tab : (tabs[0] ?? "Description");
  const isRequest = requestTabs.includes(current);
  return (
    <section className="example-editor">
      <div className="example-heading">
        <input
          aria-label={tr("Example name")}
          value={e.name}
          placeholder={tr("Example name")}
          onChange={(ev) => {
            change({ name: ev.target.value });
          }}
        />
        {<ExampleChoice example={e} set={set} />}
        {(!t.example || (e.input && e.output)) && (
          <button className="icon dots" {...trigger}>
            ···
          </button>
        )}
        {popover(() => (
          <>
            {!t.example && (
              <>
                <button
                  disabled={!t.item.id || t.modified}
                  onClick={() => {
                    c.run(() => c.example(t.item.id, e.id));
                  }}
                >
                  {tr("Open saved")}
                </button>
                <button
                  onClick={() => {
                    const copy = {
                      ...e,
                      id: uid(),
                      name: e.name + " copy",
                      publication: "None" as const,
                    };
                    save([...examples, copy]);
                    select(copy.id);
                  }}
                >
                  {tr("Duplicate")}
                </button>
                <button
                  disabled={!index}
                  onClick={() => {
                    move(-1);
                  }}
                >
                  {tr("Move up")}
                </button>
                <button
                  disabled={index === examples.length - 1}
                  onClick={() => {
                    move(1);
                  }}
                >
                  {tr("Move down")}
                </button>
              </>
            )}
            {e.input && e.output && (
              <>
                <button
                  onClick={() => {
                    remove("input");
                  }}
                >
                  {tr("Remove request")}
                </button>
                <button
                  onClick={() => {
                    remove("output");
                  }}
                >
                  {tr("Remove response")}
                </button>
              </>
            )}
            {!t.example && (
              <button
                className="danger"
                onClick={() => {
                  const next = examples.filter((x) => x !== e);
                  save(next);
                  select((next[index] ?? next[index - 1])?.id ?? "");
                }}
              >
                {tr("Delete example")}
              </button>
            )}
          </>
        ))}
      </div>
      {e.input ? (
        <div className="command">
          {input ? (
            <RequestAddress d={input.request} example change={editRequest} />
          ) : (
            <small>{tr("Using original request")}</small>
          )}
          {!shared && (
            <button
              onClick={() => {
                exampleDraft(c, t.item.parent, e);
              }}
            >
              {tr("Open as draft")}
            </button>
          )}
        </div>
      ) : (
        <button
          className="mini"
          onClick={() => {
            change({
              input: {
                request: t.item.request,
                headers: t.item.settings.headers,
              },
            });
            choose("Original");
            show("Body");
          }}
        >
          <Icon name="add" />
          {tr("Add request")}
        </button>
      )}
      <div className="tabs example-tabs">
        {tabs.map((k) => (
          <button
            key={k}
            aria-pressed={k === current}
            onClick={() => {
              show(k);
            }}
          >
            <PaneIcon label={k} />
            {labelText(k)}
          </button>
        ))}
        {!e.output && (
          <button
            onClick={() => {
              change({
                output: { status: 200, reason: "OK", headers: [], body: "" },
              });
              choose("Original");
              show("Response");
            }}
          >
            <Icon name="add" />
            {tr("Add response")}
          </button>
        )}
        {e.publication !== "None" && (
          <small className="example-source">
            <Icon name={t.item.request.mode === "SOAP" ? "code" : "swagger"} />
            {labelText(exampleSource(e))}
          </small>
        )}
        {current !== "Description" && (
          <select
            aria-label={tr("Example version")}
            value={audience}
            onChange={(ev) => {
              choose(ev.target.value);
            }}
          >
            <option value="Original">{tr("Original")}</option>
            <option value="Public copy">{tr("Public copy")}</option>
          </select>
        )}
      </div>
      <div className="example-content" key={id + current}>
        {shared && (
          <button
            className="mini"
            onClick={() => {
              const next = { ...e };
              if (isRequest) {
                if (e.publicInput) delete next.publicInput;
                else next.publicInput = e.input;
              } else {
                if (e.publicOutput) delete next.publicOutput;
                else next.publicOutput = e.output;
              }
              set(next);
            }}
          >
            {(isRequest ? input : output)
              ? tr("Discard public override")
              : isRequest
                ? tr("Customize public request")
                : tr("Customize public response")}
          </button>
        )}
        {current === "Description" && (
          <Markdown
            id={e.id + "-description"}
            value={e.description}
            set={(description) => {
              change({ description });
            }}
          />
        )}
        {input && current === "Params" && (
          <>
            <Paths d={input.request} change={editRequest} />
            <h3>{tr("Query parameters")}</h3>
            <Rows
              rows={input.request.params}
              params
              change={(params) => {
                editRequest({ params });
              }}
            />
          </>
        )}
        {input && current === "Headers" && (
          <Rows
            rows={input.headers}
            change={(headers) => {
              editInput({ headers });
            }}
          />
        )}
        {input && current === "Body" && (
          <Body
            editorId={id + "-request"}
            d={input.request}
            change={editRequest}
          />
        )}
        {output?.bytes !== undefined &&
          !output.hex &&
          !shared &&
          current === "Response" && (
            <LocalFile key={e.id} c={c} id={"example-" + e.id} />
          )}
        {output && current === "Response" && (
          <ExampleResponse
            id={id}
            output={output}
            change={(patch) => {
              change({
                [shared ? "publicOutput" : "output"]: { ...output, ...patch },
              });
            }}
          />
        )}
      </div>
    </section>
  );
}

function ExampleResponse({
  output,
  id,
  change,
}: {
  output: Output;
  id: string;
  change: (patch: Partial<Output>) => void;
}) {
  const [part, select] = useState(output.bytes === undefined ? "Body" : "Hex");
  return (
    <>
      <div className="example-status">
        <label>
          HTTP{" "}
          <input
            type="number"
            aria-label={tr("Status")}
            value={output.status}
            onChange={(ev) => {
              change({ status: Number(ev.target.value) });
            }}
          />
        </label>
        <input
          aria-label={tr("Reason")}
          placeholder={tr("Reason")}
          value={output.reason}
          onChange={(ev) => {
            change({ reason: ev.target.value });
          }}
        />
        {output.bytes !== undefined && (
          <small>{quantity("bytes", output.bytes)}</small>
        )}
      </div>
      <Tabs
        items={
          output.bytes === undefined
            ? ["Body", "Headers"]
            : ["Body", "Headers", "Hex"]
        }
        current={part}
        select={select}
      />
      {part === "Headers" ? (
        <Rows
          rows={output.headers}
          change={(headers) => {
            change({ headers });
          }}
        />
      ) : part === "Hex" ? (
        <Hex
          id={id + "-hex"}
          value={output.hex ?? ""}
          set={(hex) => {
            change({ hex });
          }}
        />
      ) : (
        <Code
          label={tr("Example response")}
          id={id + "-response"}
          value={output.body}
          set={(body) => {
            change({ body });
          }}
          lang={detect(
            output.headers.find((x) => x.key.toLowerCase() === "content-type")
              ?.value ?? "",
            output.body,
          )}
        />
      )}
    </>
  );
}
