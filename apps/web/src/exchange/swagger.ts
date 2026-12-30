// Compiled as an isolated classic script for both the sandbox and the offline ZIP.
interface SwaggerRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
  userFetch?: (url: string, options: RequestInit) => Promise<Response>;
}
interface PreviewWindow extends Window {
  SwaggerUIBundle: (opts: object) => unknown;
  publication?: {
    paths: Record<string, Record<string, Record<string, unknown>>>;
  };
}
const page = window as unknown as PreviewWindow;
interface FocusOperation {
  method: string;
  path: string;
}
function linkOperations(focus?: FocusOperation) {
  const update = () => {
    for (const block of document.querySelectorAll(".opblock")) {
      const path = block
        .querySelector(".opblock-summary-path")
        ?.getAttribute("data-path");
      const method = block
        .querySelector(".opblock-summary-method")
        ?.textContent.trim()
        .toLowerCase();
      if (!method || !path) continue;
      if (focus?.method === method && focus.path === path) {
        focus = undefined;
        if (!block.classList.contains("is-open"))
          block.querySelector<HTMLElement>(".opblock-summary-control")?.click();
        requestAnimationFrame(() => {
          block.scrollIntoView({ block: "start" });
        });
      }
      const body = block.querySelector(".opblock-body");
      if (!body || body.querySelector(".tgam-edit")) continue;
      const edit = document.createElement("button");
      edit.className = "btn tgam-edit";
      edit.textContent = "Edit request";
      edit.onclick = () => {
        parent.postMessage({ edit: { path, method } }, "*");
      };
      body.prepend(edit);
    }
  };
  new MutationObserver(update).observe(document.body, {
    subtree: true,
    childList: true,
  });
  update();
}
function render(
  spec: NonNullable<PreviewWindow["publication"]>,
  embedded: boolean,
  focus?: FocusOperation,
) {
  if (embedded) parent.postMessage({ started: true }, "*");
  if (embedded) linkOperations(focus);
  const assets = (spec as Record<string, unknown>)["x-tgam-managed-images"];
  Reflect.deleteProperty(spec, "x-tgam-managed-images");
  if (assets && typeof assets === "object") {
    const hydrate = () => {
      for (const img of document.querySelectorAll<HTMLImageElement>(
        "#api img",
      )) {
        const path = img.getAttribute("src") ?? "";
        if (!/^assets\/[a-f0-9-]{36}\.(png|jpg|webp|gif)$/.test(path)) continue;
        const data = (assets as Record<string, unknown>)[path];
        if (
          typeof data === "string" &&
          /^data:image\/(png|jpeg|gif|webp);base64,/.test(data)
        ) {
          if (embedded)
            img.addEventListener(
              "load",
              () => {
                parent.postMessage({ imageLoaded: true }, "*");
              },
              { once: true },
            );
          img.src = data;
        }
      }
    };
    new MutationObserver(hydrate).observe(document.body, {
      childList: true,
      subtree: true,
    });
  }
  const routes = Object.entries(spec.paths).flatMap(([path, group]) =>
    Object.entries(group).map(([method, o]) => ({
      method,
      path,
      enabled: !!o["x-tgam-try-it"],
      mode: o["x-tgam-payload"],
      files: Array.isArray(o["x-tgam-files"])
        ? (o["x-tgam-files"] as string[])
        : [],
    })),
  );
  const enabled = routes.filter((x) => x.enabled);
  page.SwaggerUIBundle({
    spec,
    dom_id: "#api",
    validatorUrl: null,
    onComplete: () => {
      if (embedded) parent.postMessage({ ready: true }, "*");
    },
    queryConfigEnabled: false,
    persistAuthorization: false,
    supportedSubmitMethods: [...new Set(enabled.map((x) => x.method))],
    requestInterceptor: (req: SwaggerRequest) => {
      const url = new URL(req.url);
      const route = routes
        .filter(
          (x) =>
            (x.method === req.method.toLowerCase() &&
              url.pathname.endsWith(x.path)) ||
            (x.method === req.method.toLowerCase() &&
              x.path.includes("{") &&
              new RegExp(
                x.path
                  .split(/\{[^{}]+\}/)
                  .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
                  .join("[^/]+") + "$",
              ).test(url.pathname)),
        )
        .sort(
          (a, b) =>
            Number(a.path.includes("{")) - Number(b.path.includes("{")) ||
            b.path.length - a.path.length,
        )[0];
      if (
        !route?.enabled ||
        !["http:", "https:"].includes(url.protocol) ||
        url.username ||
        url.password
      )
        throw Error("Try it out disabled for this operation.");
      req.userFetch = async (address, options) => {
        const body = options.body,
          headers = new Headers(options.headers ?? req.headers);
        if (
          options.method &&
          options.method.toUpperCase() !== req.method.toUpperCase()
        )
          throw Error("Method mismatch.");
        if (
          (route.mode === "Binary" && !(body instanceof Blob)) ||
          (route.mode === "Multipart" &&
            (!(body instanceof FormData) ||
              route.files.some((key) => !(body.get(key) instanceof Blob))))
        )
          throw Error("Select the required files or use the TGAM editor.");
        if (body instanceof FormData) headers.delete("Content-Type");
        if (!embedded)
          return fetch(address, { ...options, headers, redirect: "manual" });
        let binary: string | undefined;
        if (body != null && typeof body !== "string") {
          if (!(body instanceof Blob || body instanceof FormData))
            throw Error("Unsupported body. Use the TGAM editor.");
          let size = 0;
          if (body instanceof Blob) size = body.size;
          else
            body.forEach((v) => {
              size += typeof v === "string" ? v.length : v.size;
            });
          if (size > 1048576)
            throw Error("Use the request editor for payloads over 1 MiB.");
          const packed = new Response(body);
          if (body instanceof FormData)
            headers.set(
              "Content-Type",
              packed.headers.get("Content-Type") ?? "",
            );
          const bytes = new Uint8Array(await packed.arrayBuffer());
          if (bytes.length > 1048576)
            throw Error("Use the request editor for payloads over 1 MiB.");
          let data = "";
          for (let i = 0; i < bytes.length; i += 8192)
            data += String.fromCharCode(...bytes.subarray(i, i + 8192));
          binary = btoa(data);
        }
        return new Promise<Response>((resolve, reject) => {
          const key = crypto.randomUUID();
          function receive(
            e: MessageEvent<{
              key: string;
              error?: string;
              result: {
                body: string;
                raw?: string;
                status: number;
                headers: [string, string][];
              };
            }>,
          ) {
            if (
              e.source !== parent ||
              Object.is(e.data, null) ||
              e.data.key !== key
            )
              return;
            window.removeEventListener("message", receive);
            if (e.data.error) {
              reject(Error(e.data.error));
              return;
            }
            const r = e.data.result;
            resolve(
              new Response(
                [204, 205, 304].includes(r.status) || req.method === "HEAD"
                  ? null
                  : r.raw !== undefined
                    ? Uint8Array.from(atob(r.raw), (c) => c.charCodeAt(0))
                    : r.body,
                { headers: r.headers, status: r.status },
              ),
            );
          }
          window.addEventListener("message", receive);
          parent.postMessage(
            {
              key,
              address,
              method: req.method.toUpperCase(),
              headers: Array.from(headers.entries()),
              binary,
              body: typeof body === "string" ? body : "",
            },
            "*",
          );
        });
      };
      return req;
    },
  });
}
if (page.publication) render(page.publication, false);
else
  window.addEventListener(
    "message",
    (
      e: MessageEvent<{
        focus?: FocusOperation;
        dark?: boolean;
        spec?: NonNullable<PreviewWindow["publication"]>;
      } | null>,
    ) => {
      if (e.source === parent && e.data?.spec) {
        document.documentElement.classList.toggle("dark", !!e.data.dark);
        render(e.data.spec, true, e.data.focus);
      }
    },
  );
