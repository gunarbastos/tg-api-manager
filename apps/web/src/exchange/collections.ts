import { promote } from "./payload";
import { editUrl, urlText } from "../../../../common/api/prepare";
import { methods, field } from "../../../../common/api/rest";
import { blankOAuth } from "../../../../common/api/oauth";
import type { Unit, Example } from "../../../../common/api/interchange";
import {
  append,
  unit,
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

function variables(v: unknown) {
  return Array.isArray(v)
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
          enabled: e.isEnabled !== false,
          valueType: str(e.type, "string"),
          description: text(e.description),
        };
      });
}
function auth(
  u: Unit,
  input: unknown,
  b: Batch,
  opts: Options,
  uid: () => string,
) {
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
    // qryParams can be supplied independently of the address. A disabled
    // row stays disabled even when an exporter also included it in the URL.
    const pairs = d.params.filter((x) => x.raw !== "");
    const active = params.filter((x) => x.enabled);
    const same = (
      a: (typeof params)[number] | undefined,
      b: (typeof params)[number],
    ) => {
      if (!a) return false;
      if (a.key === b.key && a.value === b.value) return true;
      // Requestly can repeat the URL's encoded pairs verbatim in qryParams.
      // Only normalize when the URL corroborates the value. Keep the URL row
      // (including its spelling) so the sender never escapes a percent twice.
      if (a.raw === undefined) return false;
      const at = a.raw.indexOf("=");
      const key = at < 0 ? a.raw : a.raw.slice(0, at);
      const value = at < 0 ? "" : a.raw.slice(at + 1);
      return (
        (a.key === b.key || key === b.key) &&
        (a.value === b.value || value === b.value)
      );
    };
    const complete =
      pairs.length === params.length &&
      params.every((x, i) => same(pairs[i], x));
    let idx = 0;
    const matched = params.map((x) => {
      if (!complete && !x.enabled) return x;
      const prev = pairs[idx++];
      return prev && same(prev, x)
        ? { ...prev, enabled: x.enabled, description: x.description }
        : x;
    });
    const structured = urlText({ ...d, params: matched });
    if (
      pairs.length &&
      active.length &&
      !complete &&
      (pairs.length !== active.length || structured !== urlText(d))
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
    } else if (active.length || complete || !pairs.length) d.params = matched;
    else
      d.params = [
        ...pairs.filter((p) => !params.some((x) => same(p, x))),
        ...params,
      ];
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
function scripts(u: Unit, events: unknown, rq: boolean, b: Batch) {
  for (const phase of ["pre", "post"] as const) {
    const key = phase === "pre" ? "preRequest" : "postResponse";
    const entries = rq
      ? [obj(events)[key]]
      : list(events).filter(
          (e) => obj(e).listen === (phase === "pre" ? "prerequest" : "test"),
        );
    const parts = entries
      .map((entry) => {
        const event = obj(entry),
          script = obj(event.script);
        const v = rq ? (event.code ?? entry) : script.exec;
        return {
          code: str(
            v,
            list(v)
              .map((l) => str(l))
              .join("\n"),
          ),
          enabled: ![event, script, ...(rq ? [obj(events)] : [])].some(
            (x) =>
              x.disabled === true ||
              x.enabled === false ||
              x.isEnabled === false,
          ),
        };
      })
      .filter((x) => x.code.trim());
    const warnings = addScript(
      u.settings,
      phase,
      rq ? "Requestly" : "Postman",
      parts,
    );
    for (const warning of warnings)
      b.scriptIssues.push({ id: u.id, phase, ...warning });
  }
}
export function requestly11(input: Obj) {
  return (
    input.schema_version === undefined &&
    obj(input.meta).version === "1.1.0" &&
    (Array.isArray(input.records) || Array.isArray(input.environments))
  );
}

// Adapt typed HTTP bodies before the shared Requestly converter. File selections
// are local to the exporting machine and must never become TGAM bindings.
function requestlyHttp(input: unknown, u: Unit, b: Batch): Obj {
  const r = { ...obj(input) },
    body = obj(r.body);
  if (Array.isArray(r.headers)) {
    const headers = r.headers.map(obj).filter((h) => str(h.key).trim());
    if (headers.length !== r.headers.length)
      b.issues.push(u.name + " · omitted header rows without a name.");
    r.headers = headers;
  }
  if (Array.isArray(r.queryParams)) {
    r.queryParams = r.queryParams.map(obj).map((p) => {
      const description = text(p.description);
      if (description.length <= 1000) return p;
      const book = (u.settings.book ??= {});
      book.docs = [book.docs, str(p.key) + " — " + description]
        .filter(Boolean)
        .join("\n\n");
      b.issues.push(
        u.name +
          " · long query parameter description moved to internal Markdown.",
      );
      return { ...p, description: "" };
    });
  }
  switch (body.contentType ?? r.contentType) {
    case "none":
      return { ...r, contentType: "", body: null };
    case "form":
      return {
        ...r,
        contentType: "application/x-www-form-urlencoded",
        body: body.formUrlEncoded ?? r.body,
      };
    case "raw":
    case "json":
      return {
        ...r,
        contentType:
          str(body.rawContentType) ||
          (body.contentType === "json" ? "application/json" : "text/plain"),
        body: body.raw ?? r.body,
      };
    case "multipart/form-data":
      if (Array.isArray(body.formData))
        return {
          ...r,
          contentType: "multipart/form-data",
          body: body.formData.map((entry: unknown) => {
            const part = obj(entry);
            if (part.type !== "file") return part;
            return {
              ...part,
              value: null,
              src: list(part.value).map(() => ""),
            };
          }),
        };
  }
  return r;
}

function requestlyAuth(input: unknown) {
  const a = obj(input);
  switch (a.type) {
    case "basic_auth":
      return { type: "basic", basic: a };
    case "bearer_token":
      return { type: "bearer", bearer: a };
    case "api_key":
      return { type: "apikey", apikey: { ...a, in: a.placement } };
    default:
      return a;
  }
}

export function collection(
  input: Obj,
  b: Batch,
  o: Options,
  uid: () => string,
) {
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
    u.settings.variables = variables(input.values);
    return;
  }
  const modern = requestly11(input);
  if (input.schema_version === "1.0.0" || modern) {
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
      u.settings.variables = variables(env.variables);
    }
    const records = list(input.records)
      .map(obj)
      .filter((r) => !r.deleted);
    if (modern)
      records.sort((a, b) =>
        str(a.rank) < str(b.rank) ? -1 : str(a.rank) > str(b.rank) ? 1 : 0,
      );
    const requests = new Map<string, Unit>();
    for (const r of records) {
      const data = obj(r.data);
      if (modern && r.type === "example") continue;
      if (
        modern &&
        r.type !== "collection" &&
        (r.type !== "api" || data.type !== "http")
      ) {
        b.issues.push(str(r.name) + " · skipped unsupported Requestly record.");
        continue;
      }
      const parentId = modern ? r.parentId : r.collectionId;
      const parent = parentId ? "rq:" + str(parentId) : null;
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
      u.description = text(r.description);
      if (modern && u.description.length > 4000) {
        (u.settings.book ??= {}).docs = u.description;
        u.description = "";
        b.issues.push(
          u.name + " · long description retained in internal Markdown.",
        );
      }
      u.settings.variables = variables(data.variables);
      u.settings.headers = rows(data.headers);
      if (u.kind === "request") {
        if (
          !request(
            u,
            modern ? requestlyHttp(data.request, u, b) : data.request,
            true,
            o,
            b,
          )
        )
          continue;
        requests.set(u.id, u);
      }
      auth(u, modern ? requestlyAuth(data.auth) : data.auth, b, o, uid);
      scripts(u, data.scripts, true, b);
      append(b, u);
    }
    // Examples may precede their owning request in a bulk export.
    if (modern)
      for (const r of records) {
        if (r.type !== "example") continue;
        const owner = requests.get("rq:" + str(r.parentId)),
          data = obj(r.data);
        const sample = unit("request", str(r.name), null);
        if (!owner || !data.request || data.type !== "http") {
          b.issues.push(
            sample.name + " · skipped unlinked or unsupported example.",
          );
          continue;
        }
        if (
          !request(
            sample,
            requestlyHttp(data.request, sample, b),
            true,
            { ...o, url: "Raw" },
            b,
          )
        )
          continue;
        ((owner.settings.book ??= {}).examples ??= []).push({
          id: str(r.id, uid()),
          name: sample.name,
          description: [text(r.description), sample.settings.book?.docs]
            .filter(Boolean)
            .join("\n\n"),
          publication: "None",
          input: { request: sample.request, headers: sample.settings.headers },
        });
        if (
          data.scripts ||
          data.response ||
          (obj(data.auth).type && obj(data.auth).type !== "inherit")
        )
          b.issues.push(
            sample.name +
              " · example retains request input only. Scripts, authorization and response omitted.",
          );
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
    u.settings.variables = variables(r.variable);
    if (u.kind === "request" && !request(u, r.request, false, o, b)) return;
    auth(u, r.auth ?? obj(r.request).auth, b, o, uid);
    scripts(u, r.event, false, b);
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
