import { connector, desktop, local, localExecution } from "./platform";
import type { catalogue } from "./wsdl.worker";
export type Catalogue = ReturnType<typeof catalogue>;
export function inspectWsdl(
  ...input: Parameters<typeof catalogue>
): Promise<Catalogue> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./wsdl.worker.ts", import.meta.url), {
      type: "module",
    });
    const timer = setTimeout(() => {
      finish("WSDL and schemas exceed the import limit.");
    }, 12000);
    function finish(error?: string, data?: Catalogue) {
      clearTimeout(timer);
      worker.terminate();
      if (data) resolve(data);
      else reject(Error(error ?? "Malformed XML."));
    }
    worker.onerror = () => {
      finish("Malformed XML.");
    };
    worker.onmessage = (
      event: MessageEvent<{ error?: string; data?: Catalogue }>,
    ) => {
      finish(event.data.error, event.data.data);
    };
    worker.postMessage(input);
  });
}
export async function retrieve(url: string, authorization: string) {
  const target = new URL(url);
  if (
    !["https:", "http:"].includes(target.protocol) ||
    target.username ||
    target.password ||
    /[\r\n]/.test(authorization)
  )
    throw Error("Expected an HTTP or HTTPS endpoint.");
  const value = { url: target.href, authorization };
  if (desktop) return local<string>("wsdl", value);
  if (localExecution()) return connector<string>("wsdl", { value });
  // Deliberately use fetch here. TGAM's API and execution client must never
  // receive an import URL, including on redirects or CORS failure.
  const res = await fetch(target, {
    credentials: "omit",
    redirect: "error",
    cache: "no-store",
    referrerPolicy: "no-referrer",
    headers: authorization ? { Authorization: authorization } : {},
    signal: AbortSignal.timeout(30000),
  }).catch(() => {
    throw Error(
      "Browser access failed. Use Desktop, Local Connector or files.",
    );
  });
  if (!res.ok || !res.body) throw Error("HTTP " + String(res.status));
  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0,
    text = "";
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > 2097152)
        throw Error("WSDL and schemas exceed the import limit.");
      text += decoder.decode(chunk.value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    await reader.cancel();
  }
}
