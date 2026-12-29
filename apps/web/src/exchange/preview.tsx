import { Findings } from "./Findings";
import { tr, locale } from "../i18n";
import { useEffect, useRef, useState } from "react";
import type { Client } from "../client";
import { desktop, localExecution } from "../platform";
import { methods, type Result } from "../../../../common/api/rest";
import type { Prepared } from "../../../../common/api/prepare";
import { obj, str } from "./data";

import { Modal } from "../controls";
import { Icon } from "../icons";
import { PublicationChoice } from "./PublicationChoice";
import { openPreview, type SwaggerPreview } from "./openPreview";
import { ImageReview } from "./export";
import { configure, exportZip, publicationDrafts } from "./publication";

interface Props {
  c: Client;
  info: SwaggerPreview;
}
export function PreviewImages({ c, info }: Props) {
  const [approved, review] = useState<string[]>([]);
  function close() {
    c.reviewPreview();
  }
  return (
    <Modal close={close}>
      <h2>{tr("Review Swagger UI images")}</h2>
      <div className="preview-images">
        <ImageReview
          assets={info.assets}
          embedded={info.embedded}
          approved={approved}
          review={review}
        />
      </div>
      <footer>
        <button onClick={close}>{tr("Cancel")}</button>
        <button
          className="primary"
          disabled={
            approved.length !==
            info.embedded.length + Object.keys(info.assets).length
          }
          onClick={() => {
            c.preview(info);
          }}
        >
          {tr("Open preview")}
        </button>
      </footer>
    </Modal>
  );
}
export function Preview({ c, info }: Props) {
  const { root, focus, data, operations } = info;
  const label = info.wsdl ? "WSDL Web" : tr("Swagger UI");
  const operation = operations.find((o) => o.id === focus);
  const [ready, rendered] = useState(false);
  const [imageLoaded, setImage] = useState(false);
  const [stage, setStage] = useState("loading");
  const frame = useRef<HTMLIFrameElement>(null);
  const [pending, ask] = useState<
    (Prepared & { key: string; binary?: string }) | null
  >(null);
  const [open, setOpen] = useState(false),
    [verify, setVerify] = useState(true),
    [timeout, setTimeoutSeconds] = useState(30),
    [follow, setFollow] = useState(false),
    [hops, setHops] = useState(5),
    [crossOrigin, setCrossOrigin] = useState(false);
  const [busy, run] = useState(false);
  useEffect(() => {
    const receive = (e: MessageEvent<unknown>) => {
      if (
        e.source !== frame.current?.contentWindow ||
        !e.source ||
        e.origin !== "null"
      )
        return;
      const edit = obj(obj(e.data).edit);
      const target = operations.find(
        (o) => o.method === edit.method && o.path === edit.path,
      );
      if (target) {
        c.run(() => configure(c, target.id));
        return;
      }
      if (obj(e.data).imageLoaded === true) {
        setImage(true);
        return;
      }
      if (obj(e.data).started === true) setStage("rendering");
      if (obj(e.data).ready === true) {
        rendered(true);
        return;
      }
      const v = obj(e.data),
        url = URL.parse(str(v.address));
      if (
        !url ||
        !/^https?:$/.test(url.protocol) ||
        !str(v.key) ||
        !methods.some((m) => m === v.method) ||
        !Array.isArray(v.headers) ||
        typeof v.body !== "string" ||
        (v.binary !== undefined &&
          (typeof v.binary !== "string" ||
            v.binary.length > 1398104 ||
            v.binary.length % 4 !== 0 ||
            !/^[a-z0-9+/]*={0,2}$/i.test(v.binary)))
      )
        return;
      ask(v as unknown as Prepared & { key: string; binary?: string });
    };
    window.addEventListener("message", receive);
    return () => {
      window.removeEventListener("message", receive);
    };
  }, [c, operations]);
  async function submit(yes: boolean) {
    if (!pending) return;
    const { key, ...request } = pending;
    const out = frame.current?.contentWindow;
    run(true);
    try {
      if (!yes) throw Error("Cancelled");
      const result = await c.call<Result>("/transfer", {
        ...request,
        verify,
        transport: { timeout, follow, hops, crossOrigin },
      });
      out?.postMessage({ key, result }, "*");
    } catch (e) {
      out?.postMessage(
        { key, error: e instanceof Error ? e.message : String(e) },
        "*",
      );
    } finally {
      run(false);
      ask(null);
    }
  }
  return (
    <section
      className="x-preview"
      data-image={imageLoaded}
      data-ready={ready}
      data-stage={stage}
    >
      <div className="preview-bar">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => {
            setOpen(!open);
          }}
        >
          {tr("Transport")}
        </button>
        {open && (
          <aside className="preview-options transport-settings">
            <label>
              <input
                type="checkbox"
                checked={verify}
                onChange={(e) => {
                  setVerify(e.target.checked);
                }}
              />
              {tr("Verify TLS")}
            </label>
            <label>
              {tr("Timeout (s)")}{" "}
              <input
                type="number"
                min={1}
                max={3600}
                value={timeout}
                onChange={(e) => {
                  setTimeoutSeconds(
                    Math.min(3600, Math.max(1, Math.floor(+e.target.value))),
                  );
                }}
              />
            </label>
            <label>
              <input
                type="checkbox"
                checked={follow}
                onChange={(e) => {
                  setFollow(e.target.checked);
                }}
              />
              {tr("Follow redirects")}
            </label>
            <label>
              {tr("Maximum redirects")}{" "}
              <input
                type="number"
                min={0}
                max={100}
                value={hops}
                onChange={(e) => {
                  setHops(
                    Math.max(0, Math.min(100, Math.floor(+e.target.value))),
                  );
                }}
              />
            </label>
            <label>
              <input
                type="checkbox"
                checked={crossOrigin}
                onChange={(e) => {
                  setCrossOrigin(e.target.checked);
                }}
              />
              {tr("Follow across origins")}
            </label>
          </aside>
        )}
        <strong>
          <Icon name={info.wsdl ? "code" : "swagger"} />
          {" " + label}
        </strong>
        <PublicationChoice
          label={tr("Preview version")}
          choices={["Draft", "Saved"] as const}
          selected={info.saved ? "Saved" : "Draft"}
          disabled={(v) => v === "Draft" && !publicationDrafts(c, root).length}
          select={(v) => {
            openPreview(c, root, focus, v === "Saved");
          }}
        />
        {focus && !operation && (
          <button
            className="mini"
            onClick={() => {
              c.run(() => configure(c, focus));
            }}
          >
            {tr("Request excluded · Edit")}
          </button>
        )}
        <Findings
          popover
          c={c}
          data={info.review}
          canDismiss={info.saved}
          root={root}
          findings={info.diagnostics}
          notes={info.issues}
        />
        <button
          className="mini configure"
          onClick={() => {
            c.run(() => configure(c, root));
          }}
        >
          <Icon name="sliders" />
          {" " + tr("Configure")}
        </button>
        <button
          className="mini"
          onClick={() => {
            exportZip(c, root);
          }}
        >
          <Icon name="export" />
          {" " + tr("Export ZIP")}
        </button>
      </div>
      {pending && (
        <Modal
          close={() => {
            if (!busy) void submit(false);
          }}
        >
          <h2>{tr("Send request?")}</h2>
          <strong>
            {desktop
              ? tr("Desktop")
              : localExecution()
                ? tr("Local Connector")
                : tr("Server")}{" "}
            · {pending.method}
          </strong>
          <code>{pending.address}</code>
          {pending.binary !== undefined && (
            <strong>
              {atob(pending.binary).length}
              {" " + tr("B · selected in preview")}
            </strong>
          )}
          <footer>
            <button disabled={busy} onClick={() => void submit(false)}>
              {tr("Cancel")}
            </button>
            <button
              className="primary"
              disabled={busy}
              onClick={() => void submit(true)}
            >
              {tr("Send")}
            </button>
          </footer>
        </Modal>
      )}
      <iframe
        ref={frame}
        sandbox="allow-scripts"
        title={label}
        src={
          (document.querySelector("base")?.getAttribute("href") ??
            import.meta.env.BASE_URL) +
          (info.wsdl ? "swagger/wsdl.html" : "swagger/preview.html")
        }
        onLoad={() => {
          setStage("loaded");
          frame.current?.contentWindow?.postMessage(
            {
              spec: data,
              language: locale(),
              focus: operation && {
                method: operation.method,
                path: operation.path,
              },
              dark:
                getComputedStyle(document.documentElement).colorScheme !==
                "light",
            },
            "*",
          );
        }}
      />
    </section>
  );
}
