// Disposable XML worker. Keys are read from stdin, never argv. Schema
// compilation runs only on the supplied declarations, without a URI loader.
use bergshamra::{DsigContext, EncContext, KeysManager, VerifyResult, keys::loader};
use std::io::{self, Read};
#[path = "../schema.rs"]
mod schema;
fn process(input: &str) -> super::Result<String> {
    let mut parts = input.split('\0');
    let action = parts.next().ok_or("Missing operation")?;
    let xml = parts.next().ok_or("Missing XML")?;
    if xml.contains("<!DOCTYPE") || xml.contains("<!ENTITY") {
        return Err("Invalid XML".into());
    }
    if action == "envelope" {
        let mut doc = bergshamra::xml::uppsala::parse(xml)?;
        let root = doc.document_element().ok_or("No envelope")?;
        let envelope = doc.element(root).ok_or("No envelope")?;
        let ns = envelope.name.namespace_uri.clone();
        let body = doc
            .children(root)
            .into_iter()
            .find(|id| {
                doc.element(*id)
                    .is_some_and(|e| e.name.local_name == "Body" && e.name.namespace_uri == ns)
            })
            .ok_or("No body")?;
        let input = parts.collect::<Vec<_>>().join("\0");
        let mut inherited = std::collections::BTreeMap::new();
        for node in [root, body] {
            for (prefix, uri) in &doc
                .element(node)
                .ok_or("Not an element")?
                .namespace_declarations
            {
                inherited.insert(prefix.to_string(), uri.to_string());
            }
        }
        let mut diagnostics = Vec::new();
        for child in doc.children(body) {
            let Some(element) = doc.element(child) else {
                continue;
            };
            if element.name.local_name == "Fault" && element.name.namespace_uri == ns {
                continue;
            }
            let declared = element
                .namespace_declarations
                .iter()
                .map(|(name, _)| name.to_string())
                .collect::<Vec<_>>();
            for (prefix, uri) in &inherited {
                if !declared.contains(prefix) {
                    doc.declare_namespace(child, Some(prefix), uri.clone());
                }
            }
            let part = doc.node_to_xml(child);
            let output = process(&format!("validate\0{part}\0{input}"))?;
            if !output.is_empty() {
                diagnostics.push(output);
            }
        }
        return Ok(diagnostics.join("\n"));
    }
    if action == "validate" {
        return schema::validate(xml, parts);
    }
    let material = parts.next().ok_or("Missing key")?;
    let mut manager = KeysManager::new();
    if action == "encrypt" || action == "decrypt" {
        let key = loader::load_aes_key(material.as_bytes())?;
        manager.add_key(key);
        let ctx = EncContext::new(manager).with_disable_cipher_reference(true);
        if action == "decrypt" {
            return Ok(bergshamra::decrypt(&ctx, xml)?);
        }
        let template = r#"<xenc:EncryptedData xmlns:xenc="http://www.w3.org/2001/04/xmlenc#" Type="http://www.w3.org/2001/04/xmlenc#Content"><xenc:EncryptionMethod Algorithm="http://www.w3.org/2009/xmlenc11#aes256-gcm"/><xenc:CipherData><xenc:CipherValue/></xenc:CipherData></xenc:EncryptedData>"#;
        return Ok(bergshamra::encrypt(&ctx, template, xml.as_bytes())?);
    }
    let doc = bergshamra::xml::uppsala::parse(xml)?;
    let root = doc.document_element().ok_or("Missing Envelope")?;
    let envelope = doc.element(root).ok_or("Missing Envelope")?;
    let ns = envelope.name.namespace_uri.as_deref();
    if envelope.name.local_name != "Envelope"
        || !matches!(
            ns,
            Some(
                "http://schemas.xmlsoap.org/soap/envelope/"
                    | "http://www.w3.org/2003/05/soap-envelope"
            )
        )
    {
        return Err("Expected SOAP Envelope".into());
    }
    let elements = |name: &str| {
        doc.children(root)
            .into_iter()
            .filter(|id| {
                doc.element(*id).is_some_and(|e| {
                    e.name.namespace_uri.as_deref() == ns && e.name.local_name == name
                })
            })
            .collect::<Vec<_>>()
    };
    let (bodies, headers) = (elements("Body"), elements("Header"));
    let ([body], [header]) = (bodies.as_slice(), headers.as_slice()) else {
        return Err("Expected one SOAP Body and Header".into());
    };
    let body = *body;
    let header = *header;
    for id in doc.descendants(root) {
        if let Some(element) = doc.element(id) {
            if matches!(
                element.name.local_name.as_ref(),
                "RetrievalMethod" | "KeyInfoReference" | "CipherReference"
            ) || element.attributes.iter().any(|a| {
                a.name.local_name == "URI" && !a.value.is_empty() && !a.value.starts_with('#')
            }) {
                return Err("Only in-document XML references are supported".into());
            }
            if element.name.local_name == "Transform"
                && !matches!(
                    element.get_attribute("Algorithm"),
                    Some(
                        "http://www.w3.org/2001/10/xml-exc-c14n#"
                            | "http://www.w3.org/TR/2001/REC-xml-c14n-20010315"
                            | "http://www.w3.org/2006/12/xml-c14n11"
                    )
                )
            {
                return Err("Unsupported SOAP signature transform".into());
            }
        }
    }
    manager.add_key(loader::load_pem_auto(material.as_bytes(), None)?);
    let mut ctx = DsigContext::new(manager);
    ctx.add_id_attr("Id");
    match action {
        "sign" => Ok(bergshamra::sign(&ctx, xml)?),
        "verify" => {
            // XMLDSig's generic enveloped-signature position rule does not
            // describe WS-Security. Enforce the SOAP positions on the very
            // same verified tree and require a digest of the actual Body.
            let ctx = ctx.with_strict_verification(false);
            match bergshamra::dsig::verify::verify_document(&ctx, &doc)? {
                VerifyResult::Valid {
                    signature_node,
                    references,
                    ..
                } if doc.descendants(header).contains(&signature_node)
                    && references.iter().all(|r| r.digest_verified)
                    && references.iter().any(|r| r.resolved_node == Some(body)) =>
                {
                    Ok("Signature verified".to_owned())
                }
                _ => Err("Expected a verified SOAP Body".into()),
            }
        }
        _ => Err("Unknown operation".into()),
    }
}

pub fn run() {
    let mut input = String::new();
    if io::stdin().take(5 << 20).read_to_string(&mut input).is_ok()
        && input.len() < 5 << 20
        && let Ok(out) = process(&input)
    {
        print!("{out}");
        return;
    }
    std::process::exit(1);
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validates_only_supplied_schemas() {
        let schema = r#"<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema"><xs:element name="value" type="xs:int"/></xs:schema>"#;
        let check =
            |value| process(&format!("validate\0<value>{value}</value>\0{schema}")).unwrap();
        assert!(check("3").is_empty());
        assert!(!check("invalid").is_empty());
    }
    #[test]
    fn encrypted_content_round_trip() {
        let key = "0123456789abcdef0123456789abcdef";
        let encrypted = process(&format!("encrypt\0<value>3</value>\0{key}")).unwrap();
        assert!(!encrypted.contains("<value>"));
        let decrypted = process(&format!("decrypt\0{encrypted}\0{key}")).unwrap();
        assert!(decrypted.contains("<value>3</value>"));
    }
}
