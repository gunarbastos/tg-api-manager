import type { Definition } from "../../../../common/api/rest";
import { obj, str, rows, type Obj } from "./data";

// Requestly 1.1 uses the typed HTTP shapes read by requestlyHttp.
export function typedRequest(payload: Obj, d: Definition) {
  const value = payload.body;
  const body =
    value === null
      ? { contentType: "none" }
      : d.mode === "Form"
        ? { contentType: "form", formUrlEncoded: value }
        : d.mode === "Multipart"
          ? { contentType: "multipart/form-data", formData: value }
          : {
              contentType: "raw",
              rawContentType: payload.contentType,
              raw: value,
            };
  const copy = { ...payload };
  delete copy.contentType;
  return { ...copy, body };
}
export function typedAuth(type: string, config: Obj) {
  if (type === "apikey")
    return {
      type: "api_key",
      key: config.key,
      value: config.value,
      placement: str(config.addTo).toLowerCase(),
    };
  const types: Record<string, string> = {
    basic: "basic_auth",
    bearer: "bearer_token",
    oauth2: "oauth_2",
    noauth: "no_auth",
    inherit: "inherit",
  };
  return { type: types[type], ...config };
}
export function responseExample(value: unknown) {
  const data = obj(value);
  const status = Number(data.statusCode ?? data.code ?? data.status);
  if (
    !Number.isInteger(status) ||
    status < 100 ||
    status > 599 ||
    (data.body !== undefined && typeof data.body !== "string")
  )
    return;
  return {
    status,
    reason: str(data.statusText ?? data.reason),
    headers: rows(data.headers ?? data.header),
    body: typeof data.body === "string" ? data.body : "",
  };
}
