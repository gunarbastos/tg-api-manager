import { applyLanguages, tr } from "../i18n";
import type { Language } from "../../../../common/api/languages";
import { createRoot } from "react-dom/client";
import { store, OperationDetail, type Operation } from "tgam:wsdl-web";
import type { WsdlPublication } from "../../../../common/api/interchange";
import { readWsdl } from "../../../../common/api/wsdl";
import { useEffect, useState } from "react";

type Frame = Window & {
  wsdlDocument?: string;
  wsdlSend?: typeof send;
  wsdlHeaders?: typeof parseHeaders;
};
const frame: Frame = window;
const embedded = frame.wsdlDocument === undefined;
const mount = document.getElementById("api") ?? document.body;
const wsdl = "http://schemas.xmlsoap.org/wsdl/";
const extension = "urn:tgam:wsdl-web";
const elements = (node: Document | Element, ns: string, name: string) =>
  Array.from(node.getElementsByTagNameNS(ns, name));
const keyOf = (o: Operation) =>
  [o.serviceName, o.endpointName, o.operationName].join("/");
function parseHeaders(extra: string) {
  const headers = new Headers();
  for (const line of extra.split(/\r?\n/).filter((s) => s.trim())) {
    const colon = line.indexOf(":");
    if (colon < 1) throw Error("Expected Header: value");
    headers.set(line.slice(0, colon).trim(), line.slice(colon + 1).trim());
  }
  return Object.fromEntries(headers);
}
frame.wsdlHeaders = parseHeaders;
async function send(
  url: string,
  options: {
    extra: string;
    method: string;
    body: string;
    headers: Record<string, string>;
  },
) {
  const headers = new Headers(options.headers);
  for (const [name, value] of Object.entries(parseHeaders(options.extra)))
    headers.set(name, value);
  const address = new URL(url);
  if (!/^https?:$/.test(address.protocol))
    throw Error("Expected an HTTP or HTTPS endpoint.");
  if (!embedded) return fetch(address, { ...options, headers });
  return new Promise<Response>((resolve, reject) => {
    const key = crypto.randomUUID();
    function receive(
      e: MessageEvent<{
        key: string;
        error?: string;
        result: { status: number; headers: [string, string][]; body: string };
      }>,
    ) {
      if (e.source !== parent || Object.is(e.data, null) || e.data.key !== key)
        return;
      window.removeEventListener("message", receive);
      if (e.data.error) {
        reject(Error(e.data.error));
        return;
      }
      const result = e.data.result;
      try {
        resolve(
          new Response(
            [204, 205, 304].includes(result.status) ? null : result.body,
            { status: result.status, headers: result.headers },
          ),
        );
      } catch (error) {
        reject(error instanceof Error ? error : Error(String(error)));
      }
    }
    window.addEventListener("message", receive);
    parent.postMessage(
      {
        key,
        method: "POST",
        address: address.href,
        headers: Array.from(headers.entries()),
        body: options.body,
      },
      "*",
    );
  });
}
frame.wsdlSend = send;
function Card({
  op,
  meta,
  publication,
  focused,
}: {
  op: Operation;
  meta: Element | undefined;
  publication: WsdlPublication | undefined;
  focused: boolean;
}) {
  const key = keyOf(op);
  const [open, toggle] = useState(focused);
  const [endpoint, setEndpoint] = useState(op.endpointAddress);
  const [headers, setHeaders] = useState("");
  const enabled = meta?.getAttribute("tryIt") === "true";
  const examples = meta ? elements(meta, extension, "example") : [];
  const [active, setActive] = useState(0);
  const example = examples[active];
  const input = example && elements(example, extension, "request")[0];
  const output = example && elements(example, extension, "response")[0];
  const resolved = {
    ...op,
    endpointAddress: endpoint,
    headerText: headers,
    enabled,
  };
  return (
    <article data-focus={focused}>
      <button
        className="op"
        aria-expanded={open}
        onClick={() => {
          toggle(!open);
        }}
      >
        <b>{`SOAP ${op.soapVersion}`}</b>
        <strong>{op.operationName}</strong>
        <span>{op.endpointName}</span>
        <i>{open ? "−" : "+"}</i>
      </button>
      {open && (
        <section>
          {embedded && (
            <button
              className="edit"
              onClick={() => {
                parent.postMessage(
                  { edit: { method: "POST", path: key } },
                  "*",
                );
              }}
            >
              {tr("Edit documentation")}
            </button>
          )}
          {publication?.authentication && (
            <p>
              <b>{tr("Authentication")}</b> · {publication.authentication}
            </p>
          )}
          {publication && (
            <details>
              <summary>{tr("Messages")}</summary>
              <p>
                <b>{tr("Input")}</b> · {publication.input}
              </p>
              {publication.output && (
                <p>
                  <b>{tr("Output")}</b> · {publication.output}
                </p>
              )}
              {publication.faults && (
                <p>
                  <b>{tr("Faults")}</b>
                  {"\n"}
                  {publication.faults}
                </p>
              )}
              {publication.schemas && <pre>{publication.schemas}</pre>}
            </details>
          )}
          {example && (
            <details className="examples">
              <summary>
                {tr("Examples")} · {examples.length}
              </summary>
              <select
                aria-label={tr("Examples")}
                value={active}
                onChange={(e) => {
                  setActive(Number(e.target.value));
                }}
              >
                {examples.map((el, i) => (
                  <option key={i} value={i}>
                    {el.getAttribute("name")}
                  </option>
                ))}
              </select>
              <p>
                {elements(example, extension, "description")[0]?.textContent}
              </p>
              {input && (
                <>
                  <pre>{input.textContent}</pre>
                  {enabled && (
                    <button
                      onClick={() => {
                        store.getState().setRequestXml(key, input.textContent);
                        store.getState().setTryItOut(key, true);
                      }}
                    >
                      {tr("Use request")}
                    </button>
                  )}
                </>
              )}
              {output && (
                <>
                  <h4>HTTP {output.getAttribute("status")}</h4>
                  <pre>{output.textContent}</pre>
                </>
              )}
            </details>
          )}
          {enabled && (
            <details>
              <summary>{tr("Endpoint and headers")}</summary>
              <input
                aria-label={tr("Endpoint")}
                value={endpoint}
                onChange={(e) => {
                  setEndpoint(e.target.value);
                }}
              />
              <textarea
                aria-label={tr("HTTP headers")}
                placeholder={"Authorization: Bearer …"}
                value={headers}
                onChange={(e) => {
                  setHeaders(e.target.value);
                }}
              />
            </details>
          )}
          <OperationDetail opKey={key} operation={resolved} />
        </section>
      )}
    </article>
  );
}
function render(source: string, focus = "", dark = false) {
  if (dark) document.documentElement.className = "dark";
  try {
    store.getState().loadWsdlFromText(source, "service.wsdl");
    const { operations, error } = store.getState();
    if (error || !operations.length) throw Error(error ?? "No operations");
    const documentXml = new DOMParser().parseFromString(
      source,
      "application/xml",
    );
    const templates = new Map<string, string>();
    const publications = new Map<string, WsdlPublication>();
    const metadata = new Map<string, Element>();
    const states: ReturnType<typeof store.getState>["requestStates"] = {};
    // The viewer can display larger documents than the template generator accepts.
    let services: ReturnType<typeof readWsdl>["services"] = [];
    try {
      services = readWsdl([source]).services;
    } catch {
      /* Keep manual XML and explicit examples available. */
    }
    for (const service of services)
      for (const port of service.ports)
        for (const operation of port.operations) {
          const key = [
            service.name.split(" · ")[0],
            port.name,
            operation.name,
          ].join("/");
          try {
            const draft = operation.generate({
              mode: "Examples",
              defaults: true,
            });
            templates.set(key, draft.body);
            publications.set(key, draft.wsdl);
          } catch {
            /* Type may be outside TGAM's template subset. */
          }
        }
    for (const b of elements(documentXml, wsdl, "binding"))
      for (const operation of elements(b, wsdl, "operation")) {
        const meta = elements(operation, extension, "publication")[0];
        if (meta)
          metadata.set(
            String(b.getAttribute("name")) +
              "/" +
              String(operation.getAttribute("name")),
            meta,
          );
      }
    for (const op of operations) {
      const key = keyOf(op),
        meta = metadata.get(op.bindingName + "/" + op.operationName);
      states[key] = {
        requestXml:
          (meta && elements(meta, extension, "request")[0]?.textContent) ??
          templates.get(key) ??
          "",
        tryItOut: false,
        response: null,
        error: null,
        isExecuting: false,
      };
    }
    store.setState({ requestStates: states });
    function Explorer() {
      useEffect(() => {
        if (embedded) {
          document.querySelector('[data-focus="true"]')?.scrollIntoView();
          parent.postMessage({ ready: true }, "*");
        }
      }, []);
      return (
        <main>
          <header>
            <strong>{"WSDL Web"}</strong>
            <small>{"WSDL 1.1"}</small>
          </header>
          {Array.from(
            Map.groupBy(operations, (o) => o.serviceName),
            ([service, group]) => {
              const node = elements(documentXml, wsdl, "service").find(
                (e) => e.getAttribute("name") === service,
              );
              return (
                <div key={service}>
                  <h1>{service}</h1>
                  <p>
                    {node &&
                      Array.from(node.children).find(
                        (child) =>
                          child.namespaceURI === wsdl &&
                          child.localName === "documentation",
                      )?.textContent}
                  </p>
                  {group.map((op) => (
                    <Card
                      key={keyOf(op)}
                      op={op}
                      publication={publications.get(keyOf(op))}
                      meta={metadata.get(
                        op.bindingName + "/" + op.operationName,
                      )}
                      focused={focus === keyOf(op)}
                    />
                  ))}
                </div>
              );
            },
          )}
          <details className="contract">
            <summary>{tr("Schemas and WSDL")}</summary>
            <pre>{source}</pre>
          </details>
        </main>
      );
    }
    createRoot(mount).render(<Explorer />);
  } catch (e) {
    mount.textContent = e instanceof Error ? e.message : String(e);
    if (embedded) parent.postMessage({ ready: true }, "*");
  }
}
if (embedded)
  window.addEventListener(
    "message",
    function load(
      e: MessageEvent<{
        spec: string;
        focus?: { path: string };
        dark: boolean;
        language: Language;
      }>,
    ) {
      if (
        e.source !== parent ||
        Object.is(e.data, null) ||
        typeof e.data.spec !== "string"
      )
        return;
      window.removeEventListener("message", load);
      applyLanguages({
        applicationLanguage: e.data.language,
        scriptingLanguage: "application",
      });
      render(e.data.spec, e.data.focus?.path, e.data.dark);
    },
  );
else render(frame.wsdlDocument ?? "");
