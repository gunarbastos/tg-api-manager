# SOAP on web and desktop

## Compose and send

Select **SOAP** when creating a collection. Existing collections use REST. Folders and requests keep the protocol of their collection, including when moved, copied or imported. Swagger UI and OpenAPI publication are REST features. Use **Docs** for internal notes, **SOAP** for the service contract and **WSDL Web** for public documentation. A version on a collection or folder supplies the initial value for new requests.

A new SOAP request starts with POST and an envelope. **Body** offers three views of the same document. **Full XML** includes the envelope and SOAP headers. **Body XML** keeps the surrounding source intact. **Form** edits elements and attributes, including optional and repeated fields from imported schemas. Removing an element, leaving it empty and setting `xsi:nil` produce different XML. Use Full XML for mixed content or malformed input.

Enter an unquoted **SOAP action**. TGAM generates these HTTP headers unless you override or suppress them in **Headers**.

| Version                                                                  | Content-Type                                                       | SOAPAction                               |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------ | ---------------------------------------- |
| [SOAP 1.1](https://www.w3.org/TR/2000/NOTE-SOAP-20000508/#_Toc478383528) | `text/xml; charset=utf-8`                                          | Quoted action, including `""` when blank |
| [SOAP 1.2](https://www.w3.org/TR/soap12-part2/#ActionFeature)            | `application/soap+xml; charset=utf-8` with `; action="…"` when set | Omitted by default                       |

Version changes update the empty starter envelope. For an edited envelope, **Update namespace** lets you apply the matching namespace explicitly. Inspect **Sent envelope** after sending to check substitutions and pre-request edits. TGAM sends malformed XML as written. Variables substitute text directly, so supply XML escaping where needed. Use `tgam.request.body.setRaw(xml)` to preserve SOAP mode in a script.

Saved XML and literal credentials are shared with workspace members. Use personal variable references for private values. Sent envelopes use the existing request trace masking. A masked value can also replace matching XML text. Saving an example can share the response. Review it before saving.

## Import and refresh

Use **Import** with a WSDL file and any referenced schemas to create a SOAP collection with a folder per port. In an existing SOAP collection, folder or request, use **From WSDL**. Paste XML, choose UTF-8 files or a directory, or enter a URL and optional Authorization header. The header is specific to that retrieval. Changing the URL clears it.

Only the browser, Desktop or Local Connector retrieves descriptions. Redirects are refused. If CORS or site policy blocks a URL, use Desktop, the Connector or files. To include another document, check the reference URL before adding it. No reference, policy URL or external entity is followed automatically. Import accepts up to 32 documents and 2 MiB. DTD and entity declarations are rejected.

Choose a service, port, operation and template. Review the endpoint, action and generated XML before applying. Inherited request credentials and scripts can apply to the new endpoint. TGAM handles WSDL 1.1 and 2.0 SOAP HTTP bindings. Document and RPC templates, including encoded RPC, may require edits for service-specific arrays, derived types and policy requirements. Inspect the operation warnings. **Validate XML** checks body elements against saved schemas locally. Validation is advisory.

The saved request contains operation metadata, selected schema declarations and a baseline. The original WSDL and retrieval credentials are discarded. To refresh several operations, open **From WSDL** on their collection or folder. Supply the updated documents, review conflicts and select operations. A local change to the URL, action, version or body preserves that entire field. A missing operation is removed only if selected for removal. The import history supports undo. On a single request **Replace URL and envelope** explicitly replaces the draft template.

## Publish WSDL Web

Open **WSDL Web** on a SOAP collection, folder or request. **Set up WSDL Web** proposes operations, endpoints, actions and inline XSD from the request and saved examples. Review the proposed fields, replace any TGAM variables in public endpoints and actions, then choose **Apply to drafts**. Review inferred types, namespaces, optional fields and repetition before saving. A sample cannot establish the complete schema.

Include the request and its parent folders and collection. The collection supplies the service name and target namespace. Set shared port, binding, endpoint, SOAP version and Try it out settings on a parent. A request can override those settings. Give each port its own binding name. Operations on a port share the same endpoint and SOAP version.

In **Messages**, use `{urn:shop}Lookup` for a qualified element or `{}Lookup` for an unqualified one. A bare name uses the service namespace. Leave output empty for a one-way operation. Enter one fault per line, such as `UnknownProduct {urn:shop}ProductFault`. Define the elements in **Schemas** with complete inline XSD. Publication generates WSDL 1.1 document/literal operations. Review RPC, encoded or multipart contracts before publishing.

**Preview WSDL Web** opens the collection and focuses the selected operation. Review warnings and inspect public examples. The WSDL contains selected XML bodies, including any credentials in those bodies, and uses the public copy when present. The authentication field is a public description. Try it out starts disabled. In TGAM, review the destination and send through the active execution host. The preview uses the public XML and headers entered there.

Export **WSDL** for the contract or **WSDL Web ZIP** for a standalone viewer. Extract the ZIP and open `index.html` offline. Try it out sends directly from that browser and requires network access and the service’s cross-origin permissions. Import `service.wsdl` to populate the WSDL Web fields, including published examples and Try it out settings in TGAM extensions.

## Message security and attachments

HTTP authentication, client certificates and routing use the usual execution host settings. **Authorization → Message security** controls WS-Security independently. Configure UsernameToken text or digest, timestamps, an XML security token such as a SAML assertion, RSA-SHA256 body signing, verification with a trusted PEM key and AES-256-GCM encryption or decryption with a 32-byte key. TGAM prepares messages on the API host even when Desktop handles HTTP. Use personal variable references for secrets. A pre-transmission script can read secured XML, including literal PasswordText tokens. TGAM substitutes opaque markers for recognized Vault and personal values and restores the markers after the script. Only run trusted scripts.

The SOAP tab can generate WS-Addressing headers. Policy assertions are hints. Configure the policy explicitly or supply header XML directly. For WS-Trust and WS-SecureConversation, send the service's token request separately or from a pre-request script and pass the resulting token XML to the request. For a single issued token, put `{{issuedToken}}` in **Security token XML** and use this pre-request script. The saved request defines the STS endpoint, SOAP action and credentials. Its scripts are skipped. This handles a single issued assertion or context token. Proof-key derivation, session renewal and cancellation require service-specific scripting.

```js
tgam.local.set("issuedToken", await tgam.xml.issueToken("Issue token"));
```

For SwA or MTOM, attach files and set their Content-ID and media type. Use a matching `cid:` URI in the envelope, for example `<xop:Include xmlns:xop="http://www.w3.org/2004/08/xop/include" href="cid:file"/>`. Attachments are stored with the request. Keep the generated Content-Type for the generated MIME boundary. TGAM Native JSON preserves the definition. Raw XML exports cannot reproduce schema metadata, attachment bindings or security settings.

## Test both execution hosts

Use a fresh [development stack](development.md) with the multi-user fixture. Run `npm run build:api` and `npm run desktop:echo` in the task worktree for desktop. Sign in as Alice in the browser and in Desktop connected to the same web URL. Open **Shared Workspace → SOAP Lab**. Repeat the checks on each host, using copies for edits.

1. Send **SOAP lookup**. Expect HTTP 200 and a Product with `host="server"` on web or `host="desktop"` on Linux. Check **Sent envelope** for ID 42, **Sent request** for the action and X-Lab header, and **Results** for the passing test.
2. Send **SOAP Basic**. Expect HTTP 200. Override with **No Auth** and expect HTTP 401 without a SOAP Fault. Authorization is masked in the trace.
3. Send **SOAP malformed**. Expect HTTP 400, a plain error response and the original broken XML in **Sent envelope**.
4. Send **SOAP client fault** and **SOAP fault on 200**. Expect HTTP 500 and 200 respectively. Both show **SOAP Fault** with the reason `Unknown product` and detail XML. The latter includes the subcode `t:Unknown`. HTTP status remains independent of the SOAP test.
5. Open **From WSDL**. On Desktop use `http://127.0.0.1:PORT/soap?wsdl` with the task's desktop echo port. In a browser use the same locally saved WSDL file. Choose Products, SOAP12 and Lookup. Enter `42` in the id element, validate, save, reopen and send. Repeat with SOAP11 and `missing`. Try an unclosed tag and a DOCTYPE. Neither failed import should replace the draft.
6. In a copy of the lookup request, use this post-response test. Send normally, then with ID `missing`, then to an unused loopback port allowed by the execution host. Expect success, a fault reason, then a transport failure. An outbound policy rejection can occur before transport. Restore the original address afterward.

```js
tgam.test("Lookup", () => {
  tgam.assert(!tgam.error, tgam.error?.message ?? "Transport failed");
  const { fault } = tgam.xml.soap(tgam.response.body);
  tgam.assert(!fault, fault?.reason ?? "SOAP Fault");
});
```

The helper throws on malformed or unsupported XML. For large responses, check the preview flags and use the original download if the preview is incomplete.
