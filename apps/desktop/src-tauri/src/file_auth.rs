// Complete signatures over local files only after the user selected them and
// confirmed the destination. Neither file bytes nor digests travel to TGAM.
use crate::{
    text,
    transport::{Cancel, Request},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use openssl::{
    hash::{Hasher, MessageDigest, hash},
    pkey::PKey,
    sign::Signer,
};
use serde_json::Value;
use std::{fmt::Write, sync::atomic::Ordering};

const FAILED: &str = "Could not sign the selected payload.";
fn hex(bytes: &[u8]) -> String {
    let mut output = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        write!(&mut output, "{byte:02x}").unwrap();
    }
    output
}
fn finish(plan: &Value, algorithm: MessageDigest, payload: &str) -> Result<String, String> {
    let value = |name| text(plan, name).replace(text(plan, "payload"), payload);
    let mut message = value("message");
    if matches!(text(plan, "mode"), "aws" | "digest") {
        message.push_str(&hex(
            &hash(algorithm, value("canonical").as_bytes()).map_err(|_| FAILED)?
        ));
    }
    if plan["mode"] == "digest" {
        return Ok(hex(
            &hash(algorithm, message.as_bytes()).map_err(|_| FAILED)?
        ));
    }
    let raw = STANDARD.decode(text(plan, "key")).map_err(|_| FAILED)?;
    let key = PKey::hmac(&raw).map_err(|_| FAILED)?;
    let mut mac = Signer::new(algorithm, &key).map_err(|_| FAILED)?;
    mac.update(message.as_bytes()).map_err(|_| FAILED)?;
    let output = mac.sign_to_vec().map_err(|_| FAILED)?;
    Ok(if plan["mode"] == "aws" {
        hex(&output)
    } else {
        STANDARD.encode(output)
    })
}
pub fn sign(req: &mut Request, plan: &Value, cancel: &Cancel) -> Result<String, String> {
    let mode = text(plan, "mode");
    let marker = text(plan, "payload");
    let placeholder = text(plan, "signature");
    if marker.len() != 36
        || placeholder.len() != 36
        || !matches!(mode, "aws" | "digest" | "hawk" | "edgegrid")
    {
        return Err(FAILED.into());
    }
    let algorithm = match text(plan, "algorithm") {
        "sha256" => MessageDigest::sha256(),
        "sha1" => MessageDigest::sha1(),
        "md5" => MessageDigest::md5(),
        "sha512-256" => MessageDigest::from_name("sha512-256").ok_or(FAILED)?,
        _ => return Err(FAILED.into()),
    };
    let mut hasher = Hasher::new(algorithm).map_err(|_| FAILED)?;
    if mode == "hawk" {
        let content = text(plan, "content");
        hasher
            .update(format!("hawk.1.payload\n{content}\n").as_bytes())
            .map_err(|_| FAILED)?;
    }
    let mut job = req.job.as_ref().ok_or(FAILED)?.lock().unwrap();
    job.start()?;
    let mut remaining = plan["limit"].as_u64().unwrap_or(job.size).min(job.size);
    let empty = remaining == 0;
    let mut buf = [0; 65536];
    while remaining > 0 {
        if cancel.load(Ordering::Acquire) {
            return Err("Request cancelled.".into());
        }
        let limit = remaining.min(buf.len() as u64) as usize;
        let n = job.read(&mut buf[..limit])?;
        if n == 0 {
            return Err(FAILED.into());
        }
        hasher.update(&buf[..n]).map_err(|_| FAILED)?;
        remaining -= n as u64;
    }
    drop(job);
    if mode == "hawk" {
        hasher.update(b"\n").map_err(|_| FAILED)?;
    }
    let digest = hasher.finish().map_err(|_| FAILED)?;
    let payload = match mode {
        "edgegrid" if empty => String::new(),
        "edgegrid" | "hawk" => STANDARD.encode(digest),
        _ => hex(&digest),
    };
    let signature = finish(plan, algorithm, &payload)?;
    for (name, value) in &mut req.headers {
        if name.eq_ignore_ascii_case("authorization")
            || name.eq_ignore_ascii_case("x-amz-content-sha256")
        {
            *value = value
                .replace(marker, &payload)
                .replace(placeholder, &signature);
        }
    }
    if mode == "aws" {
        req.address = req.address.replace(
            &format!("X-Amz-Signature={placeholder}"),
            &format!("X-Amz-Signature={signature}"),
        );
    }
    Ok(signature)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn local_payload_signs_like_inline_bytes() {
        let payload = "c73ed938-b5a3-4341-9349-e6ddef27ca4a";
        let signature = "8bfc20e0-ec94-472a-ac53-be0c77f88747";
        let plan = json!({
          "mode":"aws","algorithm":"sha256",
          "key":"m7p8XntvlxE6jS1sIPDHIZkiZ2Nh0p3S9NMVJbVF9RA=",
          "payload":payload,"signature":signature,
          "canonical":format!("PUT\n/object\n\nhost:api.example\nx-amz-content-sha256:{payload}\nx-amz-date:20150830T123600Z\n\nhost;x-amz-content-sha256;x-amz-date\n{payload}"),
          "message":"AWS4-HMAC-SHA256\n20150830T123600Z\n20150830/us-east-1/s3/aws4_request\n"
        });
        let mut s = crate::Session::default();
        s.workspaces.insert("test".into());
        let input = json!({"item":{"request":{"mode":"Binary","payload":{"source":"File"}}},
          "transfer":{"id":"eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee","files":{"binary":{"name":"test","generated":"YWJj","size":3}}}});
        let prepared = json!({"payload":{"segments":[{"file":"binary"}]}});
        let job = crate::payload::prepare(&mut s, "test", &input, &prepared).unwrap();
        let mut req:Request=serde_json::from_value(json!({"address":"https://api.example/object","method":"PUT","verify":true,"body":"","headers":[["X-Amz-Content-Sha256",payload],["Authorization",signature]]})).unwrap();
        req.job = Some(job);
        sign(&mut req, &plan, &Cancel::default()).unwrap();
        assert_eq!(
            req.headers[0].1,
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert_eq!(
            req.headers[1].1,
            "669f8ff448052e806c969c2a88500793f86a9dc9ebfca272792b767d87342128"
        );
    }
}
