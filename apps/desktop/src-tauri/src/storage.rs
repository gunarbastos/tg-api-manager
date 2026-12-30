#[cfg(target_os = "macos")]
use crate::apple::Entry;
use aes_gcm::{
    Aes256Gcm, KeyInit, Nonce,
    aead::{Aead, Generate, Key, Payload},
};
#[cfg(not(target_os = "macos"))]
use keyring_core::Entry;
use keyring_core::Error;
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Value, json};
#[cfg(not(target_os = "macos"))]
use std::collections::HashMap;
use std::path::Path;

type Result<T> = std::result::Result<T, String>;
const STORAGE: &str = "Local data unavailable. Check disk space and permissions.";
pub const LOCKED: &str =
    "Secure storage unavailable. Sessions, history and drafts cannot be persisted.";
fn sql(_: rusqlite::Error) -> String {
    STORAGE.into()
}
pub fn id() -> String {
    Key::<Aes256Gcm>::generate()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}
pub struct Store {
    pub db: Connection,
    service: String,
    pub secure: bool,
}
impl Store {
    pub fn open(dir: &Path, service: String) -> Result<Self> {
        std::fs::create_dir_all(dir).map_err(|_| STORAGE)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))
                .map_err(|_| STORAGE)?;
        }
        let secure = Self::connect_keyring();
        Self::init(
            Connection::open(dir.join("desktop.sqlite")).map_err(sql)?,
            service,
            secure,
        )
    }
    fn connect_keyring() -> bool {
        #[cfg(target_os = "macos")]
        let secure = true; // Keychain access is checked on each operation.
        #[cfg(not(target_os = "macos"))]
        let secure = {
            #[cfg(target_os = "linux")]
            let provider = dbus_secret_service_keyring_store::Store::new();
            #[cfg(target_os = "windows")]
            let provider = windows_native_keyring_store::Store::new();
            let secure = provider.is_ok();
            if let Ok(store) = provider {
                keyring_core::set_default_store(store);
            }
            secure
        };
        secure
    }
    pub fn retry_key(&mut self, server: &str, user: &str) -> Result<Aes256Gcm> {
        if !self.secure {
            self.secure = Self::connect_keyring();
        }
        self.key(server, user)
    }
    pub(crate) fn init(db: Connection, service: String, secure: bool) -> Result<Self> {
        db.execute_batch(
            "PRAGMA foreign_keys=ON;
            CREATE TABLE IF NOT EXISTS servers(
              id TEXT PRIMARY KEY, name TEXT NOT NULL, url TEXT UNIQUE NOT NULL,
              remembered INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS prefs(key TEXT PRIMARY KEY, value TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS records(
              server TEXT REFERENCES servers ON DELETE CASCADE, account TEXT, workspace TEXT,
              kind TEXT, record TEXT, created INTEGER DEFAULT(unixepoch()), sealed BLOB NOT NULL,
              PRIMARY KEY(server,account,workspace,kind,record)
            );
            CREATE INDEX IF NOT EXISTS history_age ON records(server,account,kind,created);
CREATE TRIGGER IF NOT EXISTS expire_bodies AFTER DELETE ON records
 WHEN OLD.kind IN ('history','example') BEGIN
 DELETE FROM records WHERE server=OLD.server AND account=OLD.account AND workspace=OLD.workspace AND kind='body' AND substr(record,1,length(OLD.record)+1)=OLD.record||':';
 END;
            CREATE TRIGGER IF NOT EXISTS expire_summary AFTER DELETE ON records
            WHEN OLD.kind='history' BEGIN
              DELETE FROM records WHERE server=OLD.server AND account=OLD.account
                AND workspace=OLD.workspace AND kind='summary' AND record=OLD.record;
            END;",
        )
        .map_err(sql)?;
        Ok(Self {
            db,
            service,
            secure,
        })
    }
    pub fn pref(&self, k: &str) -> String {
        self.db
            .query_row("SELECT value FROM prefs WHERE key=?", [k], |row| row.get(0))
            .unwrap_or_default()
    }
    pub fn set_pref(&self, k: &str, value: &str) -> Result<()> {
        self.db
            .execute("INSERT OR REPLACE INTO prefs VALUES(?,?)", [k, value])
            .map_err(sql)?;
        Ok(())
    }
    pub fn servers(&self) -> Result<Vec<Value>> {
        let mut stmt = self
            .db
            .prepare("SELECT id,name,url FROM servers ORDER BY name COLLATE NOCASE")
            .map_err(sql)?;
        stmt.query_map([], |row| {
            let id: String = row.get(0)?;
            let name: String = row.get(1)?;
            let url: String = row.get(2)?;
            Ok(json!({"id":id,"name":name,"url":url}))
        })
        .map_err(sql)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(sql)
    }
    pub fn url(&self, server: &str) -> Result<String> {
        self.db
            .query_row("SELECT url FROM servers WHERE id=?", [server], |r| r.get(0))
            .map_err(|_| "Unknown installation.".into())
    }
    #[cfg(target_os = "macos")]
    fn entry(&self, slot: &str) -> Result<Entry> {
        Entry::new(&self.service, slot).map_err(|_| LOCKED.into())
    }
    #[cfg(not(target_os = "macos"))]
    fn entry(&self, slot: &str) -> Result<Entry> {
        if !self.secure {
            return Err(LOCKED.into());
        }
        let mut config = HashMap::new();
        if cfg!(windows) {
            config.insert("persistence", "Local");
        }
        Entry::new_with_modifiers(&self.service, slot, &config).map_err(|_| LOCKED.into())
    }
    pub fn session(&self, server: &str) -> Result<Option<String>> {
        if !self
            .db
            .query_row("SELECT remembered FROM servers WHERE id=?", [server], |r| {
                r.get::<_, bool>(0)
            })
            .map_err(sql)?
        {
            return Ok(None);
        }
        match self.entry(server)?.get_password() {
            Ok(v) => Ok(Some(v)),
            Err(Error::NoEntry) => Ok(None),
            Err(_) => Err(LOCKED.into()),
        }
    }
    pub fn remember(&self, server: &str, token: Option<&str>) -> Result<()> {
        let was = self
            .db
            .query_row("SELECT remembered FROM servers WHERE id=?", [server], |r| {
                r.get::<_, bool>(0)
            })
            .map_err(sql)?;
        self.db
            .execute("UPDATE servers SET remembered=0 WHERE id=?", [server])
            .map_err(sql)?;
        if let Some(v) = token {
            self.entry(server)?.set_password(v).map_err(|_| LOCKED)?;
            self.db
                .execute("UPDATE servers SET remembered=1 WHERE id=?", [server])
                .map_err(sql)?;
        } else if was {
            self.erase(server)?;
        }
        Ok(())
    }
    fn erase(&self, slot: &str) -> Result<()> {
        match self.entry(slot)?.delete_credential() {
            Ok(()) | Err(Error::NoEntry) => Ok(()),
            Err(_) => Err(LOCKED.into()),
        }
    }
    pub fn remove(&self, server: &str) -> Result<()> {
        let accounts = self
            .db
            .prepare("SELECT DISTINCT account FROM records WHERE server=?")
            .map_err(sql)?
            .query_map([server], |r| r.get::<_, String>(0))
            .map_err(sql)?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(sql)?;
        for account in accounts {
            self.erase(&format!("{server}-{account}"))?;
        }
        if self.secure {
            self.erase(server)?;
        } else if self.session(server).is_err() {
            return Err(LOCKED.into());
        }
        self.db
            .execute(
                "DELETE FROM prefs WHERE key=?",
                [format!("geometry-{server}")],
            )
            .map_err(sql)?;
        self.db
            .execute("DELETE FROM servers WHERE id=?", [server])
            .map_err(sql)?;
        Ok(())
    }
    pub fn key(&self, server: &str, user: &str) -> Result<Aes256Gcm> {
        let slot = self.entry(&format!("{server}-{user}"))?;
        let data = match slot.get_secret() {
            Ok(v) => v,
            Err(Error::NoEntry) => {
                let used = self
                    .db
                    .query_row(
                        "SELECT EXISTS(SELECT 1 FROM records WHERE server=? AND account=?)",
                        [server, user],
                        |r| r.get::<_, bool>(0),
                    )
                    .map_err(sql)?;
                if used {
                    return Err(
                        "Restore the original desktop key before opening local data.".into(),
                    );
                }
                let v = Key::<Aes256Gcm>::generate();
                slot.set_secret(&v).map_err(|_| LOCKED)?;
                v.to_vec()
            }
            Err(_) => return Err(LOCKED.into()),
        };
        Aes256Gcm::new_from_slice(&data).map_err(|_| LOCKED.into())
    }
}
pub struct Vault<'a> {
    pub server: &'a str,
    pub user: &'a str,
    pub key: &'a Aes256Gcm,
    pub db: &'a Connection,
}
impl Vault<'_> {
    fn aad(&self, w: &str, k: &str, r: &str) -> String {
        json!([self.server, self.user, w, k, r]).to_string()
    }
    pub fn put(&self, w: &str, k: &str, r: &str, v: &Value) -> Result<()> {
        let nonce = Nonce::generate();
        let mut sealed = nonce.to_vec();
        let payload = v.to_string();
        sealed.extend(
            self.key
                .encrypt(
                    &nonce,
                    Payload {
                        msg: payload.as_bytes(),
                        aad: self.aad(w, k, r).as_bytes(),
                    },
                )
                .map_err(|_| STORAGE)?,
        );
        self.db
            .execute(
                "INSERT OR REPLACE INTO records(server,account,workspace,kind,record,sealed,created)
             VALUES(?,?,?,?,?,?,CASE WHEN ?4='npm' THEN unixepoch('subsec') ELSE unixepoch() END)",
                params![self.server, self.user, w, k, r, sealed],
            )
            .map_err(sql)?;
        Ok(())
    }
    pub fn get(&self, w: &str, k: &str, r: &str) -> Result<Value> {
        let bytes:Option<Vec<u8>>=self.db.query_row(
          "SELECT sealed FROM records WHERE server=? AND account=? AND workspace=? AND kind=? AND record=?",
          [self.server,self.user,w,k,r],|row|row.get(0)
        ).optional().map_err(sql)?;
        let Some(data) = bytes else {
            return Ok(Value::Null);
        };
        let (nonce, msg) = data.split_at_checked(12).ok_or(STORAGE)?;
        let nonce = Nonce::try_from(nonce).map_err(|_| STORAGE)?;
        let plain = self
            .key
            .decrypt(
                &nonce,
                Payload {
                    msg,
                    aad: self.aad(w, k, r).as_bytes(),
                },
            )
            .map_err(|_| "Local record authentication failed.")?;
        serde_json::from_slice(&plain).map_err(|_| STORAGE.into())
    }
    pub fn package(&self, hash: &str) -> Result<Value> {
        let value = self.get("", "npm", hash)?;
        if !value.is_null() {
            self.db.execute(
                "UPDATE records SET created=unixepoch('subsec') WHERE server=? AND account=? AND kind='npm' AND record=?",
                [self.server,self.user,hash],
            ).map_err(sql)?;
        }
        Ok(value)
    }
    pub fn trim_packages(&self) -> Result<Value> {
        let limit = self
            .get("", "device", "budget")?
            .as_i64()
            .unwrap_or(64)
            .min(1024)
            << 20;
        let mut total = 0;
        let rows=self.db.prepare(
            "SELECT record,length(sealed) FROM records WHERE server=? AND account=? AND kind='npm' ORDER BY created DESC,rowid DESC",
        ).map_err(sql)?
            .query_map([self.server,self.user],|row|Ok((row.get::<_,String>(0)?,row.get::<_,i64>(1)?)))
            .map_err(sql)?.collect::<rusqlite::Result<Vec<_>>>().map_err(sql)?;
        for (key, n) in rows {
            if total + n <= limit {
                total += n;
            } else {
                self.db.execute("DELETE FROM records WHERE server=? AND account=? AND kind='npm' AND record=?",
                  [self.server,self.user,&key]).map_err(sql)?;
            }
        }
        Ok(json!(total))
    }
    pub fn prune_oauth(&self, w: &str, valid: impl Fn(&str) -> bool) -> Result<()> {
        let records=self.db.prepare("SELECT record FROM records WHERE server=? AND account=? AND workspace=? AND kind='oauth'").map_err(sql)?
           .query_map([self.server,self.user,w],|row|row.get::<_,String>(0)).map_err(sql)?.collect::<rusqlite::Result<Vec<_>>>().map_err(sql)?;
        for record in records {
            if !valid(&record) {
                self.db.execute("DELETE FROM records WHERE server=? AND account=? AND workspace=? AND kind='oauth' AND record=?",[self.server,self.user,w,&record]).map_err(sql)?;
            }
        }
        Ok(())
    }
    pub fn prune(&self, p: &Value) -> Result<()> {
        let limit =
            |name: &str, default: i64, max: i64| p[name].as_i64().unwrap_or(default).clamp(1, max);
        self.db
            .execute(
                "DELETE FROM records WHERE rowid IN (
               SELECT id FROM (
                 SELECT rowid AS id,created,row_number() OVER ordered AS n,
                        sum(length(sealed)+coalesce((SELECT sum(length(b.sealed)) FROM records b WHERE b.server=r.server AND b.account=r.account AND b.workspace=r.workspace AND b.kind='body' AND substr(b.record,1,length(r.record)+1)=r.record||':'),0)) OVER ordered AS size
 FROM records r WHERE server=? AND account=? AND kind IN ('history','example')
                 WINDOW ordered AS (ORDER BY created DESC,rowid DESC)
               ) WHERE n>? OR size>? OR created<unixepoch()-?
             )",
                params![
                    self.server,
                    self.user,
                    limit("entries", 1000, 100000),
                    limit("mb", 500, 100000) * 1048576,
                    limit("days", 30, 36500) * 86400
                ],
            )
            .map_err(sql)?;
        Ok(())
    }
    // Listing history must not decrypt hundreds of MiB of response bodies.
    fn summary(r: &str, v: &Value) -> Value {
        json!({"id":r,"mcp":v["mcp"],"method":v["item"]["request"]["method"],"name":v["item"]["name"],
               "time":v["time"],"status":v["result"]["status"],"cancelled":v["cancelled"]==true,"skipped":v["skipped"]==true,"executionFailed":v["executionFailed"]==true})
    }
    pub fn append(
        &self,
        w: &str,
        v: &Value,
        p: &Value,
        transfer: Option<&crate::payload::Shared>,
        example: Option<&str>,
    ) -> Result<()> {
        use base64::{Engine, engine::general_purpose::STANDARD};
        use std::io::{Read, Seek};
        let tx = self.db.unchecked_transaction().map_err(sql)?;
        let record = example.map(|e| format!("example-{e}")).unwrap_or_else(id);
        let mut entry = v.clone();
        if let Some(job) = transfer {
            let mut j = job.lock().unwrap();
            for dir in ["response", "request"] {
                let file = if dir == "request" {
                    if example.is_some() {
                        continue;
                    }
                    j.input.as_mut()
                } else {
                    j.output.as_mut()
                };
                if let Some(file) = file {
                    file.rewind().map_err(|_| STORAGE)?;
                    let mut chunk = vec![0; 1024 * 1024];
                    let mut i = 0;
                    loop {
                        let n = file.read(&mut chunk).map_err(|_| STORAGE)?;
                        if n == 0 {
                            break;
                        }
                        self.put(
                            w,
                            "body",
                            &format!("{record}:{dir}:{i}"),
                            &json!(STANDARD.encode(&chunk[..n])),
                        )?;
                        i += 1;
                    }
                    if example.is_none() {
                        entry["result"]["retained"][dir] = json!(record);
                    }
                }
            }
        }
        if example.is_some() {
            self.put(w, "example", &record, &json!(true))?;
        } else {
            self.put(w, "history", &record, &entry)?;
            self.put(w, "summary", &record, &Self::summary(&record, v))?;
        }
        self.prune(p)?;
        tx.commit().map_err(sql)
    }
    pub fn save_body(&self, w: &str, r: &str, dir: &str, file: &Path) -> Result<()> {
        use base64::{Engine, engine::general_purpose::STANDARD};
        use std::io::Write;
        if !matches!(dir, "request" | "response")
            || r.contains(':')
            || self
                .get(
                    w,
                    if r.starts_with("example-") {
                        "example"
                    } else {
                        "history"
                    },
                    r,
                )?
                .is_null()
        {
            return Err("Local attachment unavailable.".into());
        }
        let mut out = std::fs::File::create(file).map_err(|_| STORAGE)?;
        for i in 0.. {
            let value = self.get(w, "body", &format!("{r}:{dir}:{i}"))?;
            let Some(s) = value.as_str() else {
                break;
            };
            out.write_all(&STANDARD.decode(s).map_err(|_| STORAGE)?)
                .map_err(|_| STORAGE)?;
        }
        Ok(())
    }
    pub fn history(&self, w: &str) -> Result<Value> {
        let mut out = vec![];
        let mut stmt = self
            .db
            .prepare(
                "SELECT record FROM records WHERE server=? AND account=? AND workspace=?
             AND kind='history' ORDER BY created DESC,rowid DESC",
            )
            .map_err(sql)?;
        for row in stmt
            .query_map([self.server, self.user, w], |r| r.get::<_, String>(0))
            .map_err(sql)?
        {
            let r = row.map_err(sql)?;
            let summary = self.get(w, "summary", &r)?;
            out.push(if summary.is_null() {
                Self::summary(&r, &self.get(w, "history", &r)?)
            } else {
                summary
            });
        }
        Ok(Value::Array(out))
    }
    pub fn clear(&self, w: &str, r: &str) -> Result<()> {
        self.db
            .execute(
                "DELETE FROM records WHERE server=?1 AND account=?2 AND kind='history'
             AND (?3='' OR workspace=?3) AND (?4='' OR record=?4)",
                [self.server, self.user, w, r],
            )
            .map_err(sql)?;
        Ok(())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn history_keeps_execution_and_http_outcomes_separate() {
        let failed = Vault::summary(
            "1",
            &json!({"result":{"status":200}, "executionFailed":true,"failure":"private"}),
        );
        assert_eq!(failed["status"], 200);
        assert_eq!(failed["executionFailed"], true);
        assert!(failed.get("failure").is_none());
        let cancelled = Vault::summary("2", &json!({"cancelled":true}));
        assert_eq!(cancelled["cancelled"], true);
        assert!(cancelled["status"].is_null());
        let old = Vault::summary("3", &json!({"result":{"status":404}}));
        assert_eq!(old["cancelled"], false);
        assert_eq!(old["executionFailed"], false);
        assert_eq!(old["skipped"], false);
        let skipped = Vault::summary("4", &json!({"skipped":true}));
        assert_eq!(skipped["skipped"], true);
        assert_eq!(skipped["executionFailed"], false);
    }
    #[test]
    fn encrypted_records_are_bound_and_retention_excludes_drafts() {
        let store =
            Store::init(Connection::open_in_memory().unwrap(), "test".into(), false).unwrap();
        store
            .db
            .execute(
                "INSERT INTO servers VALUES('s','test','https://test',0)",
                [],
            )
            .unwrap();
        let key = Aes256Gcm::new(&Key::<Aes256Gcm>::generate());
        let v = Vault {
            server: "s",
            user: "alice",
            key: &key,
            db: &store.db,
        };
        for k in ["history", "draft", "oauth"] {
            for r in ["1", "2"] {
                v.put("w", k, r, &json!("secret")).unwrap();
            }
        }
        v.put("", "npm", "hash", &json!("verified")).unwrap();
        assert_eq!(v.package("hash").unwrap(), "verified");
        assert!(v.trim_packages().unwrap().as_u64().unwrap() > 8);
        v.put("", "device", "budget", &json!(0)).unwrap();
        assert_eq!(v.trim_packages().unwrap(), 0);
        assert!(v.package("hash").unwrap().is_null());
        let mut bytes = Vec::new();
        let password = "correct horse battery staple";
        crate::backup::write(
            &v,
            "https://test",
            password,
            &serde_json::Value::Null,
            &mut bytes,
        )
        .unwrap();
        v.put("w", "draft", "1", &json!("new")).unwrap();
        assert!(
            crate::backup::restore(
                &v,
                "https://test",
                password,
                &serde_json::Value::Null,
                &bytes[..bytes.len() - 1]
            )
            .is_err()
        );
        assert_eq!(v.get("w", "draft", "1").unwrap(), "new");
        crate::backup::restore(
            &v,
            "https://test",
            password,
            &json!({"drafts":false}),
            &bytes[..],
        )
        .unwrap();
        assert_eq!(v.get("w", "draft", "1").unwrap(), "new");

        crate::backup::restore(
            &v,
            "https://test",
            password,
            &serde_json::Value::Null,
            &bytes[..],
        )
        .unwrap();
        v.prune(&json!({"entries":1})).unwrap();
        assert_eq!(v.history("w").unwrap().as_array().unwrap().len(), 1);
        assert_eq!(v.get("w", "draft", "1").unwrap(), "secret");
        let job = crate::payload::preview(&json!({"body":""})).unwrap();
        {
            let mut transfer = job.lock().unwrap();
            transfer.start().unwrap();
            transfer.receive(&[0, 255, 1], 3).unwrap();
        }
        v.append(
            "w",
            &Value::Null,
            &json!({"entries":1}),
            Some(&job),
            Some("sample"),
        )
        .unwrap();
        assert_eq!(
            v.get("w", "body", "example-sample:response:0").unwrap(),
            "AP8B"
        );
        v.append(
            "w",
            &json!({"result":{"status":200}}),
            &json!({"entries":1}),
            Some(&job),
            None,
        )
        .unwrap();
        assert!(
            v.get("w", "body", "example-sample:response:0")
                .unwrap()
                .is_null()
        );
        v.prune_oauth("w", |r| r == "1").unwrap();
        assert_eq!(v.get("w", "oauth", "1").unwrap(), "secret");
        assert!(v.get("w", "oauth", "2").unwrap().is_null());
        assert!(
            Vault { user: "bob", ..v }
                .get("w", "oauth", "1")
                .unwrap()
                .is_null()
        );
        store
            .db
            .execute("UPDATE records SET workspace='other'", [])
            .unwrap();
        assert!(v.get("other", "draft", "1").is_err());
        assert!(store.key("s", "alice").is_err());
    }
}
