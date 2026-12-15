mod watches;
use crate::{board::*, discovery, lifecycle::*, platform};
use anyhow::{ensure, Context, Result};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{mpsc, Arc, Mutex, MutexGuard},
    thread,
    time::Duration,
};

pub struct Engine {
    state: Mutex<Board>,
    change: Box<dyn Fn(u64) + Send + Sync>,
    notify: Box<dyn Fn() + Send + Sync>,
    local: mpsc::SyncSender<()>,
    git: mpsc::SyncSender<()>,
    refresh_remote: std::sync::atomic::AtomicBool,
}
impl Engine {
    pub fn start(
        board: Board,
        change: impl Fn(u64) + Send + Sync + 'static,
        notify: impl Fn() + Send + Sync + 'static,
    ) -> Arc<Self> {
        let (local, listen) = mpsc::sync_channel(1);
        let (git, github) = mpsc::sync_channel(1);
        let engine = Arc::new(Self {
            state: Mutex::new(board),
            change: Box::new(change),
            notify: Box::new(notify),
            local,
            git,
            refresh_remote: Default::default(),
        });
        for (remote, queue) in [(false, listen), (true, github)] {
            let weak = Arc::downgrade(&engine);
            thread::spawn(move || {
                let mut watches = watches::Watches::default();
                let mut previous = vec![];
                let mut tick = 0;
                loop {
                    let forced = match queue.recv_timeout(Duration::from_secs(if remote {
                        60
                    } else {
                        1
                    })) {
                        Err(mpsc::RecvTimeoutError::Disconnected) => break,
                        Err(_) => false,
                        Ok(_) => true,
                    };
                    let Some(engine) = weak.upgrade() else { break };
                    let run =
                        std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| -> Result<()> {
                            if remote {
                                return engine.github();
                            }
                            tick += 1;
                            let profiles = engine.lock().profiles.clone();
                            watches.update(&profiles, weak.clone());
                            let files = fingerprint(&profiles);
                            if forced || files != previous || tick >= 15 || engine.due()? {
                                previous = files;
                                tick = 0;
                                engine.sync()?;
                                if engine
                                    .refresh_remote
                                    .swap(false, std::sync::atomic::Ordering::AcqRel)
                                {
                                    let _ = engine.git.try_send(());
                                }
                            }
                            Ok(())
                        }));
                    if !matches!(run, Ok(Ok(()))) {
                        let mut b = engine.lock();
                        if remote {
                            b.github = false
                        } else {
                            b.syncing = false
                        }
                        b.sources[if remote { "github" } else { "board" }] = json!(match run {
                            Ok(Err(e)) => e.to_string(),
                            _ => "Sync interrupted. Refresh to retry.".into(),
                        });
                        engine.publish(&mut b);
                    }
                }
            });
        }
        engine.refresh();
        engine
    }
    pub fn lock(&self) -> MutexGuard<'_, Board> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }
    fn publish(&self, b: &mut Board) {
        b.revision += 1;
        (self.change)(b.revision);
    }
    fn refresh(&self) {
        self.refresh_remote
            .store(true, std::sync::atomic::Ordering::Release);
        let _ = self.local.try_send(());
    }
    fn due(&self) -> Result<bool> {
        let b = self.lock();
        b.store.due(b.since(), now())
    }
    fn sync(&self) -> Result<()> {
        let (profiles, since, before) = {
            let mut b = self.lock();
            b.syncing = true;
            (b.profiles.clone(), b.since(), index(b.visible()?))
        };
        let mut errors = vec![];
        let enabled: Vec<_> = profiles.iter().filter(|p| p["enabled"] == true).collect();
        for batch in enabled.chunks(4) {
            thread::scope(|scope| -> Result<()> {
                let (send, results) = mpsc::channel();
                for &p in batch {
                    let send = send.clone();
                    scope.spawn(move || {
                        let _ = send.send((p, discovery::discover(p, since)));
                    });
                }
                drop(send);
                for (p, result) in results {
                    let mut b = self.lock();
                    if b.profiles != profiles {
                        break;
                    }
                    match result {
                        Ok(rows) => {
                            let notify = b.merge(p, rows, &before)?;
                            b.last_sync = json!(chrono::Utc::now().to_rfc3339());
                            self.publish(&mut b);
                            drop(b);
                            if notify {
                                (self.notify)()
                            }
                        }
                        Err(e) => errors.push(format!("{}: {e}", text(&p["name"]))),
                    }
                }
                Ok(())
            })?;
        }
        let mut b = self.lock();
        b.syncing = false;
        b.sources["board"] = Value::Null;
        if b.profiles == profiles {
            b.sources["codex"] = if errors.is_empty() {
                Value::Null
            } else {
                json!(errors.join(" "))
            };
        }
        self.publish(&mut b);
        Ok(())
    }
    fn github(&self) -> Result<()> {
        let rows = {
            let mut b = self.lock();
            b.github = true;
            b.visible()?
        };
        let key = |t: &Value| format!("{}:{}", discovery::repo_key(&t["repo"]), text(&t["branch"]));
        let mut counts = HashMap::new();
        for t in &rows {
            *counts.entry(key(t)).or_insert(0) += 1;
        }
        let mut error = Value::Null;
        for old in rows {
            if old["pullState"] == "merged"
                || (old["pull"].is_null()
                    && (old["repo"].is_null()
                        || old["branch"].is_null()
                        || counts[&key(&old)] != 1))
            {
                continue;
            }
            let patch = discovery::refresh_pull(&old).unwrap_or_else(|e| {
                error = json!(format!("GitHub sync failed. Check gh auth status. {e}"));
                json!({"githubError":true})
            });
            let mut b = self.lock();
            let current = b.find(false, text(&old["id"]))?;
            if ["revision", "pull", "repo", "branch"]
                .iter()
                .any(|k| current[*k] != old[*k])
                || profile(&b.profiles, &current["instanceId"]).is_err()
            {
                continue;
            }
            let mut t = current.clone();
            extend(&mut t, patch);
            pull_change(&mut t, &current, &b.settings, now());
            if t != current {
                b.write(&current, t)?;
                self.publish(&mut b)
            }
        }
        let mut b = self.lock();
        b.github = false;
        b.sources["github"] = error;
        self.publish(&mut b);
        Ok(())
    }
    fn send(self: &Arc<Self>, b: &mut Board, mut row: Value) -> Result<()> {
        ensure!(
            matches!(row["status"].as_str(), Some("draft" | "uncertain")),
            "Conflict: Todo is already sending or sent."
        );
        let p = profile(&b.profiles, &row["instanceId"])?.clone();
        row["status"] = json!("sending");
        row["error"] = Value::Null;
        b.store.put("todos", &row)?;
        let engine = self.clone();
        thread::spawn(move || {
            row.as_object_mut().unwrap().remove("note");
            let result = platform::dispatch(&p, &row);
            let mut b = engine.lock();
            let update = || -> Result<()> {
                let mut latest = b.find(true, text(&row["id"]))?;
                match result {
                    Ok(res) => {
                        latest["threadId"] = res["threadId"].clone();
                        latest["status"] = json!(if res["uncertain"] == true {
                            "uncertain"
                        } else {
                            "sent"
                        });
                    }
                    Err(e) => {
                        latest["status"] = json!(if e.to_string().contains("did not respond") {
                            "uncertain"
                        } else {
                            "draft"
                        });
                        latest["error"] = json!(e.to_string());
                    }
                }
                b.store.put("todos", &latest)
            };
            if update().is_err() {
                b.sources["board"] =
                    json!("Could not save dispatch result. Check Codex before retrying.")
            }
            engine.publish(&mut b);
            engine.refresh();
        });
        Ok(())
    }
    pub fn execute(self: &Arc<Self>, action: &str, input: Input) -> Result<Value> {
        let mut b = self.lock();
        let v = input.body;
        let todo = input.todo;
        let id = input.id.as_deref().unwrap_or_default();
        let mut reply = None;
        match action {
            "board" => return b.snapshot(),
            "preferences" => return b.store.preferences(),
            "save_preferences" => return b.store.update_preferences(&v),
            "column_layout" => return b.layout(&v).inspect(|_| self.publish(&mut b)),
            "settings" => b.configure(&v["autoResolve"])?,
            "instances" => {
                let saved = platform::validate_profiles(&b.profiles, &v)?;
                let next = platform::profiles(Some(saved.clone()))?;
                b.store.save_instances(&saved)?;
                b.profiles = next;
                reply = Some(json!({"instances":platform::public_profiles(&b.profiles)}));
                self.refresh();
            }
            "history_more" => {
                b.days = (b.days + 7).min(365);
                self.refresh();
            }
            "refresh" => {
                self.refresh();
                return Ok(json!({"refreshing":true}));
            }
            "open_codex" => {
                let profiles = b.profiles.clone();
                drop(b);
                return platform::open(&profiles, field(&v["url"], 32768)?);
            }
            "projects" | "skills" | "models" => {
                let instance = input
                    .instance_id
                    .map(Value::String)
                    .unwrap_or_else(|| v["instanceId"].clone());
                let p = profile(&b.profiles, &instance)?.clone();
                drop(b);
                return match action {
                    "projects" => platform::projects(&p),
                    "models" => platform::models(&p),
                    _ => platform::skills(&p, field(&v["cwd"], 4096)?),
                };
            }
            "create_todo" => {
                let p = profile(&b.profiles, &v["instanceId"])?.clone();
                drop(b);
                let row = draft(&v, &p)?;
                b = self.lock();
                ensure!(
                    profile(&b.profiles, &v["instanceId"])? == &p,
                    "Conflict: profile changed"
                );
                reply = Some(json!({"id":row["id"]}));
                if v["send"] == true {
                    self.send(&mut b, row)?
                } else {
                    b.store.put("todos", &row)?
                }
            }
            "todo_detail" => return b.find(true, id),
            "send_todo" => {
                let row = b.find(true, id)?;
                self.send(&mut b, row)?;
            }
            "remove_todo" => {
                ensure!(
                    b.find(true, id)?["status"] != "sending",
                    "Conflict: dispatch in progress"
                );
                b.store.remove("todos", id)?;
            }
            "conversation" | "open_terminal" => {
                let row = b.find(action == "open_terminal" && todo, id)?;
                let p = profile(&b.profiles, &row["instanceId"])?.clone();
                drop(b);
                if action == "open_terminal" {
                    return platform::terminal(
                        &p,
                        row["cwd"]
                            .as_str()
                            .or(row["projectFolder"].as_str())
                            .context("Conflict: no working directory")?,
                    );
                }
                let thread = row["threadId"]
                    .as_str()
                    .context("No conversation attached.")?;
                ensure!(
                    input.before.as_ref().is_none_or(|s| s.len() <= 2048),
                    "Invalid cursor"
                );
                let mut value = discovery::conversation(&p, thread, input.before.as_deref())?;
                extend(
                    &mut value,
                    json!({"title":row["customTitle"].as_str().or(row["title"].as_str()),"project":row["project"],"instance":p["name"],"openUrl":platform::chat_link(&p,thread)}),
                );
                return Ok(value);
            }
            _ => {
                ensure!(
                    !todo || matches!(action, "note" | "rename"),
                    "Invalid Todo operation"
                );
                let mut old = b.find(todo, id)?;
                let mut t = old.clone();
                if !todo && action != "note" {
                    profile(&b.profiles, &t["instanceId"])?;
                }
                match action {
                    "note" => {
                        let note = v["note"].as_str().context("Expected text.")?;
                        ensure!(
                            note.encode_utf16().count() <= 4000,
                            "Notes must be at most 4000 characters."
                        );
                        t["note"] = json!(note.trim());
                    }
                    "rename" => {
                        ensure!(
                            !todo || matches!(t["status"].as_str(), Some("draft" | "uncertain")),
                            "Conflict: Todo cannot be renamed."
                        );
                        t[if todo { "title" } else { "customTitle" }] =
                            json!(field(&v["title"], 240)?.trim());
                    }
                    "done" | "later" => {
                        let value = v[action].as_bool().context("Expected boolean")?;
                        t["manualDone"] = json!(action == "done" && value);
                        t["later"] = json!(action == "later" && value);
                        t["reopened"] = json!(t["manualDone"] != true);
                        cancel(&mut t);
                    }
                    "auto_resolve" => {
                        let enabled = v.get("enabled").context("Choose On, Off or default")?;
                        ensure!(
                            enabled.is_boolean() || enabled.is_null(),
                            "Invalid auto-resolve preference"
                        );
                        t["autoResolveOverride"] = enabled.clone();
                        if !b.settings.enabled_for(&t) && t["autoResolve"]["state"] == "pending" {
                            cancel(&mut t)
                        }
                    }
                    "cancel_auto_resolve" => {
                        ensure!(
                            t["autoResolve"]["turnId"] == field(&v["turnId"], 2048)?
                                && matches!(
                                    t["autoResolve"]["state"].as_str(),
                                    Some("pending" | "resolved")
                                ),
                            "Conflict: this countdown is no longer available."
                        );
                        cancel(&mut t);
                        t["reopened"] = json!(true);
                    }
                    "pull" => {
                        let url = v.get("url").context("Choose a pull request")?;
                        if url.is_null() {
                            clear_pull(&mut t);
                            self.refresh();
                        } else {
                            let pull = discovery::parse_pull(field(url, 4096)?)
                                .context("Enter a GitHub pull request URL.")?;
                            drop(b);
                            let patch = discovery::refresh_pull(&json!({"pull":pull})).context(
                                "Could not verify the PR. Check the link and GitHub access.",
                            )?;
                            b = self.lock();
                            let latest = b.find(false, id)?;
                            profile(&b.profiles, &latest["instanceId"])?;
                            ensure!(
                                latest["revision"] == old["revision"]
                                    && latest["pull"] == old["pull"],
                                "Conflict: task changed during verification."
                            );
                            old = latest;
                            t = old.clone();
                            clear_pull(&mut t);
                            t["pull"] = pull;
                            t["linkSource"] = json!("manual");
                            extend(&mut t, patch);
                            pull_change(&mut t, &old, &b.settings, now());
                        }
                    }
                    _ => anyhow::bail!("Unknown command"),
                }
                if todo {
                    b.store.put("todos", &t)?
                } else {
                    t["revision"] = json!(old["revision"]
                        .as_u64()
                        .unwrap_or_default()
                        .saturating_add(1));
                    b.write(&old, t)?;
                }
            }
        }
        self.publish(&mut b);
        match reply {
            Some(value) => Ok(value),
            None => b.snapshot(),
        }
    }
}

fn fingerprint(profiles: &[Value]) -> Vec<(std::path::PathBuf, std::time::SystemTime)> {
    let mut files = vec![];
    for p in profiles.iter().filter(|p| p["enabled"] == true) {
        if let Ok(entries) = std::fs::read_dir(text(&p["home"])) {
            for file in entries.flatten() {
                let name = file.file_name();
                let name = name.to_string_lossy();
                if watches::relevant(&file.path())
                    && (name.ends_with(".sqlite")
                        || name.ends_with(".sqlite-wal")
                        || name == "session_index.jsonl")
                {
                    if let Ok(time) = file.metadata().and_then(|m| m.modified()) {
                        files.push((file.path(), time))
                    }
                }
            }
        }
    }
    files.sort();
    files
}
#[cfg(test)]
mod tests;
