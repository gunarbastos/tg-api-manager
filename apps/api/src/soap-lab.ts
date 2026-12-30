import type { IncomingMessage, ServerResponse } from "node:http";
import { child, envelope, readEnvelope } from "../../../common/api/soap.js";

export function sampleWsdl(origin: string) {
  return `<definitions xmlns="http://schemas.xmlsoap.org/wsdl/" xmlns:t="urn:tgam:lab"
  xmlns:x="http://www.w3.org/2001/XMLSchema" targetNamespace="urn:tgam:lab"
  xmlns:s="http://schemas.xmlsoap.org/wsdl/soap/" xmlns:s12="http://schemas.xmlsoap.org/wsdl/soap12/">
  <types>
    <x:schema targetNamespace="urn:tgam:lab" elementFormDefault="qualified">
      <x:element name="Lookup"><x:complexType><x:sequence>
        <x:element name="id" type="x:string"/>
      </x:sequence></x:complexType></x:element>
      <x:element name="Product" type="x:string"/>
    </x:schema>
  </types>
  <message name="Query"><part name="parameters" element="t:Lookup"/></message>
  <message name="Result"><part name="product" element="t:Product"/></message>
  <portType name="Store">
    <operation name="Lookup"><input message="t:Query"/><output message="t:Result"/></operation>
  </portType>
  ${["s", "s12"]
    .map(
      (prefix) => `<binding name="${prefix}Store" type="t:Store">
    <${prefix}:binding transport="http://schemas.xmlsoap.org/soap/http" style="document"/>
    <operation name="Lookup"><${prefix}:operation soapAction="urn:Lookup"/>
      <input><${prefix}:body use="literal"/></input>
      <output><${prefix}:body use="literal"/></output>
    </operation>
  </binding>`,
    )
    .join("\n  ")}
  <service name="Products">
    <port name="SOAP11" binding="t:sStore"><s:address location="${origin}/soap"/></port>
    <port name="SOAP12" binding="t:s12Store"><s12:address location="${origin}/soap"/></port>
  </service>
</definitions>`;
}

export function soapLab(
  req: IncomingMessage,
  res: ServerResponse,
  source: string,
  host: string,
) {
  if (req.method === "GET") {
    res.writeHead(200, { "Content-Type": "text/xml; charset=utf-8" });
    res.end(sampleWsdl("http://127.0.0.1:" + String(req.socket.localPort)));
    return;
  }
  if (
    req.url === "/soap/auth" &&
    req.headers.authorization !==
      "Basic " + Buffer.from("demo:lab").toString("base64")
  ) {
    res.writeHead(401, { "WWW-Authenticate": 'Basic realm="SOAP Lab"' });
    res.end("Expected Basic authentication");
    return;
  }
  try {
    const { version, body } = readEnvelope(source);
    const legacy = version === "1.1";
    const mime = legacy ? "text/xml" : "application/soap+xml";
    const content = req.headers["content-type"] ?? "";
    if (
      req.method !== "POST" ||
      content.split(";")[0] !== mime ||
      (legacy
        ? req.headers.soapaction !== '"urn:Lookup"'
        : !content.includes('action="urn:Lookup"'))
    ) {
      res.writeHead(400);
      res.end("Check POST, Content-Type and SOAP action");
      return;
    }
    const lookup = child(body, "urn:tgam:lab", "Lookup");
    const id = child(lookup, "urn:tgam:lab", "id");
    if (!id) throw Error("Expected Lookup/id");
    const missing = id.textContent === "missing";
    const fault = legacy
      ? `<env:Fault><faultcode>env:Client</faultcode><faultstring>Unknown product</faultstring><faultactor>urn:store</faultactor><detail><id>missing</id></detail></env:Fault>`
      : `<env:Fault><env:Code><env:Value>env:Sender</env:Value><env:Subcode><env:Value xmlns:t="urn:tgam:lab">t:Unknown</env:Value></env:Subcode></env:Code><env:Reason><env:Text xml:lang="en">Unknown product</env:Text></env:Reason><env:Detail><id>missing</id></env:Detail></env:Fault>`;
    res.writeHead(missing && legacy ? 500 : 200, {
      "Content-Type": mime + "; charset=utf-8",
    });
    res.end(
      envelope(
        version,
        missing
          ? fault
          : `<Product xmlns="urn:tgam:lab" host="${host}">Book</Product>`,
      ),
    );
  } catch {
    res.writeHead(400, { "Content-Type": "text/plain" });
    res.end("Invalid SOAP envelope");
  }
}
