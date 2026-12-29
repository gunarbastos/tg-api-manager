//! Only native code selects the paths. Never return the host's configuration.
use crate::{Result, bridge, id, text};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    env, fs,
    io::Write,
    path::{Path, PathBuf},
};
use tauri::Manager;
use tauri::WebviewWindow;
use toml_edit::{DocumentMut, Item, Table, value};

const KEY: &str = "tgam";
const VERSION: u32 = 1;
fn load(path: &Path) -> Result<Option<String>> {
    if path.is_symlink() {
        return Err("Linked file. Configure manually.".into());
    }
    match fs::read_to_string(path) {
        Ok(s) => Ok(Some(s)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err("Cannot read profile.".into()),
    }
}
fn replace(path: &Path, prev: Option<String>, data: &[u8], exe: bool) -> Result<()> {
    let parent = path.parent().ok_or("Missing profile directory.")?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let tmp = parent.join(format!(".tgam-{}", id()));
    let mut f = bridge::private_file(&tmp).map_err(|e| e.to_string())?;
    let write = || -> Result<()> {
        f.write_all(data)
            .and_then(|_| f.sync_all())
            .map_err(|e| e.to_string())?;
        #[cfg(unix)]
        if exe {
            use std::os::unix::fs::PermissionsExt;
            f.set_permissions(fs::Permissions::from_mode(0o700))
                .map_err(|e| e.to_string())?;
        }
        drop(f);
        if path.is_symlink() || (!exe && load(path)? != prev) {
            return Err("Profile changed. Check again.".into());
        }
        if prev.is_none() {
            fs::hard_link(&tmp, path).map_err(|e| e.to_string())?;
        } else {
            fs::rename(&tmp, path).map_err(|e| e.to_string())?;
        }
        Ok(())
    };
    let result = write();
    let _ = fs::remove_file(tmp);
    result
}
fn modify(
    name: &str,
    source: Option<&str>,
    action: &str,
    bin: &Path,
    session: &Path,
) -> Result<(String, String)> {
    let status = |command: Option<&str>, valid: bool, disabled: bool| {
        let Some(path) = command.map(Path::new) else {
            return "Conflict";
        };
        if !valid || path.file_name() != bin.file_name() {
            return "Conflict";
        }
        if path == bin && path.is_file() {
            return if disabled { "Disabled" } else { "Installed" };
        }
        if let Some(version) = path
            .parent()
            .and_then(Path::file_name)
            .and_then(|s| s.to_str())
            .and_then(|s| s.split('-').next())
            .and_then(|v| v.parse::<u32>().ok())
            && version > VERSION
        {
            return "Newer";
        }
        if !path.is_file() {
            "Missing"
        } else {
            "Update available"
        }
    };
    let invalid = "Invalid configuration. Edit manually.";
    let (state, out) = if name == "codex" {
        let mut doc = source
            .unwrap_or("")
            .parse::<DocumentMut>()
            .map_err(|_| invalid)?;
        if !doc.contains_key("mcp_servers") {
            doc["mcp_servers"] = Item::Table(Table::new())
        }
        let map = doc["mcp_servers"].as_table_like_mut().ok_or(invalid)?;
        let state = if let Some(t) = map.get(KEY) {
            let tab = t.as_table_like().ok_or(invalid)?;
            let args = tab.get("args").and_then(Item::as_array);
            status(
                tab.get("command").and_then(Item::as_str),
                !tab.contains_key("url")
                    && args.is_some_and(|a| {
                        a.len() == 1 && a.get(0).and_then(|v| v.as_str()) == session.to_str()
                    }),
                tab.get("enabled").and_then(Item::as_bool) == Some(false),
            )
        } else {
            "Absent"
        };
        if action == "remove" {
            map.remove(KEY);
        } else if action != "inspect" {
            if !map.contains_key(KEY) {
                map.insert(KEY, Item::Table(Table::new()));
            }
            let tab = map
                .get_mut(KEY)
                .unwrap()
                .as_table_like_mut()
                .ok_or(invalid)?;
            tab.insert("command", value(bin.to_str().ok_or(invalid)?));
            let mut args = toml_edit::Array::new();
            args.push(session.to_str().ok_or(invalid)?);
            tab.insert("args", value(args));
            if state == "Absent" {
                tab.insert("tool_timeout_sec", value(180));
            }
        }
        (state, doc.to_string())
    } else {
        let mut doc: Value = serde_json::from_str(source.unwrap_or("{}")).map_err(|_| invalid)?;
        let map = doc
            .as_object_mut()
            .ok_or(invalid)?
            .entry("mcpServers")
            .or_insert(json!({}))
            .as_object_mut()
            .ok_or(invalid)?;
        let state = if let Some(t) = map.get(KEY) {
            status(
                t["command"].as_str(),
                t.get("url").is_none()
                    && t.get("serverUrl").is_none()
                    && t.get("type").is_none_or(|v| v == "stdio")
                    && t["args"] == json!([session]),
                t["disabled"] == true,
            )
        } else {
            "Absent"
        };
        if action == "remove" {
            map.remove(KEY);
        } else if action != "inspect" && state != "Conflict" {
            let t = map.entry(KEY).or_insert(json!({}));
            t["command"] = json!(bin);
            t["args"] = json!([session]);
            if name == "claude" {
                t["type"] = json!("stdio")
            }
        }
        (state, serde_json::to_string_pretty(&doc).unwrap() + "\n")
    };
    if !matches!(
        (action, state),
        ("inspect", _)
            | ("install", "Absent")
            | ("update", "Update available" | "Missing")
            | (
                "remove",
                "Installed" | "Disabled" | "Update available" | "Missing"
            )
    ) {
        return Err("Registration changed or incompatible. Check again.".into());
    }
    Ok((state.into(), out))
}
pub fn agent(window: &WebviewWindow, v: &Value) -> Result<Value> {
    let name = text(v, "name");
    let action = text(v, "action");
    let session = bridge::descriptor(window)?.with_file_name(format!("mcp-{name}.json"));
    let root = session.parent().unwrap();
    let sandbox = window.app_handle().config().identifier.contains(".dev.");
    let home = if sandbox {
        root.join("agent-profiles")
    } else {
        env::home_dir().ok_or("Missing home directory.")?
    };
    let profile = |var: &str, dir: PathBuf| {
        if sandbox {
            dir
        } else {
            env::var_os(var)
                .filter(|s| !s.is_empty())
                .map(PathBuf::from)
                .unwrap_or(dir)
        }
    };
    let path = match name {
        "codex" => profile("CODEX_HOME", home.join(".codex")).join("config.toml"),
        "claude" => profile("CLAUDE_CONFIG_DIR", home.clone()).join(".claude.json"),
        "antigravity" => home.join(".gemini/config/mcp_config.json"),
        _ => return Err("Unknown agent.".into()),
    };
    if !path.is_absolute() {
        return Err("Invalid profile path.".into());
    }
    let filename = format!("tgam-mcp{}", env::consts::EXE_SUFFIX);
    let src = env::current_exe()
        .map_err(|e| e.to_string())?
        .with_file_name(&filename);
    let bytes =
        fs::read(&src).map_err(|_| "Place the matching tgam-mcp executable beside TGAM.")?;
    let digest = |data: &[u8]| {
        Sha256::digest(data)
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>()
    };
    let hash = digest(&bytes);
    if action != "remove"
        && option_env!("TGAM_MCP_SHA256")
            .is_some_and(|expected| std::hint::black_box(expected) != hash)
    {
        return Err(
            "Companion mismatch. Extract both files from the same verified TGAM archive.".into(),
        );
    }
    let bin = root
        .join("bridges")
        .join(format!("{VERSION}-{hash}"))
        .join(filename);
    let original = load(&path)?;
    let stamp = digest(original.as_deref().unwrap_or("").as_bytes());
    let legacy = bridge::descriptor(window)?;
    let old = modify(name, original.as_deref(), "inspect", &bin, &legacy)?.0;
    let (state, next) = if matches!(
        old.as_str(),
        "Installed" | "Update available" | "Disabled" | "Missing"
    ) {
        let source = original
            .as_ref()
            .map(|s| s.replace("mcp-session.json", &format!("mcp-{name}.json")));
        let (_, next) = modify(name, source.as_deref(), action, &bin, &session)?;
        ("Update available".to_owned(), next)
    } else {
        modify(name, original.as_deref(), action, &bin, &session)?
    };
    if action != "inspect" {
        if text(v, "stamp") != stamp {
            return Err("Configuration changed. Review again.".into());
        }
        if action != "remove" {
            if !bin.exists() {
                replace(&bin, None, &bytes, true)?;
            }
            if bin.is_symlink() || fs::read(&bin).ok().as_ref() != Some(&bytes) {
                return Err("Bridge integrity check failed.".into());
            }
        }
        replace(&path, original, next.as_bytes(), false)?;
    }
    let (_, manual) = modify(name, None, "install", &bin, &session)?;
    Ok(
        json!({"name":name,"state":state,"file":path,"binary":src,"installed":bin,"manual":manual,"stamp":stamp,"sandbox":sandbox,"detected":path.exists()||(name!="claude" && path.parent().is_some_and(Path::exists))||env::var_os("PATH").is_some_and(|p|env::split_paths(&p).any(|d|d.join(format!("{}{}",if name=="antigravity"{"agy"}else{name},env::consts::EXE_SUFFIX)).is_file()))}),
    )
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn guarded_edit() {
        let bin = Path::new("new/tgam-mcp");
        let file = Path::new("descriptor");
        for (name, start) in [
            ("codex", "# keep\n[mcp_servers.other]\ncommand='other'\n"),
            ("claude", r#"{"mcpServers":{"other":{}}}"#),
            ("antigravity", r#"{"mcpServers":{"other":{}}}"#),
        ] {
            let run = |s, action| modify(name, Some(s), action, bin, file);
            let installed = run(start, "install").unwrap().1;
            assert!(installed.contains("other") && installed.contains("tgam-mcp"));
            assert!(run(&installed, "install").is_err());
            let old = installed.replace("new/tgam-mcp", "0-older/tgam-mcp");
            assert_eq!(run(&old, "update").unwrap().0, "Missing");
            let future = installed.replace("new/tgam-mcp", "2-future/tgam-mcp");
            assert_eq!(run(&future, "inspect").unwrap().0, "Newer");
            assert!(run(&future, "update").is_err());
            let other = installed.replace("tgam-mcp", "unrelated");
            assert!(run(&other, "update").is_err());
            assert!(run("invalid", "install").is_err());
            assert!(run(&installed, "remove").unwrap().1.contains("other"));
        }
    }
}
