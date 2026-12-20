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
function render(
  spec: NonNullable<PreviewWindow["publication"]>,
  embedded: boolean,
) {
  if (embedded) parent.postMessage({ started: true }, "*");
  const routes = Object.entries(spec.paths).flatMap(([path, group]) =>
    Object.entries(group).map(([method, o]) => ({
      method,
      path,
      enabled: !!o["x-tgam-try-it"],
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
      if (embedded)
        req.userFetch = (address, options) =>
          new Promise((resolve, reject) => {
            const key = crypto.randomUUID();
            function receive(
              e: MessageEvent<{
                key: string;
                error?: string;
                result: {
                  body: string;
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
                headers: Object.entries(req.headers),
                body: typeof options.body === "string" ? options.body : "",
              },
              "*",
            );
          });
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
        spec?: NonNullable<PreviewWindow["publication"]>;
      } | null>,
    ) => {
      if (e.source === parent && e.data?.spec) render(e.data.spec, true);
    },
  );
