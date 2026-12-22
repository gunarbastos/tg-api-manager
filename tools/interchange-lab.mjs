import { mkdir, writeFile } from "node:fs/promises";
import { newItem, field } from "../dist/api/common/api/rest.js";
import { blankOAuth } from "../dist/api/common/api/oauth.js";
import { editUrl } from "../dist/api/common/api/prepare.js";
export function samples(port = "9081") {
  const host = "http://127.0.0.1:" + port;
  const pretty = (x) => JSON.stringify(x, null, 2) + "\n";
  const item = (kind, name, id, parent = null) => ({
    ...newItem(kind, parent, name),
    id,
    position: 0,
  });
  const c = item("collection", "Interchange Lab", "lab");
  c.settings.variables = [field("labUrl", host)];
  c.settings.book = {
    docs: "For developers only. **Never publish this note.**",
    publish: {
      included: true,
      title: "Local catalogue",
      version: "1.0",
      servers: pretty([{ url: host }]),
      description: "Read-only sample data.",
    },
    schemas: [
      {
        name: "Filter",
        id: "filter",
        source: pretty({
          type: "object",
          properties: { category: { type: "string" } },
        }),
      },
    ],
  };
  const folder = item("folder", "Search", "search", c.id);
  folder.settings.book = { publish: { included: true, tags: "Search" } };
  const r = item("request", "Find by category", "find", folder.id);
  r.request = {
    ...editUrl(
      r.request,
      "{{labUrl}}/products/{region}?tag=a&tag=b&flag&empty=",
    ),
    method: "QUERY",
    mode: "JSON",
    body: '{"category":"books"}',
    paths: [field("region", "a/b")],
  };
  r.request.params.push({ ...field("debug", "off"), enabled: false });
  r.settings.headers = [field("Content-Type", "application/json")];
  r.settings.scripts = {
    pre: {
      code: 'tgam.request.headers.set("X-Lab","active");',
      enabled: true,
      inheritance: {},
    },
    post: {
      code: 'tgam.test("QUERY reached echo",()=>tgam.expect(tgam.response.json().method).toBe("QUERY"));',
      enabled: true,
      inheritance: {},
    },
  };
  r.settings.book = {
    docs: "Internal search implementation",
    publish: {
      included: true,
      summary: "Search products",
      path: "/products/{region}",
      params: [
        {
          ...field("region", ""),
          required: true,
          location: "path",
          type: "string",
        },
      ],
      body: pretty({
        content: {
          "application/json": {
            schema: { $ref: "#/components/schemas/Filter" },
          },
        },
      }),
    },
    examples: [
      {
        id: "books",
        name: "Books",
        description: "Search fixture",
        publication: "Full",
        input: { request: r.request, headers: r.settings.headers },
        output: {
          status: 200,
          reason: "OK",
          headers: r.settings.headers,
          body: '{"found":1}',
        },
      },
      {
        id: "internal",
        name: "Private sample",
        description: "",
        publication: "None",
        output: {
          status: 422,
          reason: "Invalid",
          headers: [],
          body: "Private response",
        },
      },
    ],
  };
  const ping = item("request", "Try the echo", "ping", folder.id);
  ping.position = 1;
  ping.request.base = "{{labUrl}}/echo";
  ping.settings.book = {
    publish: {
      included: true,
      path: "/echo",
      tryIt: true,
      summary: "Test the connection",
    },
  };
  const config = item("oauth", "Lab OAuth", "oauth");
  config.oauth = {
    ...blankOAuth(),
    id: config.id,
    name: config.name,
    grant: "Client Credentials",
    token: host + "/token",
  };
  for (const reg of [config.oauth.web, config.oauth.desktop]) {
    reg.client =
      reg === config.oauth.web ? "service-server" : "service-desktop";
    reg.auth = "client_secret_basic";
  }
  config.oauth.scope = "products.read";
  const secure = item("request", "Requires private setup", "protected", c.id);
  secure.position = 1;
  secure.settings.auth = {
    mode: "OAuth 2.0",
    key: config.id,
    value: "",
    query: false,
  };
  secure.request.base = "{{labUrl}}/protected/products";
  const base = {
    format: "TGAM",
    version: "1.0",
    source: "interchange-lab",
    complete: true,
    items: [c, folder, r, ping, config, secure],
  };
  const changed = structuredClone(base);
  changed.items[2].name = "Find matching products";
  changed.items[2].request.body = '{"category":"tools"}';
  changed.items.splice(3, 1);
  const pm = {
    info: {
      name: "Vendor examples",
      _postman_id: "lab-pm",
      schema:
        "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
    },
    item: [
      {
        name: "Vendor QUERY",
        id: "v1",
        event: [
          {
            listen: "test",
            script: {
              exec: [
                "pm.sessionUnsupported();",
                "pm.environment.set('result', pm.response.code);",
              ],
            },
          },
        ],
        request: {
          method: "QUERY",
          header: [{ key: "Authorization", value: "Bearer DEMO-ONLY" }],
          url: {
            raw: host + "/echo?key=a",
            query: [{ key: "key", value: "b" }],
          },
          body: {
            mode: "raw",
            raw: "{}",
            options: { raw: { language: "json" } },
          },
        },
      },
      {
        name: "Preserved upload",
        id: "v2",
        request: {
          method: "POST",
          url: host + "/echo",
          body: {
            mode: "formdata",
            formdata: [{ type: "file", key: "file", src: "placeholder.txt" }],
          },
        },
      },
    ],
  };
  const rq = {
    schema_version: "1.0.0",
    records: [
      { id: "group", name: "Requestly lab", type: "collection", data: {} },
      {
        id: "example",
        collectionId: "group",
        name: "Echo POST",
        type: "api",
        data: {
          request: {
            method: "POST",
            url: host + "/echo",
            body: "hello",
            contentType: "text/plain",
          },
        },
      },
    ],
  };
  const yaml =
    'openapi: 3.2.0\ninfo: {title: Local search, version: "1"}\nservers: [{url: "' +
    host +
    '"}]\npaths:\n  /echo:\n    query:\n      operationId: search\n      requestBody:\n        content:\n          application/json:\n            schema: {$ref: "./model.yaml"}\n            example: {value: hello}\n      responses:\n        "200": {description: OK}\n';
  return {
    "01-lab.tgam.json": pretty(base),
    "02-changes.tgam.json": pretty(changed),
    "03-postman.json": pretty(pm),
    "04-requestly.json": pretty(rq),
    "05-api.yaml": yaml,
    "model.yaml": "type: object\nproperties:\n  value: {type: string}\n",
    "06-broken.yaml": "openapi: [oops\n",
    "07-env.json": pretty({
      name: "Vendor environment",
      id: "environment",
      values: [
        { key: "host", value: host, enabled: true },
        { type: "secret", key: "password", value: "EXCLUDE-ME" },
      ],
      _postman_variable_scope: "environment",
    }),
  };
}
if (import.meta.main) {
  const path = "dist/interchange-lab";
  await mkdir(path, { recursive: true });
  for (const [name, content] of Object.entries(
    samples(process.env.TGAM_ECHO_PORT),
  ))
    await writeFile(path + "/" + name, content);
}
