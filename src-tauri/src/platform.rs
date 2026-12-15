//! Native profiles and privileged actions. Never route a link via the default URL handler.
use anyhow::{bail, ensure, Context, Result};
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    env, fs,
    path::{Path, PathBuf},
    process::Command,
};
use uuid::Uuid;

mod desktop;
mod transport;
pub use transport::rpc;
mod actions;
pub use actions::{dispatch, models, projects, skills, title};

fn absolute(path: &str) -> bool {
    path.len() <= 4096 && Path::new(path).is_absolute() && !path.contains('\0')
}
fn directory(path: &str) -> Result<()> {
    ensure!(
        absolute(path) && Path::new(path).is_dir(),
        "Choose an existing absolute folder on this Mac: {path}"
    );
    Ok(())
}
fn home(profile: &Value) -> Result<&str> {
    ensure!(
        profile["enabled"] == true,
        "Enable this Codex instance in Settings."
    );
    let path = profile["home"]
        .as_str()
        .context("Set the Codex home in Settings.")?;
    directory(path)?;
    Ok(path)
}
fn variable(key: &str) -> Option<String> {
    env::var(key).ok().filter(|s| !s.is_empty())
}

pub fn profiles(saved: Option<Value>) -> Result<Vec<Value>> {
    let root = PathBuf::from(env::var_os("HOME").context("Missing user home.")?);
    let personal = root.join(".codex");
    let business = root.join(".chatgpt-business/codex");
    let saved = saved.unwrap_or(json!({}));
    let mut all = vec![];
    let override_home = variable("AI_BOARD_CODEX_HOME").or_else(|| variable("CODEX_HOME"));
    let socket = variable("AI_BOARD_CODEX_SOCKET");
    if override_home.is_some() || socket.is_some() {
        all.push(json!({"id":"local","name":"Codex","enabled":true,"home":override_home.map(PathBuf::from).unwrap_or(personal),"socket":socket}));
    } else {
        if business.is_dir() || saved.get("business").is_some() {
            all.push(json!({"id":"business","name":"ChatGPT Business","enabled":true,"home":business,"profile":root.join(".chatgpt-business/profile")}));
        }
        all.push(json!({"id":"personal","name":"ChatGPT Personal","enabled":true,"home":personal}));
    }
    for profile in &mut all {
        if let Some(value) = saved.get(profile["id"].as_str().unwrap()) {
            profile["name"] = value["name"].clone();
            profile["enabled"] = value["enabled"].clone();
        }
    }
    for (id, value) in saved.as_object().context("Invalid profile settings.")? {
        if value["custom"] == true {
            ensure!(
                !id.is_empty()
                    && id
                        .bytes()
                        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
                    && !matches!(id.as_str(), "personal" | "business" | "local"),
                "Invalid custom profile ID."
            );
            let mut profile = value.clone();
            profile["id"] = json!(id);
            all.push(profile);
        }
    }
    validate_profiles(&all, &json!(all))?;
    Ok(all)
}

pub fn validate_profiles(previous: &[Value], input: &Value) -> Result<Value> {
    let mut saved = json!({});
    let mut seen = HashSet::new();
    for row in input.as_array().context("Expected a list of profiles.")? {
        let name = row["name"].as_str().context("Enter a profile name.")?;
        ensure!(
            !name.trim().is_empty() && name.chars().count() <= 80 && row["enabled"].is_boolean(),
            "Choose a profile name and enabled state."
        );
        let (id, custom) = if row["id"].is_null() || row["id"] == "" {
            (Uuid::new_v4().to_string(), true)
        } else {
            let id = row["id"].as_str().context("Invalid profile ID.")?;
            let old = previous
                .iter()
                .find(|p| p["id"] == id)
                .context("Unknown profile.")?;
            (id.to_owned(), old["custom"] == true)
        };
        ensure!(seen.insert(id.clone()), "Duplicate profile.");
        let mut entry = json!({"name":name.trim(),"enabled":row["enabled"]});
        if custom {
            entry["custom"] = json!(true);
            for key in ["home", "profile", "socket"] {
                let path = if row[key].is_null() {
                    ""
                } else {
                    row[key].as_str().context("Expected a path.")?.trim()
                };
                ensure!(
                    absolute(path) || (path.is_empty() && key != "home"),
                    "Enter an absolute path for {key}."
                );
                entry[key] = if path.is_empty() {
                    Value::Null
                } else {
                    json!(path)
                };
            }
        }
        saved[id] = entry;
    }
    ensure!(
        previous
            .iter()
            .filter(|p| p["custom"] != true)
            .all(|p| saved.get(p["id"].as_str().unwrap_or("")).is_some()),
        "Built-in profiles may only be disabled."
    );
    Ok(saved)
}

pub fn public_profiles(profiles: &[Value]) -> Value {
    Value::Array(profiles.iter().map(|p|json!({"id":p["id"],"name":p["name"],"enabled":p["enabled"],"home":p["home"],"profile":p["profile"],"socket":p["socket"],"custom":p["custom"]==true})).collect())
}

fn base(p: &Value) -> Option<String> {
    let id = p["id"].as_str()?;
    if p["enabled"] != true || (p["custom"] == true && p["profile"].is_null()) {
        return None;
    }
    Some(if id == "local" {
        "codex://".into()
    } else {
        format!("ai-task-board://{id}/")
    })
}
pub fn chat_link(profile: &Value, thread: &str) -> Value {
    json!(base(profile).map(|b| format!("{b}threads/{thread}")))
}
pub fn project_link(profile: &Value, cwd: &str) -> Value {
    if !absolute(cwd) {
        return Value::Null;
    }
    let mut path = String::new();
    for b in cwd.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            path.push(b as char)
        } else {
            path.push_str(&format!("%{b:02X}"))
        }
    }
    json!(base(profile).map(|b| format!("{b}new?path={path}")))
}

fn target<'a>(profiles: &'a [Value], url: &str) -> Result<(&'a Value, String)> {
    for p in profiles {
        let Some(prefix) = base(p) else { continue };
        let Some(suffix) = url.strip_prefix(&prefix) else {
            continue;
        };
        if let Some(thread) = suffix.strip_prefix("threads/") {
            ensure!(
                Uuid::parse_str(thread)?.hyphenated().to_string() == thread.to_ascii_lowercase(),
                "Invalid chat link."
            );
        } else {
            let parsed = url::Url::parse(url)?;
            let (_, path) = parsed
                .query_pairs()
                .next()
                .context("Missing project folder.")?;
            ensure!(project_link(p, &path) == url, "Invalid project link.");
            directory(&path)?;
        }
        return Ok((p, format!("codex://{suffix}")));
    }
    bail!("Enable this Codex instance and configure its desktop profile to open links.")
}

pub fn open(profiles: &[Value], url: &str) -> Result<Value> {
    let (profile, link) = target(profiles, url)?;
    desktop::launch(profile, &link)?;
    Ok(json!({"requested":true}))
}
pub fn terminal(profile: &Value, cwd: &str) -> Result<Value> {
    ensure!(
        profile["enabled"] == true,
        "Enable this Codex instance in Settings."
    );
    directory(cwd)?;
    desktop::run(&mut terminal_command(cwd)).context("macOS could not open Terminal.")?;
    Ok(json!({"requested":true}))
}

fn terminal_command(cwd: &str) -> Command {
    let mut command = Command::new("/usr/bin/open");
    command.args(["-b", "com.apple.Terminal", cwd]);
    command
}

#[cfg(test)]
mod tests;
