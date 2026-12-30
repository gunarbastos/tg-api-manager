use crate::{EXPIRED, Result, Session, State, Vault, database, payload, storage, text};
use serde_json::{Value, json};

fn effective(mut p: Value, env: &str) -> Value {
    for scope in ["*", env] {
        for key in [
            "database",
            "host",
            "port",
            "username",
            "password",
            "bypass",
            "certificate",
            "key",
        ] {
            let v = &p["overrides"][scope][key];
            if v.as_str().is_some_and(|s| !s.is_empty()) {
                p[key] = v.clone();
            }
        }
    }
    p
}
// Never silently rebind local credentials to a changed remote destination.
// A more restrictive access setting takes effect with the Send snapshot.
fn current(profile: &Value, snapshot: &Value, env: &str) -> Result<Value> {
    let mut p = effective(profile.clone(), env);
    if profile["shared"] != true {
        return Ok(p);
    }
    let remote = snapshot
        .as_array()
        .and_then(|rows| rows.iter().find(|r| r["name"] == profile["name"]))
        .ok_or("Shared connection unavailable.")?;
    let mut refreshed = profile.clone();
    for key in ["driver", "host", "port", "database", "bypass"] {
        if key != "database" || profile["driver"] != "SQLite" {
            refreshed[key] = remote[key].clone();
        }
    }
    let latest = effective(refreshed, env);
    if ["driver", "host", "port", "database", "bypass"]
        .iter()
        .any(|key| text(&latest, key) != text(&p, key))
    {
        return Err("Workspace definition changed. Review and save to apply it locally.".into());
    }
    if remote["access"] != "write" {
        p["access"] = json!("read");
    }
    Ok(p)
}
fn vault<'a>(db: &'a rusqlite::Connection, s: &'a Session, w: &str) -> Result<Vault<'a>> {
    if !s.workspaces.contains(w) {
        return Err(EXPIRED.into());
    }
    Ok(Vault {
        db,
        server: &s.server,
        user: &s.user,
        key: s.key.as_ref().ok_or(storage::LOCKED)?,
    })
}
pub fn host(
    state: &State,
    label: &str,
    w: &str,
    op: &str,
    data: &Value,
    bindings: &Value,
    asking: &std::sync::atomic::AtomicBool,
) -> Result<Value> {
    let lock = state.lock().unwrap();
    let s = lock.windows.get(label).ok_or(EXPIRED)?;
    if op == "attachment" {
        return payload::read_attachment(s, w, data, bindings);
    }
    let list = vault(&lock.store.db, s, w)?.get(w, "connection", "profiles")?;
    let profile = list
        .as_array()
        .and_then(|items| items.iter().find(|p| p["name"] == data["name"]))
        .ok_or("Unknown local database connection.")?;
    let mut p = current(
        profile,
        &bindings["connections"],
        text(bindings, "environment"),
    )?;
    if p["driver"] == "SQLite" {
        picked(&vault(&lock.store.db, s, w)?, w, &mut p, "database")?;
    }
    let policy = profile["scripts"].as_str().unwrap_or("ask");
    if policy == "never" {
        return Err("Script access disabled for this connection.".into());
    }
    let revision = bindings["revision"]
        .as_str()
        .ok_or("Missing script revision.")?;
    let approval = format!(
        "db-grant:{}:{}:{}",
        text(profile, "name"),
        text(profile, "grantsId"),
        revision
    );
    let allowed =
        policy == "workspace" || vault(&lock.store.db, s, w)?.get(w, "device", &approval)? == true;
    let identity = (s.user.clone(), s.server.clone());
    drop(lock);
    if !allowed {
        if policy != "ask" {
            return Err("This script revision has no database approval.".into());
        }
        use rfd::{MessageButtons, MessageDialog, MessageDialogResult};
        use std::sync::atomic::Ordering;
        asking.store(true, Ordering::Release);
        let choice = MessageDialog::new()
            .set_title("TGAM · Script access")
            .set_description(format!(
                "Allow {} to query {} ({})?\nRevision {}",
                text(bindings, "title"),
                text(profile, "name"),
                text(profile, "access"),
                &revision[..12]
            ))
            .set_buttons(MessageButtons::YesNoCancelCustom(
                "Allow once".into(),
                "Remember revision".into(),
                "Deny".into(),
            ))
            .show();
        asking.store(false, Ordering::Release);
        let lock = state.lock().unwrap();
        let s = lock
            .windows
            .get(label)
            .filter(|s| s.user == identity.0 && s.server == identity.1)
            .ok_or(EXPIRED)?;
        let store = vault(&lock.store.db, s, w)?;
        if store.get(w, "connection", "profiles")? != list {
            return Err("Connection changed. Run again.".into());
        }
        match choice {
            MessageDialogResult::Custom(v) if v == "Remember revision" => {
                store.put(w, "device", &approval, &json!(true))?
            }
            MessageDialogResult::Custom(v) if v == "Allow once" => {}
            _ => return Err("Database access denied.".into()),
        }
    }
    database::query(
        &p,
        text(data, "sql"),
        data["params"].as_array().ok_or("Expected parameters.")?,
    )
}
pub fn action(state: &State, label: &str, data: &Value) -> Result<Value> {
    let lock = state.lock().unwrap();
    let s = lock.windows.get(label).ok_or(EXPIRED)?;
    let w = text(data, "workspace");
    if s.user != data["user"] || s.server != data["server"] {
        return Err(EXPIRED.into());
    }
    let vault = vault(&lock.store.db, s, w)?;
    let v = &data["value"];
    match text(v, "op") {
        "pick" => {
            let field = text(v, "field");
            if !matches!(field, "database" | "certificate" | "key") {
                return Err(EXPIRED.into());
            }
            drop(lock);
            let Some(file) = rfd::FileDialog::new().pick_file() else {
                return Ok(Value::Null);
            };
            let lock = state.lock().unwrap();
            let session = lock.windows.get(label).ok_or(EXPIRED)?;
            if session.user != data["user"] || session.server != data["server"] {
                return Err(EXPIRED.into());
            }
            let token = format!(
                "{}:{}",
                crate::id(),
                file.file_name().unwrap_or_default().to_string_lossy()
            );
            self::vault(&lock.store.db, session, w)?.put(
                w,
                "connection-file",
                &token,
                &json!({"field":field,"path":file}),
            )?;
            Ok(json!(token))
        }
        "list" => vault.get(w, "connection", "profiles"),
        "save" => {
            vault.put(w, "connection", "profiles", &v["profiles"])?;
            Ok(Value::Null)
        }
        "test" => {
            let mut p = effective(v["profile"].clone(), text(v, "environment"));
            if p["driver"] == "SQLite" {
                picked(&vault, w, &mut p, "database")?;
            }
            drop(lock);
            let sql = match text(&p, "driver") {
                "Oracle" => "SELECT 1 FROM DUAL",
                "Firebird" => "SELECT 1 FROM RDB$DATABASE",
                _ => "SELECT 1",
            };
            database::query(&p, sql, &[])?;
            Ok(json!(true))
        }
        _ => Err("Unknown connection action.".into()),
    }
}

fn picked(vault: &Vault<'_>, w: &str, p: &mut Value, field: &str) -> Result<()> {
    let token = text(p, field);
    let data = vault.get(w, "connection-file", token)?;
    if data["field"] != field || text(&data, "path").is_empty() {
        return Err("Choose a local file for this profile.".into());
    }
    p[field] = data["path"].clone();
    Ok(())
}
pub struct Routing {
    proxy: Option<Value>,
    certificate: Option<Value>,
    origin: String,
}
fn variable(input: &str) -> Option<&str> {
    input.strip_prefix("{{")?.strip_suffix("}}").map(str::trim)
}
pub fn proxy_keys(state: &State, label: &str, w: &str, body: &Value) -> Result<Value> {
    let proxy = text(&body["item"]["settings"]["routing"], "proxy");
    if proxy.is_empty() {
        return Ok(json!([]));
    }
    let lock = state.lock().unwrap();
    let s = lock.windows.get(label).ok_or(EXPIRED)?;
    let list = vault(&lock.store.db, s, w)?.get(w, "connection", "profiles")?;
    let profile = list
        .as_array()
        .and_then(|items| items.iter().find(|p| p["name"] == proxy))
        .ok_or("Unknown proxy profile.")?;
    let profile = current(
        profile,
        &body["transfer"]["connections"],
        text(body, "environment"),
    )?;
    Ok(json!(
        ["username", "password"]
            .iter()
            .filter_map(|k| variable(text(&profile, k)))
            .collect::<Vec<_>>()
    ))
}
pub fn routing(
    db: &rusqlite::Connection,
    s: &Session,
    w: &str,
    body: &Value,
    prepared: &Value,
) -> Result<Option<Routing>> {
    let choice = &body["item"]["settings"]["routing"];
    let proxy = text(choice, "proxy");
    let certificate = text(choice, "certificate");
    if s.key.is_none() && proxy.is_empty() && certificate.is_empty() {
        return Ok(None);
    }
    let vault = vault(db, s, w)?;
    let list = vault.get(w, "connection", "profiles")?;
    let mut route = Routing {
        proxy: None,
        certificate: None,
        origin: String::new(),
    };
    let url = crate::transport::parse(text(prepared, "address"))?;
    route.origin = url.origin().ascii_serialization();
    for item in list.as_array().into_iter().flatten() {
        let mut p = effective(item.clone(), text(body, "environment"));
        let name = text(&p, "name").to_owned();
        if !name.is_empty() && proxy == name {
            p = current(
                item,
                &body["transfer"]["connections"],
                text(body, "environment"),
            )?;
            if !matches!(
                text(&p, "driver"),
                "HTTP" | "HTTPS" | "SOCKS4" | "SOCKS5" | "System"
            ) {
                return Err("Expected a proxy profile.".into());
            }
            for k in ["username", "password"] {
                if let Some(key) = variable(text(&p, k)) {
                    p[k] = Value::from(
                        prepared["proxyValues"][key]
                            .as_str()
                            .ok_or("Missing proxy credential variable.")?,
                    );
                }
            }
            route.proxy = Some(p);
        } else if matches!(text(&p, "driver"), "PEM" | "PKCS12")
            && (if !certificate.is_empty() {
                name == certificate
            } else {
                url.scheme() == "https"
                    && text(&p, "host").eq_ignore_ascii_case(url.host_str().unwrap_or_default())
                    && (if text(&p, "port").is_empty() {
                        443
                    } else {
                        text(&p, "port")
                            .parse()
                            .map_err(|_| "Invalid certificate port.")?
                    }) == url.port_or_known_default().unwrap_or(0)
            })
        {
            p = current(
                item,
                &body["transfer"]["connections"],
                text(body, "environment"),
            )?;
            if route.certificate.is_some() {
                return Err("Multiple client certificates match. Select one.".into());
            }
            picked(&vault, w, &mut p, "certificate")?;
            if p["driver"] == "PEM" {
                picked(&vault, w, &mut p, "key")?;
            }
            route.certificate = Some(p);
        }
    }
    if !proxy.is_empty() && route.proxy.is_none() {
        return Err("Unknown local proxy profile.".into());
    }
    if !certificate.is_empty() && (route.certificate.is_none() || url.scheme() != "https") {
        return Err("Choose an available certificate for an HTTPS URL.".into());
    }
    Ok((route.proxy.is_some() || route.certificate.is_some()).then_some(route))
}

fn bypass(rule: &str, url: &tauri::Url) -> bool {
    let host = url.host_str().unwrap_or_default().to_ascii_lowercase();
    rule.to_ascii_lowercase()
        .split([',', ' ', ';'])
        .filter(|s| !s.is_empty())
        .any(|s| {
            let domain = s.trim_start_matches("*.").trim_start_matches('.');
            s == "*"
                || host == domain
                || host.ends_with(&format!(".{domain}"))
                || s == format!(
                    "{}:{}",
                    host,
                    url.port_or_known_default().unwrap_or_default()
                )
        })
}
fn env_proxy(scheme: &str) -> Option<String> {
    let name = format!("{scheme}_proxy");
    [
        name.clone(),
        name.to_ascii_uppercase(),
        "all_proxy".into(),
        "ALL_PROXY".into(),
    ]
    .iter()
    .find_map(|k| std::env::var(k).ok().filter(|s| !s.is_empty()))
}
fn metadata(p: &Value) -> Result<Value> {
    use openssl::{
        hash::MessageDigest,
        pkcs12::Pkcs12,
        x509::{X509, X509NameRef},
    };
    let bytes =
        std::fs::read(text(p, "certificate")).map_err(|_| "Cannot read client certificate.")?;
    let cert = if p["driver"] == "PEM" {
        X509::from_pem(&bytes).ok()
    } else {
        Pkcs12::from_der(&bytes)
            .and_then(|b| b.parse2(text(p, "password")))
            .ok()
            .and_then(|b| b.cert)
    }
    .ok_or("Invalid client certificate or passphrase.")?;
    let describe = |name: &X509NameRef| {
        name.entries()
            .map(|e| {
                format!(
                    "{}={}",
                    e.object().nid().short_name().unwrap_or("?"),
                    e.data().to_string().unwrap_or_default()
                )
            })
            .collect::<Vec<_>>()
            .join(", ")
    };
    let fingerprint = cert
        .digest(MessageDigest::sha256())
        .map_err(|_| "Could not inspect certificate.")?
        .iter()
        .map(|b| format!("{b:02X}"))
        .collect::<Vec<_>>()
        .join(":");
    Ok(
        json!({"name":p["name"],"subject":describe(cert.subject_name()),"issuer":describe(cert.issuer_name()),"expires":cert.not_after().to_string(),"fingerprint":fingerprint,"presented":false}),
    )
}
pub fn configure<H: curl::easy::Handler>(
    easy: &mut curl::easy::Easy2<H>,
    route: Option<&Routing>,
    url: &tauri::Url,
) -> Result<(bool, Option<Value>)> {
    let err = |e: curl::Error| e.to_string();
    easy.proxy("").map_err(err)?;
    let Some(route) = route else {
        return Ok((false, None));
    };
    let mut info = json!({});
    let mut proxied = false;
    if let Some(p) = &route.proxy {
        let driver = text(p, "driver");
        let system = driver == "System";
        let mut skip = bypass(text(p, "bypass"), url);
        if system {
            skip |= bypass(
                &std::env::var("no_proxy")
                    .or_else(|_| std::env::var("NO_PROXY"))
                    .unwrap_or_default(),
                url,
            );
        }
        if !skip {
            let address = if system {
                env_proxy(url.scheme()).ok_or("No system proxy configured for this protocol.")?
            } else {
                let host = text(p, "host");
                if host.is_empty() || host.contains(['/', '@', '?', '#', '\\', ' ', '\n', '\r']) {
                    return Err("Invalid proxy host.".into());
                }
                let port = text(p, "port")
                    .parse::<u16>()
                    .map_err(|_| "Invalid proxy port.")?;
                let scheme = if driver == "SOCKS5" {
                    "socks5h".to_owned()
                } else {
                    driver.to_ascii_lowercase()
                };
                format!("{scheme}://{host}:{port}")
            };
            easy.proxy(&address).map_err(err)?;
            easy.noproxy("").map_err(err)?;
            if !text(p, "username").is_empty() {
                easy.proxy_username(text(p, "username")).map_err(err)?;
                easy.proxy_password(text(p, "password")).map_err(err)?;
            }
            proxied = true;
        }
        info["proxy"] = json!({"name":p["name"],"type":driver,"bypassed":skip,"used":proxied});
    }
    if let Some(p) = &route.certificate
        && route.origin == url.origin().ascii_serialization()
    {
        info["certificate"] = metadata(p)?;
        easy.ssl_cert(text(p, "certificate")).map_err(err)?;
        if p["driver"] == "PEM" {
            easy.ssl_key(text(p, "key")).map_err(err)?;
        } else {
            easy.ssl_cert_type("P12").map_err(err)?;
        }
        easy.key_password(text(p, "password")).map_err(err)?;
        easy.verbose(true).map_err(err)?;
    }
    Ok((proxied, Some(info)))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn overrides_only_replace_individual_settings() {
        let p = json!({"access":"read","host":"base","database":"test","overrides":{"*":{"host":"tunnel","access":"write","port":"3307"},"dev":{"port":"3000","host":""}}});
        let value = effective(p, "dev");
        assert_eq!(value["access"], "read");
        assert_eq!(value["host"], "tunnel");
        assert_eq!(value["database"], "test");
        assert_eq!(value["port"], "3000");
    }
    #[test]
    fn a_shared_profile_cannot_rebind_personal_credentials_or_expand_access() {
        let p =
            json!({"shared":true,"name":"test","driver":"PostgreSQL","host":"db","access":"write"});
        let mut remote = json!([p]);
        remote[0]["access"] = json!("read");
        assert_eq!(current(&p, &remote, "").unwrap()["access"], "read");
        remote[0]["host"] = json!("other");
        assert!(current(&p, &remote, "").is_err());
        assert!(current(&p, &json!([]), "").is_err());
    }
    #[test]
    fn bypass_uses_domain_boundaries() {
        let url = tauri::Url::parse("https://api.example.org/v1").unwrap();
        assert!(bypass("*.example.org", &url));
        assert!(!bypass("ample.org", &url));
        assert!(bypass("api.example.org:443", &url));
    }
    #[test]
    fn explicit_http_proxy_is_used_without_target_dns() {
        let fixture = tiny_http::Server::http("127.0.0.1:0").unwrap();
        let port = fixture.server_addr().to_ip().unwrap().port();
        let server = std::thread::spawn(move || {
            let req = fixture
                .recv_timeout(std::time::Duration::from_secs(4))
                .unwrap()
                .unwrap();
            assert_eq!(req.url(), "http://orders.invalid/test");
            req.respond(tiny_http::Response::from_string("proxy"))
                .unwrap();
        });
        let mut req:crate::transport::Request=serde_json::from_value(json!({"address":"http://orders.invalid/test","headers":[],"body":"","method":"GET","verify":true})).unwrap();
        req.connection = Some(Routing {
            proxy: Some(
                json!({"name":"office","driver":"HTTP","host":"127.0.0.1","port":port.to_string()}),
            ),
            certificate: None,
            origin: String::new(),
        });
        let response = crate::transport::api(req, &Default::default()).unwrap();
        server.join().unwrap();
        assert_eq!(response.body, "proxy");
        assert_eq!(response.routing.unwrap()["proxy"]["used"], true);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn mutual_tls_reports_only_presented_certificates() {
        use std::{
            io::{BufRead, BufReader},
            process::{Command, Stdio},
        };
        let path = std::env::temp_dir().join(crate::id());
        let pem = Command::new("openssl")
            .args([
                "req",
                "-newkey",
                "ec",
                "-pkeyopt",
                "ec_paramgen_curve:prime256v1",
                "-x509",
                "-nodes",
                "-days",
                "1",
                "-subj",
                "/CN=client",
                "-keyout",
                "-",
                "-out",
                "-",
            ])
            .output()
            .unwrap();
        assert!(pem.status.success());
        std::fs::write(&path, pem.stdout).unwrap();
        for requested in [false, true] {
            let mut child = Command::new("node")
                .arg("../../../tools/tls-fixture.mjs")
                .arg(if requested { "mtls" } else { "tls" })
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .spawn()
                .unwrap();
            let address = BufReader::new(child.stdout.take().unwrap())
                .lines()
                .next()
                .unwrap()
                .unwrap();
            let mut req: crate::transport::Request = serde_json::from_value(
                json!({"address":address,"headers":[],"body":"","method":"GET","verify":false}),
            )
            .unwrap();
            req.connection = Some(Routing {
                proxy: None,
                certificate: Some(
                    json!({"name":"user","driver":"PEM","certificate":path,"key":path}),
                ),
                origin: address,
            });
            let result = crate::transport::execute(req, 4, &Default::default());
            drop(child.stdin.take());
            child.wait().unwrap();
            let response = result.unwrap();
            assert_eq!(response.status, 200);
            let info = response.routing.unwrap();
            assert_eq!(info["certificate"]["subject"], "CN=client");
            assert_eq!(info["certificate"]["presented"], requested);
        }
        std::fs::remove_file(path).unwrap();
    }
}
