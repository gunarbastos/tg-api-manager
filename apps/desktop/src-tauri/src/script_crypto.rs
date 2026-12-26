// A stateless, data-only adapter. No file references or credential lookup.
// Personal keys are handled by the owner's encrypted store separately.
use base64::{Engine, engine::general_purpose::STANDARD};
use openssl::{
    bn::BigNum,
    ecdsa::EcdsaSig,
    encrypt::{Decrypter, Encrypter},
    hash::MessageDigest,
    pkey::{Id, PKey},
    rand::rand_bytes,
    rsa::Padding,
    sign::{RsaPssSaltlen, Signer, Verifier},
    symm::{Cipher, Crypter, Mode},
};
use serde_json::{Value, json};
type Error = Box<dyn std::error::Error>;
type Result<T> = std::result::Result<T, Error>;

pub fn operate(payload: &Value) -> std::result::Result<Value, String> {
    operation(payload).map_err(|_| {
        "Cryptographic operation failed. Check key, format, algorithm, IV and tag.".into()
    })
}

fn operation(p: &Value) -> Result<Value> {
    let read = |key: &str| STANDARD.decode(p[key].as_str().unwrap_or(""));
    let algorithm = p["algorithm"]
        .as_str()
        .unwrap_or("AES-GCM")
        .to_ascii_uppercase();
    let alg = algorithm.as_str();
    let op = p["action"].as_str().ok_or("Missing operation")?;
    let data = read("data")?;
    let key = read("key")?;
    let hash = MessageDigest::from_name(p["hash"].as_str().unwrap_or(if alg.ends_with("512") {
        "sha512"
    } else if alg.ends_with("384") {
        "sha384"
    } else {
        "sha256"
    }))
    .ok_or("Invalid hash")?;
    let result = |data: Vec<u8>| -> Result<Value> { Ok(json!({"data":STANDARD.encode(data)})) };
    if matches!(op, "encrypt" | "decrypt") {
        let enc = op == "encrypt";
        if alg == "RSA-OAEP" {
            let label = read("aad")?;
            if enc {
                let public = PKey::public_key_from_pem(&key)?;
                let mut rsa = Encrypter::new(&public)?;
                rsa.set_rsa_padding(Padding::PKCS1_OAEP)?;
                rsa.set_rsa_oaep_md(hash)?;
                rsa.set_rsa_mgf1_md(hash)?;
                if !label.is_empty() {
                    rsa.set_rsa_oaep_label(&label)?;
                }
                let mut out = vec![0; rsa.encrypt_len(&data)?];
                let len = rsa.encrypt(&data, &mut out)?;
                out.truncate(len);
                return result(out);
            }
            let private = PKey::private_key_from_pem_passphrase(&key, b"")?;
            let mut rsa = Decrypter::new(&private)?;
            rsa.set_rsa_padding(Padding::PKCS1_OAEP)?;
            rsa.set_rsa_oaep_md(hash)?;
            rsa.set_rsa_mgf1_md(hash)?;
            if !label.is_empty() {
                rsa.set_rsa_oaep_label(&label)?;
            }
            let mut out = vec![0; rsa.decrypt_len(&data)?];
            let len = rsa.decrypt(&data, &mut out)?;
            out.truncate(len);
            return result(out);
        }
        let cipher = match (alg, key.len()) {
            ("AES-GCM", 16) => Cipher::aes_128_gcm(),
            ("AES-GCM", 24) => Cipher::aes_192_gcm(),
            ("AES-GCM", 32) => Cipher::aes_256_gcm(),
            ("AES-CBC", 16) => Cipher::aes_128_cbc(),
            ("AES-CBC", 24) => Cipher::aes_192_cbc(),
            ("AES-CBC", 32) => Cipher::aes_256_cbc(),
            ("AES-CTR", 16) => Cipher::aes_128_ctr(),
            ("AES-CTR", 24) => Cipher::aes_192_ctr(),
            ("AES-CTR", 32) => Cipher::aes_256_ctr(),
            _ => return Err("Invalid cipher".into()),
        };
        let gcm = alg == "AES-GCM";
        let mut iv = read("iv")?;
        if enc && p.get("iv").is_none() {
            iv.resize(if gcm { 12 } else { 16 }, 0);
            rand_bytes(&mut iv)?;
        }
        if iv.is_empty() || (!gcm && iv.len() != 16) {
            return Err("Invalid IV".into());
        }
        let mut c = Crypter::new(
            cipher,
            if enc { Mode::Encrypt } else { Mode::Decrypt },
            &key,
            Some(&iv),
        )?;
        if gcm {
            if !enc {
                let tag = read("tag")?;
                if tag.len() != 16 {
                    return Err("Invalid tag".into());
                }
                c.set_tag(&tag)?;
            }
            c.aad_update(&read("aad")?)?;
        }
        if alg == "AES-CBC" && p["padding"] == false {
            c.pad(false);
        }
        let mut out = vec![0; data.len() + cipher.block_size()];
        let n = c.update(&data, &mut out)?;
        let total = n + c.finalize(&mut out[n..])?;
        out.truncate(total);
        let mut value = result(out)?;
        if enc {
            value["iv"] = json!(STANDARD.encode(iv));
            if gcm {
                let mut tag = [0; 16];
                c.get_tag(&mut tag)?;
                value["tag"] = json!(STANDARD.encode(tag));
            }
        }
        return Ok(value);
    }
    if !matches!(op, "sign" | "verify") {
        return Err("Invalid operation".into());
    }
    if matches!(alg, "HS256" | "HS384" | "HS512") {
        let key = PKey::hmac(&key)?;
        let mut signer = Signer::new(hash, &key)?;
        signer.update(&data)?;
        let mac = signer.sign_to_vec()?;
        if op == "verify" {
            let signature = read("signature")?;
            return Ok(json!(
                signature.len() == mac.len() && openssl::memcmp::eq(&signature, &mac)
            ));
        }
        return result(mac);
    }
    let ed = alg == "EDDSA";
    let pss = matches!(alg, "RSA-PSS" | "PS256" | "PS384" | "PS512");
    let ec = matches!(alg, "ECDSA" | "ES256" | "ES384" | "ES512");
    let raw = ec && p["signatureFormat"] == "ieee-p1363";
    let check = |id: Id| match id {
        Id::EC => ec,
        Id::ED25519 | Id::ED448 => ed,
        Id::RSA => pss || matches!(alg, "RSA" | "RS256" | "RS384" | "RS512"),
        Id::RSA_PSS => pss,
        _ => false,
    };
    let salt = match p["saltLength"].as_i64() {
        Some(n) => RsaPssSaltlen::custom(n.try_into()?),
        None => RsaPssSaltlen::DIGEST_LENGTH,
    };
    if op == "sign" {
        let key = PKey::private_key_from_pem_passphrase(&key, b"")?;
        if !check(key.id()) {
            return Err("Key mismatch".into());
        }
        let mut signer = if ed {
            Signer::new_without_digest(&key)?
        } else {
            Signer::new(hash, &key)?
        };
        if pss {
            signer.set_rsa_padding(Padding::PKCS1_PSS)?;
            signer.set_rsa_pss_saltlen(salt)?;
        }
        let mut sig = signer.sign_oneshot_to_vec(&data)?;
        if raw {
            let value = EcdsaSig::from_der(&sig)?;
            let n = key.bits().div_ceil(8) as i32;
            sig = value.r().to_vec_padded(n)?;
            sig.extend(value.s().to_vec_padded(n)?);
        }
        return result(sig);
    }
    let key = PKey::public_key_from_pem(&key)?;
    if !check(key.id()) {
        return Err("Key mismatch".into());
    }
    let mut verifier = if ed {
        Verifier::new_without_digest(&key)?
    } else {
        Verifier::new(hash, &key)?
    };
    if pss {
        verifier.set_rsa_padding(Padding::PKCS1_PSS)?;
        verifier.set_rsa_pss_saltlen(salt)?;
    }
    let mut sig = read("signature")?;
    if raw {
        let n = key.bits().div_ceil(8) as usize;
        if sig.len() != 2 * n {
            return Ok(json!(false));
        }
        sig = EcdsaSig::from_private_components(
            BigNum::from_slice(&sig[..n])?,
            BigNum::from_slice(&sig[n..])?,
        )?
        .to_der()?;
    }
    Ok(json!(verifier.verify_oneshot(&sig, &data)?))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn gcm_round_trip_and_rejects_changed_tag() {
        let mut p = json!({"action":"encrypt","key":STANDARD.encode([0;16]),"iv":STANDARD.encode([0;12]),"data":STANDARD.encode([0;16])});
        let encrypted = operate(&p).unwrap();
        assert_eq!(encrypted["data"], "A4jazmC2o5LzKMK5cbL+eA==");
        p["action"] = json!("decrypt");
        p["data"] = encrypted["data"].clone();
        p["tag"] = encrypted["tag"].clone();
        assert_eq!(operate(&p).unwrap()["data"], STANDARD.encode([0; 16]));
        p["tag"] = json!(STANDARD.encode([0; 16]));
        assert!(operate(&p).is_err());
    }
}
