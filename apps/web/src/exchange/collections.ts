import { promote } from "./payload";
import { editUrl, urlText } from "../../../../common/api/prepare";
import { methods, field, type Settings } from "../../../../common/api/rest";
import { blankOAuth } from "../../../../common/api/oauth";
import type { Unit, Example } from "../../../../common/api/interchange";
import {
  append,
  unit,
  uid,
  str,
  text,
  val,
  rows,
  list,
  obj,
  json,
  reserved,
  type Obj,
  type Batch,
  type Options,
} from "./data";
import { addScript } from "./convert";

function variables(v: unknown, b: Batch) {
  const fields = Array.isArray(v)
    ? rows(v)
    : Object.entries(obj(v)).map(([key, entry]) => {
        const e = obj(entry);
        return {
          ...field(
            key,
            val(
              e.syncValue ??
                e.initialValue ??
                (typeof entry === "object" ? "" : entry),
            ),
          ),
          valueType: str(e.type, "string"),
          description: text(e.description),
        };
      });
  return fields.map((f) => {
    if (f.valueType === "secret") {
      b.issues.push(
        f.key + " · secret excluded. Configure a personal override.",
      );
      return { ...f, value: "", enabled: false };
    }
    return f;
  });
}
function auth(u: Unit, input: unknown, b: Batch, opts: Options) {
  const raw = obj(input);
  const mode = str(raw.type, str(raw.currentAuthType))
    .toLowerCase()
    .replaceAll(/[_ -]/g, "");
  if (!mode || mode === "inherit") return;
  const a = u.settings.auth;
  const v = raw[mode] ?? obj(raw.authConfigStore)[str(raw.currentAuthType)];
  const r: Obj = Array.isArray(v)
    ? Object.fromEntries(rows(v).map((f) => [f.key, f.value]))
    : obj(v);
  if (mode === "noauth" || mode === "none") a.mode = "No Auth";
  else if (mode === "basic" || mode === "basicauth") {
    a.mode = "Basic";
    a.key = str(r.username);
    a.value = str(r.password);
  } else if (mode === "bearer" || mode === "bearertoken") {
    a.mode = "Bearer token";
    a.value = str(r.token);
  } else if (mode === "apikey") {
    a.mode = "API key";
    a.key = str(r.key);
    a.value = str(r.value);
    a.query = str(r.in ?? r.addTo).toLowerCase() === "query";
  } else {
    if (mode.includes("oauth2")) {
      const g = str(r.grant_type ?? r.grantType).toLowerCase();
      const grant =
        g.includes("pkce") &&
        str(r.challengeAlgorithm).toLowerCase() !== "plain"
          ? "Authorization Code (PKCE)"
          : g.includes("client_credentials")
            ? "Client Credentials"
            : g.includes("device")
              ? "Device Authorization"
              : null;
      if (grant) {
        const name = str(r.tokenName, u.name + " OAuth");
        const c: ReturnType<typeof blankOAuth> = {
          ...blankOAuth(),
          id: uid(),
          name,
          grant,
          authorization: str(r.authUrl ?? r.authorizationUrl),
          token: str(r.accessTokenUrl ?? r.tokenUrl),
          device: str(r.deviceAuthorizationUrl),
          scope: str(r.scope),
        };
        for (const k of ["web", "desktop"] as const) {
          if (
            ["Both", k === "web" ? "Web" : "Desktop"].includes(
              opts.registration,
            )
          )
            c[k].client = str(r.clientId);
          if (
            grant === "Client Credentials" ||
            r.client_authentication === "header"
          )
            c[k].auth =
              r.client_authentication === "body"
                ? "client_secret_post"
                : "client_secret_basic";
        }
        const cfg = append(b, unit("oauth", name, null, c.id));
        cfg.oauth = c;
        a.mode = "OAuth 2.0";
        a.key = c.id;
        b.issues.push(
          name +
            " · check registrations and provider settings. Grant and secret excluded.",
        );
        return;
      }
    }
    a.mode = "No Auth";
    (u.settings.book ??= {}).unsupportedAuth = json({
      type: mode,
      options: Object.fromEntries(
        Object.entries(r).filter(
          ([k]) =>
            !/(secret|token$|password|credential|private|verifier)/i.test(k),
        ),
      ),
    });
    b.issues.push(
      u.name +
        " · unsupported authorization " +
        mode +
        ". Choose before sending.",
    );
  }
}
function body(u: Unit, r: Obj, rq: boolean, o: Options, b: Batch) {
  const s = u.settings,
    d = u.request,
    data = obj(r.body);
  const media = str(r.contentType),
    mode = rq
      ? r.body == null
        ? ""
        : media === "application/x-www-form-urlencoded" && Array.isArray(r.body)
          ? "urlencoded"
          : typeof r.body === "string"
            ? "raw"
            : "unsupported"
      : str(data.mode);
  const language = str(obj(obj(data.options).raw).language);
  const type =
    media ||
    str(
      (
        {
          json: "application/json",
          xml: "application/xml",
          html: "text/html",
          javascript: "application/javascript",
        } as Obj
      )[language],
      mode === "urlencoded" ? "application/x-www-form-urlencoded" : "",
    );
  if (type) (s.book ??= {}).media = type;
  if (mode === "raw") {
    d.mode = type.includes("json")
      ? "JSON"
      : type.includes("xml")
        ? "XML"
        : "Text";
    d.body = str(rq ? r.body : data.raw);
  } else if (mode === "urlencoded") {
    d.mode = "Form";
    d.form = rows(rq ? r.body : data.urlencoded);
  } else if (mode) {
    const clean = JSON.stringify(
      r.body,
      function (this: unknown, k, v: unknown) {
        if (k === "value" && str(obj(this).type).toLowerCase() === "file")
          return null;
        return k === "src" || k === "path" || k === "filePath"
          ? Array.isArray(v)
            ? v.map((s: unknown) => str(s).split(/[\\/]/).pop())
            : str(v).split(/[\\/]/).pop()
          : v;
      },
      2,
    );
    const promoted =
      (!rq || media.toLowerCase().startsWith("multipart/form-data")) &&
      promote(clean, d);
    if (promoted) {
      (s.book ??= {}).originalBody = clean;
      Object.assign(d, promoted);
      b.issues.push(
        u.name +
          " · " +
          promoted.mode +
          " definition converted. Review fields and reselect local files.",
      );
    } else {
      (s.book ??= {}).unsupportedBody = clean;
      d.mode = "Text";
      d.body = clean;
      b.issues.push(
        u.name +
          " · unsupported " +
          mode +
          " preserved. Defaults to raw text. File references are inert.",
      );
    }
  }
  if (
    mode &&
    type &&
    o.implicit &&
    d.mode !== "Multipart" &&
    !s.headers.some((h) => h.key.toLowerCase() === "content-type") &&
    !data.disabled
  ) {
    s.headers.push(field("Content-Type", type));
    b.issues.push(u.name + " · inferred Content-Type " + type);
  }
  if (data.disabled) {
    d.mode = "None";
    b.issues.push(u.name + " · disabled body retained.");
  }
}
function request(u: Unit, input: unknown, rq: boolean, o: Options, b: Batch) {
  const r = obj(input),
    url = obj(r.url),
    raw = str(input) || str(r.url) || str(url.raw);
  const array = (s: unknown, join: string) =>
    str(
      s,
      list(s)
        .map((x) => str(x, str(obj(x).value)))
        .join(join),
    );
  const address =
    raw ||
    (url.host
      ? (str(url.protocol) ? str(url.protocol) + "://" : "") +
        array(url.host, ".") +
        (url.port ? ":" + str(url.port) : "") +
        "/" +
        array(url.path, "/") +
        (url.hash ? "#" + str(url.hash) : "")
      : "");
  const method = str(r.method, "GET").toUpperCase();
  const m = methods.find((x) => x === method);
  if (!m) {
    b.issues.push(u.name + " · skipped unsupported method " + method);
    return false;
  }
  const d = editUrl(
    u.request,
    address.replace(/\/:([\w-]+)(?=\/|\?|#|$)/g, "/{$1}"),
  );
  d.method = m;
  for (const p of d.paths ?? []) {
    const match = rows(url.variable ?? r.pathVariables).find(
      (f) => f.key === p.key,
    );
    if (match) Object.assign(p, match, { unset: false });
  }
  const q = rq ? r.queryParams : url.query;
  if (Array.isArray(q)) {
    const params = rows(q);
    const active = params.filter((x) => x.enabled);
    let idx = 0;
    const matched = params.map((x) => {
      if (!x.enabled) return x;
      const prev = d.params[idx++];
      return prev &&
        prev.key === x.key &&
        prev.value === x.value &&
        !!prev.bare === !!x.bare
        ? { ...prev, description: x.description }
        : x;
    });
    const structured = urlText({ ...d, params: matched });
    if (
      raw &&
      (d.params.length !== active.length || structured !== urlText(d))
    ) {
      const rawRows = [...d.params];
      params.forEach((x, j) => {
        if (!x.enabled) rawRows.splice(j, 0, x);
      });
      if (o.url === "Ask")
        b.mismatches.push({
          id: u.id,
          raw,
          structured,
          rawRows,
          rows: matched,
        });
      d.params = o.url === "Raw" ? rawRows : matched;
    } else d.params = matched;
  }
  u.request = d;
  u.settings.headers =
    typeof r.header === "string"
      ? r.header
          .split(/\r?\n/)
          .filter(Boolean)
          .map((x) =>
            field(x.split(":")[0], x.slice(x.indexOf(":") + 1).trim()),
          )
      : rows(r.headers ?? r.header);
  for (const h of u.settings.headers)
    if (reserved.test(h.key) && h.enabled) {
      h.enabled = false;
      b.issues.push(u.name + " · disabled transport header " + h.key);
    }
  body(u, r, rq, o, b);
  return true;
}
function scripts(
  s: Settings,
  events: unknown,
  rq: boolean,
  b: Batch,
  o: Options,
) {
  for (const phase of ["pre", "post"] as const) {
    const code = rq
      ? str(obj(events)[phase === "pre" ? "preRequest" : "postResponse"])
      : list(events)
          .map(obj)
          .filter((e) => e.listen === (phase === "pre" ? "prerequest" : "test"))
          .map((e) => {
            const v = obj(e.script).exec;
            return str(
              v,
              list(v)
                .map((l) => str(l))
                .join("\n"),
            );
          })
          .join("\n");
    addScript(
      s,
      phase,
      code,
      rq ? "Requestly" : "Postman",
      b.issues,
      o.privateWrites,
    );
  }
}
export function collection(input: Obj, b: Batch, o: Options) {
  const info = obj(input.info);
  if (
    input._postman_variable_scope === "environment" ||
    input._postman_variable_scope === "globals" ||
    Array.isArray(input.values)
  ) {
    const u = append(
      b,
      unit(
        input._postman_variable_scope === "globals"
          ? "workspace"
          : "environment",
        str(input.name, "Environment"),
        null,
        "postman:env:" + str(input.id, uid()),
      ),
    );
    u.settings.variables = variables(input.values, b);
    return;
  }
  if (input.schema_version === "1.0.0") {
    for (const env of list(input.environments).map(obj)) {
      const u = append(
        b,
        unit(
          env.isGlobal ? "workspace" : "environment",
          str(env.name, "Environment"),
          null,
          "rq:" + str(env.id, uid()),
        ),
      );
      u.settings.variables = variables(env.variables, b);
    }
    for (const r of list(input.records).map(obj)) {
      if (r.deleted) continue;
      const parent = r.collectionId ? "rq:" + str(r.collectionId) : null;
      const u = unit(
        r.type === "collection"
          ? parent
            ? "folder"
            : "collection"
          : "request",
        str(r.name),
        parent,
        "rq:" + str(r.id, uid()),
      );
      const data = obj(r.data);
      u.description = text(r.description);
      u.settings.variables = variables(data.variables, b);
      u.settings.headers = rows(data.headers);
      if (u.kind === "request" && !request(u, data.request, true, o, b))
        continue;
      auth(u, data.auth, b, o);
      scripts(u.settings, data.scripts, true, b, o);
      append(b, u);
    }
    return;
  }
  if (!Array.isArray(input.item) || !/\/v2\.[01]\.0\//.test(str(info.schema)))
    throw Error("Unrecognized collection or unsupported version.");
  const prefix = "pm:" + str(info._postman_id, uid());
  function visit(r: Obj, parent: string | null, level: number) {
    if (level > 33) throw Error("Folder depth exceeds 32.");
    const u = unit(
      !parent ? "collection" : Array.isArray(r.item) ? "folder" : "request",
      str(parent ? r.name : info.name),
      parent,
      parent ? prefix + ":" + str(r.id, uid()) : prefix,
    );
    u.description = text(
      parent ? (r.description ?? obj(r.request).description) : info.description,
    );
    u.settings.variables = variables(r.variable, b);
    if (u.kind === "request" && !request(u, r.request, false, o, b)) return;
    auth(u, r.auth ?? obj(r.request).auth, b, o);
    scripts(u.settings, r.event, false, b, o);
    for (const v of list(r.response).map(obj)) {
      const e: Example = {
        id: str(v.id, uid()),
        name: str(v.name, "Example"),
        description: "",
        publication: "None",
      };
      const temp = unit("request", e.name, null);
      if (v.originalRequest && request(temp, v.originalRequest, false, o, b))
        e.input = { request: temp.request, headers: temp.settings.headers };
      if (v.code)
        e.output = {
          status: Number(v.code),
          reason: str(v.status),
          headers: rows(v.header),
          body: str(v.body),
        };
      ((u.settings.book ??= {}).examples ??= []).push(e);
    }
    append(b, u);
    for (const child of list(r.item).map(obj)) visit(child, u.id, level + 1);
  }
  visit(input, null, 0);
}
