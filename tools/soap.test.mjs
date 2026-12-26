import test from "node:test";
import assert from "node:assert/strict";
import { sampleWsdl } from "../dist/api/apps/api/src/soap-lab.js";
import { field, newItem } from "../dist/api/common/api/rest.js";
import {
  prepare,
  referencedTemporary,
} from "../dist/api/common/api/prepare.js";
import {
  inspectSoap,
  soapSource,
  soapFaultReason,
  envelope,
  readEnvelope,
} from "../dist/api/common/api/soap.js";
import { readWsdl } from "../dist/api/common/api/wsdl.js";
import { run } from "./lib/guest.mjs";

const wsdl = sampleWsdl("http://localhost:8080");
const ports = (...sources) => readWsdl(sources).services[0].ports;
const generate = (...sources) => ports(...sources)[0].operations[0].generate();

test("WSDL resolves SOAP ports, document elements, schema types and literal headers by QName", () => {
  const choices = ports(wsdl);
  assert.equal(choices.length, 2);
  for (const [i, version] of ["1.1", "1.2"].entries()) {
    const port = choices[i];
    assert.equal(port.address, "http://localhost:8080/soap");
    const result = port.operations[0].generate();
    assert.equal(result.soap.version, version);
    assert.equal(result.soap.action, "urn:Lookup");
    assert.equal(result.soap.contract.operation, "Lookup");
    assert.match(result.soap.contract.schemas[0], /name="Product"/);
    assert.doesNotMatch(
      JSON.stringify(result.soap.contract),
      /definitions|<service/,
    );
    const parsed = readEnvelope(result.body);
    assert.equal(parsed.version, version);
    assert.equal(parsed.body.children[0].namespaceURI, "urn:tgam:lab");
    assert.equal(parsed.body.children[0].children[0].localName, "id");
  }
  const schema =
    '<x:schema xmlns:x="http://www.w3.org/2001/XMLSchema" xmlns:q="urn:tgam:lab" targetNamespace="urn:tgam:lab"><x:complexType name="Input"><x:sequence><x:element name="key" type="x:string"/></x:sequence></x:complexType><x:element name="Lookup" type="q:Input"/><x:element name="Client" type="x:string"/></x:schema>';
  const external = wsdl
    .replace(
      /<types>[^]*?<\/types>/,
      '<types><x:schema><x:import namespace="urn:tgam:lab" schemaLocation="file:///never.xsd"/></x:schema></types>',
    )
    .replace(
      '<message name="Query">',
      '<message name="Query"><part name="metadata" element="t:Client"/>',
    )
    .replace(
      '<s:body use="literal"/>',
      '<s:header message="t:Query" part="metadata" use="literal"/><s:body parts="parameters" use="literal"/>',
    );
  assert.throws(() => generate(external), /Missing element/);
  const { body } = generate(external, schema);
  assert.match(body, /<env:Header>\s*<m1:Client>/);
  assert.match(body, /<m1:Lookup>\s*<key><\/key>/);
  assert.equal(body.match(/<m1:Client>/g).length, 1);
});

test("unsupported WSDL and XML are reported without automatic retrieval or unbounded schema generation", () => {
  assert.throws(
    () => readWsdl(['<description xmlns="http://www.w3.org/ns/wsdl"/>']),
    /WSDL 1.1/,
  );
  assert.match(
    generate(
      wsdl
        .replace('style="document"', 'style="rpc"')
        .replace('use="literal"', 'use="encoded"'),
    ).body,
    /rpc:Lookup.*encodingStyle/,
  );
  assert.throws(
    () => generate(wsdl.replace('style="document"', 'style="unknown"')),
    /Unsupported SOAP/,
  );
  assert.match(
    ports(wsdl.replace("soap/http", "soap/smtp"))[0].problem,
    /HTTP/,
  );
  assert.throws(
    () => generate(wsdl.replace('name="id" type="x:string"', 'ref="t:Lookup"')),
    /Recursive/,
  );
  assert.throws(
    () => generate(wsdl.replace("urn:Lookup", "{{secret}}")),
    /variable expression/,
  );
  assert.match(
    readWsdl([
      wsdl.replace(
        "<types>",
        '<p:Policy xmlns:p="http://www.w3.org/ns/ws-policy"/><types>',
      ),
    ]).warnings[0],
    /WS-Policy/,
  );
  for (const invalid of [
    '<!DOCTYPE a SYSTEM "http://localhost/"><a/>',
    '<!ENTITY a "test">',
    "<broken>",
  ]) {
    assert.throws(() => readWsdl([invalid]));
    assert.throws(() => inspectSoap(invalid));
  }
});

test("SOAP preparation preserves raw drafts, inherits overrides and handles empty and variable actions", () => {
  const item = newItem("request"),
    parent = newItem("folder");
  const d = item.request;
  Object.assign(d, {
    mode: "SOAP",
    soap: { version: "1.1", action: "" },
    body: "<oops>{{v}}",
  });
  const vars = [field("v", "&"), field("op", "urn:Call")];
  const send = () => prepare(item, [parent], [], vars);
  assert.equal(send().body, "<oops>&");
  assert.deepEqual(send().headers, [
    ["Content-Type", "text/xml; charset=utf-8"],
    ["SOAPAction", '""'],
  ]);
  d.soap.action = "{{op}}";
  assert.deepEqual(referencedTemporary(item, [parent], false, vars), vars);
  assert.equal(send().headers[1][1], '"urn:Call"');
  parent.settings.headers = [
    field("SOAPAction", "legacy"),
    { ...field("content-TYPE"), suppress: true },
  ];
  assert.deepEqual(send().headers, [["SOAPAction", "legacy"]]);
  assert.deepEqual(referencedTemporary(item, [parent], false, vars), [vars[0]]);
  parent.settings.headers = [];
  d.soap.version = "1.2";
  assert.deepEqual(send().headers, [
    ["Content-Type", 'application/soap+xml; charset=utf-8; action="urn:Call"'],
  ]);
  d.soap.action = "";
  assert.deepEqual(send().headers, [
    ["Content-Type", "application/soap+xml; charset=utf-8"],
  ]);
  d.mode = "XML";
  assert.deepEqual(send().headers, []);
});

test("faults require a SOAP Body child and expose version-specific fields to scripts", () => {
  const xml = envelope(
    "1.2",
    '<env:Fault><env:Code><env:Value>env:Sender</env:Value><env:Subcode><env:Value>env:Bad</env:Value></env:Subcode></env:Code><env:Reason><env:Text xml:lang="en">Invalid</env:Text></env:Reason><env:Detail><error>item</error></env:Detail></env:Fault>',
  );
  const { fault } = inspectSoap(xml);
  assert.deepEqual(fault.subcodes, ["env:Bad"]);
  assert.equal(fault.reason, "Invalid");
  assert.match(fault.detail, /<error>item/);
  const legacy = envelope(
    "1.1",
    "<env:Fault><faultcode>env:Client</faultcode><faultstring>Rejected</faultstring><faultactor>actor</faultactor></env:Fault>",
  );
  assert.equal(inspectSoap(legacy).fault.role, "actor");
  assert.equal(
    inspectSoap(
      envelope("1.1", "<Fault/><data><env:Fault/></data>", "<env:Fault/>"),
    ).fault,
    null,
  );
  const [pre, first, post] = run(
    'tgam.request.body.setRaw("<draft/>")',
    `if(tgam.execution.attempt === 1) return tgam.request.retry();
    tgam.assert(!tgam.error);
    tgam.assert(tgam.response.ok);
    tgam.assert(tgam.xml.soap(tgam.response.body).fault.code==="env:Sender")`,
    (p) => {
      p.item.request.mode = "SOAP";
      p.item.request.soap = { version: "1.2", action: "urn:test" };
      p.parents[0].settings.headers = [
        { ...field("SOAPAction"), suppress: true },
      ];
    },
    { response: { status: 200, headers: [], body: xml }, error: null },
  );
  assert.equal(first.retry, true);
  assert.equal(pre.request.mode, "SOAP");
  assert.equal(pre.headers[0].suppress, true);
  assert.equal(post.failure, undefined);
  assert.equal(post.verdict.status, "failure");
  assert.equal(post.verdict.reason, soapFaultReason(xml));
  const override = run(
    "",
    'tgam.request.pass("expected fault")',
    (p) => {
      p.item.request.mode = "SOAP";
      p.item.request.soap = { version: "1.2", action: "" };
    },
    { response: { status: 200, headers: [], body: xml }, error: null },
  );
  assert.equal(override.at(-1).verdict.status, "success");
});
test("body-only and form edits preserve source outside the selected span", () => {
  const source =
    '<?xml version="1.0"?>\r\n<!-- <e:Body> -->\r\n<e:Envelope xmlns:e="http://schemas.xmlsoap.org/soap/envelope/" xmlns:m="urn:test"><e:Header><m:token v=">"/></e:Header><e:Body><m:q flag=">">A &amp; B</m:q><![CDATA[</e:Body>]]></e:Body></e:Envelope>';
  const { body, range } = soapSource(source);
  assert.equal(range(body).fill(range(body).inner), source);
  assert.equal(
    range(body.children[0]).fill("x"),
    source.replace("A &amp; B", "x"),
  );
  assert.equal(
    range(body).fill("<m:other/>"),
    source.replace(/<m:q.*?\]\]>/, "<m:other/>"),
  );
  const blank = soapSource(
    envelope("1.1").replace(/<env:Body>[^]*?<\/env:Body>/, "<env:Body/>"),
  );
  assert.match(
    blank.range(blank.body).fill("<id/>"),
    /<env:Body><id\/><\/env:Body>/,
  );
});
test("WSDL 2.0 HTTP SOAP endpoints, defaults, choices, occurrence counts and templates", () => {
  const xml = `<description xmlns="http://www.w3.org/ns/wsdl" targetNamespace="urn:q" xmlns:q="urn:q" xmlns:s="http://www.w3.org/ns/wsdl/soap" xmlns:x="http://www.w3.org/2001/XMLSchema">
 <types><x:schema targetNamespace="urn:q"><x:element name="Search"><x:complexType><x:sequence><x:element name="term" minOccurs="2" maxOccurs="5" default="x&amp;y"/><x:element name="optional" minOccurs="0"/></x:sequence><x:attribute name="flag" use="required"/></x:complexType></x:element></x:schema></types>
 <interface name="Shop"><operation name="Find"><input element="q:Search"/></operation></interface>
 <binding name="Soap" type="http://www.w3.org/ns/wsdl/soap" interface="q:Shop"><operation ref="q:Find" s:action="urn:find"/></binding>
 <service name="Products" interface="q:Shop"><endpoint name="Store" binding="q:Soap" address="https://example.test/shop"/></service></description>`;
  const op = ports(xml)[0].operations[0];
  const output = op.generate();
  assert.equal(output.soap.action, "urn:find");
  assert.equal(output.soap.version, "1.2");
  assert.equal(output.body.match(/<term>x&amp;y/g).length, 2);
  assert.match(output.body, /flag=""/);
  assert.doesNotMatch(output.body, /optional/);
  assert.match(
    op.generate({ mode: "All", defaults: false }).body,
    /<optional>/,
  );
  assert.match(
    op.generate({ mode: "Placeholders", defaults: false }).body,
    /\[term\]/,
  );
  assert.equal(
    readEnvelope(op.generate({ mode: "Empty", defaults: true }).body).body
      .children.length,
    0,
  );
});

test("isolated SOAP jobs validate XML, sign and verify, and round-trip encrypted content", async () => {
  const { secureMessage, xmlJob, diagnostics, related } =
    await import("../dist/api/apps/api/src/soap-message.js");
  const { generateKeyPairSync } = await import("node:crypto");
  const keys = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { format: "pem", type: "spki" },
    privateKeyEncoding: { format: "pem", type: "pkcs8" },
  });
  const draft = generate(wsdl);
  assert.deepEqual(await diagnostics(draft.body, draft.soap), []);
  assert.ok(
    (await diagnostics(draft.body.replaceAll("m1:id", "m1:wrong"), draft.soap))
      .length,
  );
  const request = {
    address: "https://example.test",
    headers: [["Content-Type", "text/xml"]],
    body: draft.body,
    messageSecurity: {
      mode: "Enabled",
      username: "test & demo",
      password: "secret",
      timestamp: true,
      digest: true,
      sign: keys.privateKey,
    },
    messageAction: "urn:lookup",
  };
  await secureMessage(request, new Set());
  assert.ok(!request.body.includes("secret"));
  assert.match(request.body, /wsa:Action/);
  assert.match(request.body, /SignatureValue>[^<]+/);
  assert.equal(
    await xmlJob("verify", request.body, keys.publicKey),
    "Signature verified",
  );
  await assert.rejects(
    xmlJob(
      "verify",
      request.body.replaceAll("m1:id", "m1:changed"),
      keys.publicKey,
    ),
  );
  const key = "0123456789abcdef0123456789abcdef";
  const xml = await xmlJob("encrypt", "<test>data</test>", key);
  assert.match(await xmlJob("decrypt", xml, key), /<test>data<\/test>/);
  related(
    request,
    {
      ...draft.soap,
      mtom: true,
      attachments: [{ id: "data", type: "image/png", data: "AP8=" }],
    },
    true,
  );
  assert.match(request.headers[0][1], /multipart\/related/);
  assert.ok(request.payload.segments.some((p) => p.hex === "00ff"));
});

test("multipart SOAP responses preserve binary attachment bytes and process the selected XML root", async () => {
  const { soapParts } = await import("../dist/api/common/api/soap-mime.js");
  const xml = envelope("1.2", "<ok>Olá</ok>");
  const raw = Buffer.concat([
    Buffer.from(
      "--lab\r\nContent-Type: application/octet-stream\r\nContent-ID: <file>\r\n\r\n",
    ),
    Buffer.from([0, 255, 43]),
    Buffer.from(
      "\r\n--lab\r\nContent-ID: <root>\r\nContent-Type: application/xop+xml\r\n\r\n" +
        xml +
        "\r\n--lab--\r\n",
    ),
  ]);
  const result = {
    headers: [
      ["Content-Type", 'multipart/related; boundary="lab"; start="<root>"'],
    ],
    raw: raw.toString("base64"),
    body: raw.toString(),
  };
  const parsed = soapParts(result);
  assert.equal(parsed.body, xml);
  assert.deepEqual(parsed.attachments, [
    { id: "<file>", type: "application/octet-stream", size: 3, data: "AP8r" },
  ]);
});
test("schema form metadata recovers optional, repeated, choice and attribute fields from a saved request", async () => {
  const { formModel } = await import("../dist/api/common/api/soap-form.js");
  const draft = generate(
    wsdl
      .replace(
        '<x:element name="id" type="x:string"/>',
        '<x:element name="id" type="x:string" minOccurs="0" maxOccurs="unbounded"/><x:choice><x:element name="phone"/><x:element name="email"/></x:choice>',
      )
      .replace("</x:sequence>", '</x:sequence><x:attribute name="locale"/>'),
  );
  const m = formModel(draft.soap.contract.schemas),
    root = m.roots.find((r) => r.name === "Lookup");
  const fields = m.members(root.type);
  assert.deepEqual(
    fields.map((x) => x.name),
    ["id", "phone", "email"],
  );
  assert.ok(fields[0].multiple && !fields[0].required && fields[2].choice);
  assert.deepEqual(m.attributes(root.type), ["locale"]);
});

test("post-signing hook edits the secured bytes before the response phase", () => {
  const signed = envelope("1.2", "<signed/>");
  const [, out, post] = run(
    "",
    'tgam.assert(tgam.execution.phase === "post-response")',
    (p) => {
      p.item.request.mode = "SOAP";
      p.item.request.soap = { version: "1.2", action: "" };
      p.item.settings.scripts.transmit = {
        enabled: true,
        inheritance: {},
        code: 'tgam.assert(tgam.execution.phase==="pre-transmission"); tgam.request.body.setRaw(tgam.request.body.raw.replace("signed","changed"))',
      };
    },
    undefined,
    signed,
  );
  assert.equal(
    out.body,
    signed.replace("signed", "changed"),
    JSON.stringify(out),
  );
  assert.equal(post.failure, undefined);
});

test("reimport targets nested operations and preserves changes, bindings and attachments", async () => {
  const { compareOperation, operations } =
    await import("../dist/api/common/api/soap-import.js");
  const draft = generate(wsdl);
  const folder = { ...newItem("folder", "root", "SOAP11"), id: "folder" };
  const unit = { ...newItem("request", "folder", "Lookup"), id: "lookup" };
  unit.request = compareOperation(unit.request, draft.soap.contract).request;
  assert.deepEqual(operations([folder, unit], "root"), [unit]);
  const saved = unit.request;
  saved.body = "local edits";
  saved.soap.attachments = [{ id: "1", type: "text/plain", data: "MQ==" }];
  const next = structuredClone(draft.soap.contract);
  next.baseline.body = "upstream";
  next.baseline.action = "new action";
  const diff = compareOperation(saved, next);
  assert.deepEqual(diff.conflicts, ["body"]);
  assert.equal(diff.request.body, saved.body);
  assert.equal(diff.request.soap.action, "new action");
  assert.deepEqual(diff.request.soap.attachments, saved.soap.attachments);
  assert.equal(diff.request.soap.contract.baseline.body, "upstream");
});

test("WS-Trust extracts exactly one issued token with namespace context", () => {
  const issued = envelope(
    "1.2",
    '<t:RequestSecurityTokenResponse xmlns:t="http://docs.oasis-open.org/ws-sx/ws-trust/200512" xmlns:c="http://docs.oasis-open.org/ws-sx/ws-secureconversation/200512"><t:RequestedSecurityToken><c:SecurityContextToken><c:Identifier>urn:id</c:Identifier></c:SecurityContextToken></t:RequestedSecurityToken></t:RequestSecurityTokenResponse>',
  );
  const [pre] = run(
    "tgam.request.body.setRaw(tgam.xml.requestedToken(" +
      JSON.stringify(issued) +
      "))",
  );
  assert.match(pre.request.body, /SecurityContextToken/);
  assert.match(pre.request.body, /xmlns:c=/);
  assert.doesNotMatch(pre.request.body, /RequestedSecurityToken/);
});

test("transmission hooks preserve opaque private values and escaped UsernameTokens", async () => {
  const { transmissionView, restoreTransmission } =
    await import("../dist/api/apps/api/src/soap-message.js");
  const body = "<p>key&amp;pass</p><id>private-value</id><change/>";
  const view = transmissionView(body, new Set(["key&pass", "private-value"]));
  assert.doesNotMatch(view.body, /key|pass|private-value/);
  assert.equal(
    restoreTransmission(view.body.replace("change", "edited"), view.slots),
    body.replace("change", "edited"),
  );
});
