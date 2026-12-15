use anyhow::{ensure, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use uuid::Uuid;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub enabled: bool,
    pub resolve_pulls: bool,
    pub delay_seconds: i64,
    pub short_task_seconds: i64,
    pub max_user_messages: i64,
}
impl Default for Settings {
    fn default() -> Self {
        Self {
            enabled: true,
            resolve_pulls: true,
            delay_seconds: 30,
            short_task_seconds: 120,
            max_user_messages: 3,
        }
    }
}
impl Settings {
    pub fn parse(input: &Value) -> Result<Self> {
        let s: Self = serde_json::from_value(input.clone())?;
        ensure!(
            (1..=3600).contains(&s.delay_seconds)
                && (1..=86400).contains(&s.short_task_seconds)
                && (0..=1000000).contains(&s.max_user_messages),
            "Invalid auto-resolve limits"
        );
        Ok(s)
    }
    pub fn enabled_for(&self, t: &Value) -> bool {
        t["autoResolveOverride"].as_bool().unwrap_or(self.enabled)
    }
}

pub fn active(t: &Value) -> bool {
    let status = t["codexStatus"].as_str().unwrap_or_default();
    [
        "in progress",
        "Codex running",
        "Waiting for input",
        "Waiting for approval",
    ]
    .iter()
    .any(|x| status.contains(x))
}
pub fn closed(t: &Value) -> bool {
    matches!(t["pullState"].as_str(), Some("merged" | "closed"))
}
pub fn cancel(t: &mut Value) {
    if matches!(
        t["autoResolve"]["state"].as_str(),
        Some("pending" | "resolved")
    ) {
        t["autoResolve"]["state"] = json!("cancelled");
        if !t["autoResolve"]["reason"].is_null() {
            t["reopened"] = json!(true);
        }
    }
}
fn pending(id: Value, s: &Settings, now: i64) -> Value {
    let delay = s.delay_seconds * 1000;
    json!({"turnId":id,"state":"pending","deadline":now+delay,"delayMs":delay})
}
pub fn pull_change(t: &mut Value, old: &Value, s: &Settings, now: i64) {
    if t["pullState"] == "open" && t["autoResolve"]["reason"] == "close" {
        cancel(t)
    }
    if !closed(t)
        || t["pullState"] == old["pullState"]
        || t["manualDone"] == true
        || t["later"] == true
    {
        return;
    }
    if !s.enabled_for(t) || !s.resolve_pulls {
        t["reopened"] = json!(true);
        return;
    }
    let reason = if t["pullState"] == "merged" {
        "merge"
    } else {
        "close"
    };
    let mut countdown = pending(json!(format!("{reason}:{}", Uuid::new_v4())), s, now);
    countdown["reason"] = json!(reason);
    countdown["sourceTurnId"] = t["turn"]["id"].clone();
    t["autoResolve"] = countdown;
}
pub fn reconcile(t: &mut Value, old: &Value, s: &Settings, now: i64) {
    let turn = &t["turn"];
    let resumed = (active(t) && !active(old))
        || (!turn.is_null() && !old["turn"].is_null() && turn["id"] != old["turn"]["id"]);
    if !old.is_null()
        && resumed
        && (t["manualDone"] == true || t["autoResolve"]["state"] == "resolved" || closed(t))
    {
        t["manualDone"] = json!(false);
        t["reopened"] = json!(true);
        cancel(t);
    }
    let pr = t["autoResolve"]["reason"].is_string();
    let same = t["turn"]["id"] == t["autoResolve"]["turnId"];
    let within = t["userMessageCount"]
        .as_i64()
        .is_some_and(|n| (0..=s.max_user_messages).contains(&n));
    let allowed = s.enabled_for(t)
        && t["later"] != true
        && t["manualDone"] != true
        && (!closed(t) || s.resolve_pulls);
    let complete = t["codexStatus"] == "Last turn completed";
    if t["autoResolve"]["state"] == "pending" {
        if !allowed
            || (if pr {
                !s.resolve_pulls || active(t)
            } else {
                !within || !complete
            })
        {
            cancel(t)
        } else if t["autoResolve"]["deadline"]
            .as_i64()
            .is_some_and(|d| now >= d)
        {
            t["autoResolve"]["state"] = json!("resolved");
        }
    }
    let current = &t["autoResolve"];
    if (current["reason"] == "merge" && t["pullState"] == "merged")
        || (current["reason"] == "close"
            && (t["pullState"] == "closed" || current["state"] == "cancelled")
            && !(current["state"] == "cancelled" && t["turn"]["id"] != current["sourceTurnId"]))
    {
        return;
    }
    let turn = &t["turn"];
    if same || turn["id"].as_str().is_none_or(str::is_empty) {
        return;
    }
    if within && (!allowed || !complete) {
        return;
    }
    let eligible = match (turn["startedAt"].as_f64(), turn["completedAt"].as_f64()) {
        (Some(start), Some(end)) => {
            let duration = turn["durationMs"].as_f64().unwrap_or(end - start);
            within
                && end >= start
                && duration >= 0.
                && duration < (s.short_task_seconds * 1000) as f64
                && ((0.0..=30000.).contains(&(now as f64 - end)) || active(old))
                && !(t["pullState"] == "merged" && t["reopened"] != true)
        }
        _ => false,
    };
    t["autoResolve"] = if eligible {
        pending(turn["id"].clone(), s, now)
    } else {
        json!({"turnId":turn["id"],"state":"skipped"})
    };
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn short_turn_only_once() {
        let s = Settings::default();
        let mut t = json!({"codexStatus":"Last turn completed","userMessageCount":2,"turn":{"id":"a","startedAt":10,"completedAt":1000}});
        reconcile(&mut t, &Value::Null, &s, 1000);
        assert_eq!(t["autoResolve"]["deadline"], 31000);
        let mut copy = t.clone();
        cancel(&mut copy);
        reconcile(&mut copy, &t, &s, 31001);
        assert_eq!(copy["autoResolve"]["state"], "cancelled");
        reconcile(&mut t, &copy, &s, 31000);
        assert_eq!(t["autoResolve"]["state"], "resolved");
        let mut next = t.clone();
        next["codexStatus"] = json!("Codex running");
        reconcile(&mut next, &t, &s, 32000);
        assert_eq!(next["reopened"], true);
    }
    #[test]
    fn closed_pr_reopens() {
        let mut t = json!({"pullState":"closed"});
        pull_change(&mut t, &Value::Null, &Settings::default(), 10);
        assert_eq!(t["autoResolve"]["reason"], "close");
        let old = t.clone();
        t["pullState"] = json!("open");
        pull_change(&mut t, &old, &Settings::default(), 20);
        assert_eq!(t["autoResolve"]["state"], "cancelled");
    }
}
