import { blankOAuth, credentialKeys, extras } from "./oauth.js";
import { messageFields, type Definition, type Field } from "./rest.js";
import type { Unit } from "./interchange.js";

// Native files and old undo records may contain obsolete adapter metadata.
// Keep only the reference text already visible to users on existing records.
export function normalizeItem(u: Unit, preserveReferences: boolean) {
  let changed = false;
  function remove(value: object, key: string) {
    if (Object.hasOwn(value, key)) {
      Reflect.deleteProperty(value, key);
      changed = true;
    }
  }
  function only(value: object | undefined, keys: string) {
    if (!value || typeof value !== "object") return;
    const allowed = keys.split(" ");
    for (const key of Object.keys(value))
      if (!allowed.includes(key)) remove(value, key);
  }
  const s = u.settings,
    b = s.book;
  only(
    u,
    "id externalId name description revision parent kind settings request position oauth personal",
  );
  only(
    s,
    "model messageSecurity protocol soapVersion disableCookies decompress routing libraries datasets book scripts variables headers auth familiar destinationList",
  );
  only(s.auth, "mode key value query");
  only(s.routing, "proxy certificate");
  only(s.messageSecurity, "mode digest timestamp " + messageFields.join(" "));
  for (const lib of s.libraries ?? []) only(lib, "name code");
  for (const dataset of s.datasets ?? []) only(dataset, "name json");
  if (u.kind === "oauth" && u.oauth) {
    only(u.oauth, Object.keys(blankOAuth()).join(" "));
    only(u.oauth.web, "client auth");
    only(u.oauth.desktop, "client auth");
    only(u.oauth.credentialRefs, credentialKeys.join(" "));
    for (const k of extras) fields(u.oauth[k]);
  } else remove(u, "oauth");
  only(s.scripts, "pre post transmit");
  for (const h of Object.values(s.scripts ?? {}))
    only(h, "code enabled inheritance");
  if (b) {
    only(
      b,
      "assets docs examples schemas publish wsdl" +
        (preserveReferences
          ? " foreign originalBody unsupportedBody unsupportedAuth"
          : ""),
    );
    only(
      b.wsdl,
      "included tryIt service namespace description port binding endpoint version operation action authentication input output faults schemas",
    );
    only(b.foreign, "pre post transmit");
    for (const v of Object.values(b.foreign ?? {})) only(v, "source format");
    only(
      b.publish,
      "included summary description operationId path deprecated title version tryIt servers prefix tags params responses body security schemes tagDefinitions",
    );
    fields(b.publish?.params, " location required type schema");
    for (const image of Object.values(b.assets ?? {})) only(image, "type data");
    for (const e of b.examples ?? []) {
      only(
        e,
        "id name description publication input output publicInput publicOutput protectedOutput",
      );
      for (const input of [e.input, e.publicInput])
        if (input) {
          only(input, "request headers");
          definition(input.request);
          fields(input.headers);
        }
      for (const output of [e.output, e.publicOutput])
        if (output) {
          only(output, "status reason headers bytes hex body");
          fields(output.headers);
        }
    }
    for (const m of b.schemas ?? []) only(m, "id name source");
    if (!Object.keys(b).length) delete s.book;
  }
  function fields(rows?: Field[], extra = "") {
    for (const row of rows ?? [])
      only(
        row,
        "key enabled value description bare suppress raw unset literal secure secureId hasValue familiar destinationList sealed" +
          extra,
      );
  }
  function definition(d: Definition) {
    only(
      d,
      "soap stripComments method base paths fragment params mode body form payload",
    );
    fields(d.params);
    fields(d.paths);
    fields(d.form);
    only(d.payload, "parts source hex content boundary custom");
    fields(
      d.payload?.parts,
      " id kind filename name media mime override headers",
    );
    for (const part of d.payload?.parts ?? []) fields(part.headers);
    only(d.soap, "contract addressing attachments mtom version action");
    for (const file of d.soap?.attachments ?? []) only(file, "id type data");
    only(
      d.soap?.contract,
      "operation service port binding style documentation policies schemas",
    );
  }
  fields(s.headers);
  fields(s.variables);
  definition(u.request);
  return changed;
}

// Only an upgrade can introduce read-only originals. Editors and import plans
// cannot replace these fields or transfer them to another item.
export function retainReferences(
  next: Unit["settings"],
  previous?: Unit["settings"],
) {
  for (const k of [
    "foreign",
    "originalBody",
    "unsupportedBody",
    "unsupportedAuth",
  ] as const) {
    const v = previous?.book?.[k];
    if (v !== undefined) Object.assign((next.book ??= {}), { [k]: v });
    else if (next.book) Reflect.deleteProperty(next.book, k);
  }
  if (next.book && !Object.keys(next.book).length) delete next.book;
}
