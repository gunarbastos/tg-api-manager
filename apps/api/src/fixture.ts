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
      await save(db, w, user, request);
    }
  }
}
