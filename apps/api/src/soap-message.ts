import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { XMLSerializer } from "@xmldom/xmldom";
import { Problem } from "./library.js";
import {
  child,
  escapeXml,
  parseXml,
  soapSource,
} from "../../../common/api/soap.js";
import type { Prepared } from "../../../common/api/prepare.js";
import type { SoapSettings } from "../../../common/api/rest.js";

// XML workers receive only the message, operation-specific declarations or
// selected key. No network or file resolver, environment or script callbacks.
let workers = 0;
export async function xmlJob(
  action: "envelope" | "validate" | "sign" | "encrypt" | "verify" | "decrypt",
  xml: string,
  ...parameters: string[]
) {
  const args = [action, xml, ...parameters];
  if (args.some((x) => x.includes("\0")) || workers >= 12)
    throw new Problem("XML worker unavailable or invalid input.");
  if (action === "sign" || action === "verify") {
    const root = parseXml(xml);
    for (const el of [root, ...Array.from(root.getElementsByTagName("*"))]) {
      for (const a of Array.from(el.attributes))
        if (a.localName === "URI" && a.value && !a.value.startsWith("#"))
          throw new Problem(
            "Only in-document signature references are supported.",
          );
      if (
        ["RetrievalMethod", "KeyInfoReference", "CipherReference"].includes(
          el.localName ?? "",
        )
      )
        throw new Problem("External security references are unsupported.");
    }
  }
  workers++;
  try {
    return await new Promise<string>((accept, reject) => {
      const job = execFile(
        resolve("common/engine/target/release/tgam-script"),
        ["--xml"],
        {
          encoding: "utf8",
          env: {},
          timeout: 5000,
          killSignal: "SIGKILL",
          maxBuffer: 4 << 20,
        },
        (error, out) => {
          if (error)
            reject(
              new Problem(
                "XML " +
                  action +
                  " failed. Check the message and configuration.",
              ),
            );
          else accept(out);
        },
      );
      job.stdin?.on("error", () => undefined);
      job.stdin?.end(args.join("\0"));
    });
  } finally {
    workers--;
  }
}

const security =
  "http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd";
const utility =
  "http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd";
const profile =
  "http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-username-token-profile-1.0";
const ds = "http://www.w3.org/2000/09/xmldsig#";
const exclusive = "http://www.w3.org/2001/10/xml-exc-c14n#";
function insertHeaders(source: string, xml: string) {
  const { body, range } = soapSource(source);
  const parent = body.parentNode as typeof body;
  const header = child(parent, body.namespaceURI, "Header");
  if (header) return range(header).fill(range(header).inner + xml);
  const tag = body.prefix ? body.prefix + ":Header" : "Header";
  return range(body).replace(
    "<" + tag + ">" + xml + "</" + tag + ">" + range(body).outer,
  );
}
export async function secureMessage(request: Prepared, sensitive: Set<string>) {
  const policy = request.messageSecurity;
  delete request.messageSecurity;
  let xml = request.body,
    headers = "";
  if (request.messageAction !== undefined) {
    headers +=
      '<wsa:Action xmlns:wsa="http://www.w3.org/2005/08/addressing">' +
      escapeXml(request.messageAction) +
      '</wsa:Action><wsa:To xmlns:wsa="http://www.w3.org/2005/08/addressing">' +
      escapeXml(request.address) +
      '</wsa:To><wsa:MessageID xmlns:wsa="http://www.w3.org/2005/08/addressing">urn:uuid:' +
      randomUUID() +
      "</wsa:MessageID>";
    delete request.messageAction;
  }
  if (policy) {
    const created = new Date().toISOString();
    let inner = policy.timestamp
      ? "<wsu:Timestamp><wsu:Created>" +
        created +
        "</wsu:Created><wsu:Expires>" +
        new Date(Date.now() + 300000).toISOString() +
        "</wsu:Expires></wsu:Timestamp>"
      : "";
    if (policy.username) {
      const nonce = randomBytes(20);
      const password = policy.password ?? "";
      const value = policy.digest
        ? createHash("sha1")
            .update(nonce)
            .update(created)
            .update(password)
            .digest("base64")
        : escapeXml(password);
      if (value) sensitive.add(value);
      inner +=
        "<wsse:UsernameToken><wsse:Username>" +
        escapeXml(policy.username) +
        '</wsse:Username><wsse:Password Type="' +
        profile +
        (policy.digest ? "#PasswordDigest" : "#PasswordText") +
        '">' +
        value +
        '</wsse:Password><wsse:Nonce EncodingType="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-soap-message-security-1.0#Base64Binary">' +
        nonce.toString("base64") +
        "</wsse:Nonce><wsu:Created>" +
        created +
        "</wsu:Created></wsse:UsernameToken>";
    }
    if (policy.token) {
      parseXml(policy.token);
      inner += policy.token;
    }
    if (policy.sign) {
      const { body, range } = soapSource(xml);
      const id =
        body.getAttributeNS(utility, "Id") ||
        body.getAttribute("Id") ||
        "body-" + randomUUID();
      if (!body.getAttributeNS(utility, "Id") && !body.getAttribute("Id")) {
        xml = range(body).attribute("xmlns:wsu", utility);
        const draft = soapSource(xml);
        xml = draft.range(draft.body).attribute("wsu:Id", id);
      }
      inner +=
        '<ds:Signature xmlns:ds="' +
        ds +
        '"><ds:SignedInfo><ds:CanonicalizationMethod Algorithm="' +
        exclusive +
        '"/><ds:SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"/><ds:Reference URI="#' +
        escapeXml(id) +
        '"><ds:Transforms><ds:Transform Algorithm="' +
        exclusive +
        '"/></ds:Transforms><ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/><ds:DigestValue/></ds:Reference></ds:SignedInfo><ds:SignatureValue/></ds:Signature>';
    }
    if (inner)
      headers +=
        '<wsse:Security xmlns:wsse="' +
        security +
        '" xmlns:wsu="' +
        utility +
        '">' +
        inner +
        "</wsse:Security>";
  }
  if (headers) xml = insertHeaders(xml, headers);
  if (policy?.sign) xml = await xmlJob("sign", xml, policy.sign);
  if (policy?.encrypt) {
    const { body, range } = soapSource(xml),
      span = range(body);
    xml = span.fill(await xmlJob("encrypt", span.inner, policy.encrypt));
  }
  request.body = xml;
  return policy;
}
export async function diagnostics(xml: string, soap: SoapSettings) {
  const schemas = soap.contract?.schemas;
  if (!schemas?.length) return [];
  try {
    const { body } = soapSource(xml);
    const issues: string[] = [];
    for (const part of Array.from(body.children).slice(0, 8)) {
      if (part.namespaceURI === body.namespaceURI && part.localName === "Fault")
        continue;
      const output = await xmlJob(
        "validate",
        new XMLSerializer().serializeToString(part),
        ...schemas,
      );
      if (output) issues.push(output.slice(0, 4096));
    }
    return issues;
  } catch {
    return ["Unable to validate the SOAP message."];
  }
}
export function related(
  request: Prepared,
  soap: SoapSettings,
  automatic: boolean,
) {
  if (!soap.attachments?.length) return;
  const boundary = "TGAM-" + randomUUID();
  const root = soap.version === "1.1" ? "text/xml" : "application/soap+xml";
  const type = soap.mtom ? "application/xop+xml" : root;
  const current = request.headers.find(
    ([k]) => k.toLowerCase() === "content-type",
  );
  const action =
    automatic && soap.version === "1.2"
      ? (current?.[1].match(/; action=.+$/)?.[0] ?? "")
      : "";
  const mime = soap.mtom
    ? type + '; charset=utf-8; type="' + root + '"'
    : (current?.[1] ?? root);
  if (current && automatic)
    current[1] =
      'multipart/related; boundary="' +
      boundary +
      '"; type="' +
      type +
      '"; start="<root@tgam>"' +
      (soap.mtom
        ? '; start-info="' + root + action.replace(/["\\]/g, "\\$&") + '"'
        : "");
  const segments: NonNullable<Prepared["payload"]>["segments"] = [
    {
      text:
        "--" +
        boundary +
        "\r\nContent-ID: <root@tgam>\r\nContent-Type: " +
        mime +
        "\r\nContent-Transfer-Encoding: 8bit\r\n\r\n" +
        request.body +
        "\r\n",
    },
  ];
  const ids = new Set(["root@tgam"]);
  for (const part of soap.attachments) {
    if (
      !part.id ||
      ids.has(part.id) ||
      /[\s<>\0]/.test(part.id) ||
      /[\r\n\0]/.test(part.type) ||
      !part.type ||
      !/^[A-Za-z0-9+/]*={0,2}$/.test(part.data)
    )
      throw new Problem("Invalid SOAP attachment.");
    ids.add(part.id);
    segments.push(
      {
        text:
          "--" +
          boundary +
          "\r\nContent-ID: <" +
          part.id +
          ">\r\nContent-Type: " +
          part.type +
          "\r\nContent-Transfer-Encoding: binary\r\n\r\n",
      },
      { hex: Buffer.from(part.data, "base64").toString("hex") },
      { text: "\r\n" },
    );
  }
  segments.push({ text: "--" + boundary + "--\r\n" });
  request.payload = { segments, boundary, warnings: [] };
}

// Give the post-security hook opaque references for Vault and personal values.
// Replace longer values first, never substitute inside a generated reference,
// and keep the mapping in the execution host.
export function transmissionView(body: string, values: Set<string>) {
  const slots: Record<string, string> = {};
  const secrets = [...new Set([...values].flatMap((s) => [s, escapeXml(s)]))]
    .filter((s) => s && body.includes(s))
    .sort((a, b) => b.length - a.length);
  if (!secrets.length) return { body, slots };
  const chunks: string[] = [];
  let start = 0;
  while (start < body.length) {
    let next = body.length,
      match = "";
    for (const secret of secrets) {
      const pos = body.indexOf(secret, start);
      if (pos >= 0 && pos < next) {
        next = pos;
        match = secret;
      }
    }
    chunks.push(body.slice(start, next));
    if (!match) break;
    if (chunks.length > 8192)
      throw new Problem(
        "Too many protected substitutions for a transmission script.",
      );
    const token = "__TGAM_" + randomUUID() + "__";
    slots[token] = match;
    chunks.push(token);
    start = next + match.length;
  }
  return { body: chunks.join(""), slots };
}
export function restoreTransmission(
  body: string,
  slots: Record<string, string>,
) {
  let size = body.length;
  return body.replace(/__TGAM_[a-f0-9-]{36}__/g, (token) => {
    const secret = slots[token];
    if (!secret) return token;
    size += secret.length - token.length;
    if (size > 1048576) throw new Problem("Pre-transmission output too large.");
    return secret;
  });
}
