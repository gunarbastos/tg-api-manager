import { createServer } from "node:http";
import type { PoolClient } from "pg";
import { field, newItem } from "../../../common/api/rest.js";
import { save } from "./library.js";

export function echoService() {
  return createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on("data", (b: Buffer) => {
      parts.push(b);
    });
    req.on("end", () => {
      const path = req.url?.split("?")[0];
      if (path === "/redirect" || path === "/blocked") {
        res.writeHead(307, {
          Location: path === "/redirect" ? "/echo" : "http://169.254.169.254/",
        });
        res.end();
        return;
      }
      const respond = () => {
        res.writeHead(path === "/error" ? 422 : 200, {
          "Content-Type": "application/json",
          "X-TGAM-Test": "echo",
        });
        res.end(
          JSON.stringify({
            method: req.method,
            url: req.url,
            headers: req.headers,
            rawHeaders: req.rawHeaders,
            body: Buffer.concat(parts).toString("utf8"),
          }),
        );
      };
      if (path === "/slow") {
        const timer = setTimeout(respond, 5000);
        res.on("close", () => {
          clearTimeout(timer);
        });
      } else respond();
    });
  });
}
export async function examples(db: PoolClient, w: string, user: string) {
  const env = newItem("environment", null, "Development");
  env.settings.variables = [
    field("baseUrl", "http://127.0.0.1:9081"),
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
    field("baseUrl", "http://127.0.0.1:9081"),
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
}
