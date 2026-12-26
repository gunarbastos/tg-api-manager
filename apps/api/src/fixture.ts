import { envelope } from "../../../common/api/soap.js";
import { editingLab } from "./editing-lab.js";
import { emptyPayload, part } from "../../../common/api/payload.js";
import { samples } from "./payload-lab.js";
import type { PoolClient } from "pg";
import { field, newItem } from "../../../common/api/rest.js";
import { configure } from "./oauth-config.js";
import { blankOAuth, grants } from "../../../common/api/oauth.js";
import { save } from "./library.js";

export { echoService } from "./echo.js";

export async function examples(db: PoolClient, w: string, user: string) {
  const env = newItem("environment", null, "Development");
  env.settings.variables = [
    field(
      "baseUrl",
      "http://127.0.0.1:" + (process.env.TGAM_ECHO_PORT ?? "9081"),
    ),
    field("token", "example-token"),
  ];
  await save(db, w, user, env);
  const collection = newItem("collection", null, "Store API");
  collection.settings.headers = [
    field("X-Client", "tgam-web"),
    field("Accept", "application/json"),
  ];
  collection.settings.auth = {
    mode: "Bearer token",
    key: "",
    value: "{{token}}",
    query: false,
  };
  collection.settings.variables = [
    field(
      "baseUrl",
      "http://127.0.0.1:" + (process.env.TGAM_ECHO_PORT ?? "9081"),
    ),
    field("token", "demo-only"),
  ];
  const root = await save(db, w, user, collection);
  const folder = newItem("folder", root.id, "Products");
  folder.settings.headers = [field("X-Region", "south")];
  const products = await save(db, w, user, folder);
  const query = newItem("request", products.id, "Find products");
  query.settings.headers = [
    field("Content-Type", "application/json"),
    { ...field("X-Debug", "true"), enabled: false },
  ];
  query.request = {
    ...query.request,
    method: "QUERY",
    base: "{{baseUrl}}/products",
    mode: "JSON",
    body: JSON.stringify(
      {
        filters: { category: "books", inStock: true },
        sort: ["name"],
        limit: 20,
      },
      null,
      2,
    ),
  };
  await save(db, w, user, query);
  const list = newItem("request", products.id, "List products");
  list.request.base = "{{baseUrl}}/products";
  list.request.params = [
    field("category", "books"),
    field("category", "tools"),
    { ...field("limit", "20"), enabled: false },
  ];
  await save(db, w, user, list);
  const login = newItem("request", root.id, "Login");
  login.settings.auth.mode = "No Auth";
  login.request = {
    ...login.request,
    method: "POST",
    base: "{{baseUrl}}/login",
    mode: "Form",
    form: [field("username", "alice")],
  };
  await save(db, w, user, login);
  const checks = await save(
    db,
    w,
    user,
    newItem("folder", root.id, "Execution checks"),
  );
  for (const name of ["Echo", "Redirect", "Blocked", "Slow", "Error"]) {
    const test = newItem("request", checks.id, name);
    test.request.base = "{{baseUrl}}/" + name.toLowerCase();
    await save(db, w, user, test);
  }
  const base = "http://127.0.0.1:" + (process.env.TGAM_ECHO_PORT ?? "9081");
  const soap = newItem("collection", null, "SOAP Lab");
  soap.settings.protocol = "SOAP";
  soap.settings.variables = [
    field("soapUrl", base + "/soap"),
    field("operation", "Lookup"),
    field("product", "42"),
  ];
  const service = await save(db, w, user, soap);
  for (const [name, version, product] of [
    ["SOAP lookup", "1.2", "{{product}}"],
    ["SOAP Basic", "1.1", "42"],
    ["SOAP client fault", "1.1", "missing"],
    ["SOAP fault on 200", "1.2", "missing"],
    ["SOAP malformed", "1.2", ""],
  ] as const) {
    const item = newItem("request", service.id, name);
    const auth = name === "SOAP Basic";
    if (auth)
      item.settings.auth = {
        mode: "Basic",
        key: "demo",
        value: "lab",
        query: false,
      };
    item.request = {
      ...item.request,
      method: "POST",
      mode: "SOAP",
      soap: { version, action: "urn:{{operation}}" },
      base: "{{soapUrl}}" + (auth ? "/auth" : ""),
      body: product
        ? envelope(
            version,
            `    <Lookup xmlns="urn:tgam:lab"><id>${product}</id></Lookup>`,
          )
        : "<broken>",
    };
    if (product)
      item.settings.scripts = {
        pre: exampleScript(
          'tgam.request.headers.set("X-Lab", tgam.execution.location);',
        ),
        post: exampleScript(`tgam.test("SOAP result", () => {
  tgam.assert(!tgam.error, "Transport failed");
  const { fault } = tgam.xml.soap(tgam.response.body);
  ${product === "missing" ? 'tgam.expect(fault?.reason).toBe("Unknown product");' : "tgam.expect(fault).toBe(null);"}
});`),
      };
    await save(db, w, user, item);
  }
  const inventoryLab = newItem("collection", null, "MCP Lab");
  inventoryLab.settings.variables = [field("inventory", base + "/inventory")];
  inventoryLab.settings.headers = [field("Content-Type", "application/json")];
  const inventory = await save(db, w, user, inventoryLab);
  for (const [method, path, name, body] of [
    ["GET", "products", "Browse inventory", ""],
    ["QUERY", "products", "Search inventory", '{"available":true}'],
    ["POST", "products", "Create inventory product", '{"name":"Paper"}'],
    ["GET", "untrusted", "Untrusted note", ""],
  ] as const) {
    const item = newItem("request", inventory.id, name);
    Object.assign(item.request, {
      method,
      base: "{{inventory}}/" + path,
      mode: body ? "JSON" : "None",
      body,
    });
    if (method === "QUERY") {
      item.settings.book = {
        docs: "## Search inventory\n\nSend an `available` boolean to filter stock.",
      };
      item.settings.scripts = {
        post: exampleScript(
          'tgam.test("Matches current API", () => tgam.expect(tgam.response.json().results).toBeDefined());',
        ),
      };
    }
    await save(db, w, user, item);
  }
  await editingLab(db, w, user, base);
  const playground = newItem("collection", null, "OAuth Playground");
  playground.settings.variables = [field("provider", base)];
  playground.settings.headers = [
    field("X-Region", "south"),
    field("Content-Type", "application/json"),
  ];
  const parent = await save(db, w, user, playground);
  for (const [name, grant, scope] of [
    ["User consent", grants[0], "products.read"],
    ["Inventory service", grants[1], "products.read"],
    ["Device code", grants[2], "products.read"],
    ["Short lifetime", grants[0], "products.read short"],
    ["Insufficient scope", grants[0], "profile"],
    ["Invalid scope", grants[2], "invalid"],
  ] as const) {
    const c = blankOAuth();
    c.name = name;
    c.grant = grant;
    c.scope = scope;
    c.authorization =
      "http://localhost:" +
      (process.env.TGAM_CONSENT_PORT ?? "9082") +
      "/authorize";
    c.desktopAuthorization =
      "http://localhost:" +
      (process.env.TGAM_ECHO_PORT ?? "9081") +
      "/authorize";
    c.token = "{{provider}}/token";
    c.device = "{{provider}}/device";
    c.revoke = "{{provider}}/revoke";
    const service = grant === grants[1];
    for (const location of ["web", "desktop"] as const)
      c[location] = {
        client:
          (service ? "service-" : "store-") +
          (location === "web" ? "server" : "desktop"),
        auth: service ? "client_secret_basic" : "none",
      };
    const config = await configure(db, w, c);
    if (!config) throw new Error("Missing OAuth fixture");
    const folder = newItem("folder", parent.id, name);
    folder.settings.auth = {
      mode: "OAuth 2.0",
      key: config.id,
      value: "",
      query: false,
    };
    const saved = await save(db, w, user, folder);
    for (const suffix of name === "User consent"
      ? ["products", "401"]
      : ["products"]) {
      const request = newItem(
        "request",
        saved.id,
        suffix === "401" ? "Reject once (401)" : "QUERY · " + name,
      );
      request.request = {
        ...query.request,
        base: "{{provider}}/protected/" + suffix,
        method: suffix === "401" ? "POST" : "QUERY",
      };
      if (suffix === "products")
        request.settings.scripts = {
          pre: exampleScript(
            'tgam.run.sent = Date.now();\ntgam.request.headers.set("X-Script-Host", tgam.execution.location);',
          ),
          post: exampleScript(
            'tgam.test("One OAuth QUERY", () => {\n  tgam.expect(tgam.response.json().method).toBe("QUERY");\n  tgam.expect(tgam.run.sent).toBeDefined();\n});',
          ),
        };
      await save(db, w, user, request);
    }
  }

  function exampleScript(code: string) {
    return { code, enabled: true, inheritance: {} };
  }
  const scripts = newItem("collection", null, "Scripting Lab");
  scripts.settings.variables = [field("lab", base)];
  scripts.settings.headers = [field("Content-Type", "application/json")];
  scripts.settings.scripts = {
    pre: exampleScript(`tgam.run.trace = "lab-" + Date.now();
tgam.request.headers.set("X-Trace", tgam.run.trace);
console.log("Running on", tgam.execution.location);`),
  };
  const lab = await save(db, w, user, scripts);
  for (const [name, path, method, pre, post] of [
    [
      "1 · Create a product",
      "products",
      "POST",
      'tgam.request.body.setJson({ name: "Book", trace: tgam.run.trace });',
      `const data = tgam.response.json();
tgam.test("Generated request value", () => {
  tgam.expect(JSON.parse(data.body).trace).toBe(tgam.run.trace);
});
tgam.session.set("productId", data.id);
console.log("Saved product", data.id);`,
    ],
    [
      "2 · Find that product",
      "products/{{productId}}",
      "QUERY",
      'tgam.request.body.setJson({ id: tgam.session.get("productId") });',
      `const data = tgam.response.json();
tgam.test("Reused product ID", () => {
  tgam.expect(data.url).toBe("/products/" + tgam.session.get("productId"));
  tgam.expect(data.method).toBe("QUERY");
});`,
    ],
    [
      "3 · Expected rejection",
      "error",
      "POST",
      `tgam.request.body.setRaw('{"unfinished":');`,
      `tgam.test("Expected validation failure", () => tgam.expect(tgam.response.status).toBe(422));
tgam.test("Deliberate failure", () => tgam.expect(tgam.response.ok).toBe(true));`,
    ],
    [
      "4 · Timeout",
      "slow",
      "GET",
      "tgam.request.timeout = 1;",
      'tgam.test("Deadline", () => tgam.expect(tgam.error.type).toBe("timeout"));',
    ],
    [
      "5 · Shared variable",
      "echo",
      "GET",
      'if (!tgam.environment) throw new Error("Select Development first");',
      'tgam.environment.set("lastTrace", tgam.run.trace);',
    ],
    ["6 · Cancel a loop", "echo", "GET", "while (true) {}", ""],
  ] as const) {
    const req = newItem("request", lab.id, name);
    req.request.method = method;
    req.request.base = "{{lab}}/" + path;
    req.settings.scripts = {
      pre: exampleScript(pre),
      post: exampleScript(post),
    };
    await save(db, w, user, req);
  }

  const payloads = await save(
    db,
    w,
    user,
    newItem("collection", null, "Payload Lab"),
  );
  const create = (name: string, path: string) => {
    const x = newItem("request", payloads.id, name);
    x.request.base = base + "/payload/" + path;
    return x;
  };
  for (const file of [...samples.keys(), "large", "slow"])
    await save(db, w, user, create("Download " + file, file));
  for (const [title, path] of [
    ["Mixed parts", "inspect"],
    ["Binary file", "inspect"],
    ["Throttled upload", "throttle"],
    ["Binary bytes", "inspect"],
    ["Keep QUERY", "307"],
    ["Stop at 303", "303"],
    ["Retry bytes", "inspect"],
  ] as const) {
    const x = create(title, path);
    x.request.method = "QUERY";
    const p = emptyPayload();
    x.request.payload = p;
    if (title === "Mixed parts") {
      x.request.mode = "Multipart";
      p.parts = [
        { ...part("Text", "tag"), value: "invoice" },
        {
          ...part("File", "document"),
          media: "Explicit",
          mime: "application/pdf",
          filename: "Custom",
          name: "invoice.pdf",
        },
        { ...part("Text", "tag"), value: "urgent" },
        {
          ...part("File", "attachment"),
          filename: "Custom",
          name: "empty.bin",
        },
        { ...part("File", "disabled"), enabled: false },
      ];
    } else {
      x.request.mode = "Binary";
      if (!["Binary file", "Throttled upload"].includes(title)) {
        p.source = "Hex";
        p.hex = "00 FF 41 00 80 FE 0D 0A";
        if (title !== "Stop at 303")
          x.settings.scripts = {
            post: exampleScript(
              'const r=tgam.response.json();tgam.test("Exact QUERY bytes",()=>tgam.assert(r.method==="QUERY"&&r.hex==="00ff410080fe0d0a"));' +
                (title === "Retry bytes"
                  ? 'if(tgam.execution.attempt===1)tgam.request.retry("Replay fixture");'
                  : ""),
            ),
          };
      }
    }
    await save(db, w, user, x);
  }
}
