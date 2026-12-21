import { useEffect, useRef, useState } from "react";
import type { Client } from "../client";
import { desktop } from "../platform";
import { methods, type Result } from "../../../../common/api/rest";
import type { Prepared } from "../../../../common/api/prepare";
import { obj, str } from "./data";

export function Preview({ c, data }: { c: Client; data: unknown }) {
  const [ready, rendered] = useState(false);
  const [imageLoaded, setImage] = useState(false);
  const [stage, setStage] = useState("loading");
  const frame = useRef<HTMLIFrameElement>(null);
  const [pending, ask] = useState<
    (Prepared & { key: string; binary?: string }) | null
  >(null);
  const [busy, run] = useState(false);
  useEffect(() => {
    const receive = (e: MessageEvent<unknown>) => {
      if (
        e.source !== frame.current?.contentWindow ||
        !e.source ||
        e.origin !== "null"
      )
        return;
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
  }, []);
  async function submit(yes: boolean) {
    if (!pending) return;
    const { key, ...request } = pending;
    const out = frame.current?.contentWindow;
    run(true);
    try {
      if (!yes) throw Error("Cancelled");
      const result = await c.call<Result>("/transfer", request);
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
      {pending && (
        <div className="x-row">
          <strong>
            {desktop ? "Desktop" : "Server"} · {pending.method}
          </strong>
          <code>{pending.address}</code>
          {pending.binary !== undefined && (
            <strong>
              {atob(pending.binary).length} B · selected in preview
            </strong>
          )}
          <button disabled={busy} onClick={() => void submit(false)}>
            Cancel
          </button>
          <button
            className="primary"
            disabled={busy}
            onClick={() => void submit(true)}
          >
            Send
          </button>
        </div>
      )}
      <iframe
        ref={frame}
        sandbox="allow-scripts"
        title="Swagger UI"
        src={
          (document.querySelector("base")?.getAttribute("href") ??
            import.meta.env.BASE_URL) + "swagger/preview.html"
        }
        onLoad={() => {
          setStage("loaded");
          frame.current?.contentWindow?.postMessage({ spec: data }, "*");
        }}
      />
    </section>
  );
}
