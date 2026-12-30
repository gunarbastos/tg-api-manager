//! Account-scoped portable backup. Rewrap records inside Rust without exporting vault keys.
use crate::{Result, storage::Vault};
use aes_gcm::{
    Aes256Gcm, Key, KeyInit, Nonce,
    aead::{Aead, Generate, Payload},
};
use rusqlite::params;
use serde_json::Value;
use std::io::{Read, Write};
const INVALID: &str = "Invalid backup, password, account or installation.";
const MAGIC: &[u8; 8] = b"TGAMDB01";
type Row = (String, String, String, i64, Value);
fn derive(password: &str, salt: &[u8]) -> Result<Aes256Gcm> {
    if password.chars().count() < 15 {
        return Err("Use at least 15 characters.".into());
    }
    let mut key = [0; 32];
    let params = argon2::Params::new(65536, 3, 1, None).map_err(|_| INVALID)?;
    let mut blocks = vec![argon2::Block::default(); 65536];
    argon2::Argon2::new(argon2::Algorithm::Argon2id, argon2::Version::V0x13, params)
        .hash_password_into_with_memory(password.as_bytes(), salt, &mut key, &mut blocks)
        .map_err(|_| INVALID)?;
    let result = Aes256Gcm::new_from_slice(&key).map_err(|_| INVALID)?;
    key.fill(0);
    Ok(result)
}
fn binding(url: &str, user: &str, n: u64) -> Vec<u8> {
    serde_json::json!(["TGAMDB01", url, user, n])
        .to_string()
        .into_bytes()
}
fn selected(categories: &Value, k: &str, r: &str) -> bool {
    let key = match (k, r) {
        ("history" | "body" | "example", _) => "history",
        ("oauth", _) => "oauth",
        ("state", "window") | ("draft", _) => "drafts",
        ("state", _) => "settings",
        ("binding" | "file" | "attachment", _) => "files",
        _ => "other",
    };
    categories[key] != false
}
pub fn write(
    v: &Vault<'_>,
    url: &str,
    password: &str,
    categories: &Value,
    mut out: impl Write,
) -> Result<()> {
    let salt = Key::<Aes256Gcm>::generate();
    let cipher = derive(password, &salt)?;
    let fail = "Cannot write backup.";
    out.write_all(MAGIC)
        .and_then(|_| out.write_all(&salt))
        .map_err(|_| fail)?;
    let mut stmt=v.db.prepare("SELECT workspace,kind,record,created FROM records WHERE server=? AND account=? AND kind NOT IN ('device','npm') AND NOT(kind='state' AND record='mcp') ORDER BY created").map_err(|_|fail)?;
    let mut rows = stmt.query(params![v.server, v.user]).map_err(|_| fail)?;
    for n in 0.. {
        let row: Option<Row> = loop {
            if let Some(r) = rows.next().map_err(|_| fail)? {
                let (w, k, id): (String, String, String) = (
                    r.get(0).map_err(|_| fail)?,
                    r.get(1).map_err(|_| fail)?,
                    r.get(2).map_err(|_| fail)?,
                );
                if !selected(categories, &k, &id) {
                    continue;
                }
                let value = v.get(&w, &k, &id)?;
                break Some((w, k, id, r.get(3).map_err(|_| fail)?, value));
            } else {
                break None;
            }
        };
        let bytes = serde_json::to_vec(&row).map_err(|_| fail)?;
        let nonce = Nonce::generate();
        let msg = cipher
            .encrypt(
                &nonce,
                Payload {
                    msg: &bytes,
                    aad: &binding(url, v.user, n),
                },
            )
            .map_err(|_| fail)?;
        if msg.len() > 128 * 1024 * 1024 {
            return Err("Backup record exceeds 128 MiB.".into());
        }
        out.write_all(&(msg.len() as u32).to_be_bytes())
            .and_then(|_| out.write_all(&nonce))
            .and_then(|_| out.write_all(&msg))
            .map_err(|_| fail)?;
        if row.is_none() {
            break;
        }
    }
    out.flush().map_err(|_| fail.into())
}
pub fn restore(
    v: &Vault<'_>,
    url: &str,
    password: &str,
    categories: &Value,
    mut input: impl Read,
) -> Result<()> {
    let mut header = [0; 40];
    input.read_exact(&mut header).map_err(|_| INVALID)?;
    if &header[..8] != MAGIC {
        return Err(INVALID.into());
    }
    let cipher = derive(password, &header[8..])?;
    let tx = v.db.unchecked_transaction().map_err(|_| INVALID)?;
    for n in 0.. {
        let mut frame = [0; 16];
        input.read_exact(&mut frame).map_err(|_| INVALID)?;
        let len = u32::from_be_bytes(frame[..4].try_into().map_err(|_| INVALID)?) as usize;
        if !(16..=128 * 1024 * 1024).contains(&len) {
            return Err(INVALID.into());
        }
        let mut bytes = vec![0; len];
        input.read_exact(&mut bytes).map_err(|_| INVALID)?;
        let nonce = Nonce::try_from(&frame[4..]).map_err(|_| INVALID)?;
        let data = cipher
            .decrypt(
                &nonce,
                Payload {
                    msg: &bytes,
                    aad: &binding(url, v.user, n),
                },
            )
            .map_err(|_| INVALID)?;
        let Some((w, k, r, time, value)) =
            serde_json::from_slice::<Option<Row>>(&data).map_err(|_| INVALID)?
        else {
            if input.read(&mut [0]).map_err(|_| INVALID)? != 0 {
                return Err(INVALID.into());
            }
            return tx.commit().map_err(|_| INVALID.into());
        };
        if k == "state" && r == "mcp" {
            return Err(INVALID.into());
        }
        if !selected(categories, &k, &r) {
            continue;
        }
        v.put(&w, &k, &r, &value)?;
        tx.execute("UPDATE records SET created=? WHERE server=? AND account=? AND workspace=? AND kind=? AND record=?",params![time,v.server,v.user,w,k,r]).map_err(|_|INVALID)?;
    }
    unreachable!()
}
