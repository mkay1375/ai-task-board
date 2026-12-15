use crate::{engine::Engine, storage::Store};
use anyhow::{ensure, Context, Result};
use block2::RcBlock;
use objc2::runtime::Bool;
use objc2_foundation::{NSError, NSString};
use objc2_user_notifications::{
    UNAuthorizationOptions, UNMutableNotificationContent, UNNotificationRequest,
    UNUserNotificationCenter,
};
use serde_json::Value;
use std::{
    sync::{mpsc, Arc},
    time::Duration,
};

const KEY: &str = "notifications";

pub fn enabled(store: &Store) -> bool {
    matches!(store.setting(KEY), Ok(Value::Bool(true)))
}

fn authorize() -> Result<()> {
    let (tx, rx) = mpsc::channel();
    let callback = RcBlock::new(move |allowed: Bool, error: *mut NSError| {
        let _ = tx.send(allowed.as_bool() && error.is_null());
    });
    UNUserNotificationCenter::currentNotificationCenter()
        .requestAuthorizationWithOptions_completionHandler(
            UNAuthorizationOptions::Alert,
            &callback,
        );
    let allowed = rx
        .recv_timeout(Duration::from_secs(120))
        .context("No response from macOS. Try saving again.")?;
    ensure!(
        allowed,
        "Allow AI Task Board in System Settings → Notifications, then save again."
    );
    Ok(())
}

#[tauri::command]
pub async fn notifications(
    state: tauri::State<'_, Arc<Engine>>,
    value: Option<bool>,
) -> Result<bool, String> {
    let engine = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || -> Result<bool> {
        if let Some(value) = value {
            // Never request permission on launch or while holding the board lock.
            if value {
                authorize()?;
            }
            engine.lock().store.save_setting(KEY, &Value::Bool(value))?;
            Ok(value)
        } else {
            Ok(engine.lock().store.setting(KEY)? == true)
        }
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())
}

pub fn send() {
    let content = UNMutableNotificationContent::new();
    content.setTitle(&NSString::from_str("AI Task Board"));
    content.setBody(&NSString::from_str("Task activity changed."));
    let request = UNNotificationRequest::requestWithIdentifier_content_trigger(
        &NSString::from_str(&uuid::Uuid::new_v4().to_string()),
        &content,
        None,
    );
    let callback = RcBlock::new(|error: *mut NSError| {
        if !error.is_null() {
            eprintln!("macOS could not deliver the task notification.");
        }
    });
    UNUserNotificationCenter::currentNotificationCenter()
        .addNotificationRequest_withCompletionHandler(&request, Some(&callback));
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::board::Board;
    use serde_json::json;
    #[test]
    fn opt_in_persists_and_only_active_to_idle_triggers() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let open = || Store::open(dir.path(), None);
        {
            let store = open()?;
            assert!(!enabled(&store));
            store.save_setting(KEY, &json!(true))?;
        }
        let board = Board::new(open()?)?;
        assert!(enabled(&board.store));
        let merge = |status: &str| {
            board.merge(
                &json!({"id":"demo"}),
                vec![json!({
                    "instanceId":"demo","threadId":"thread","title":"Private title",
                    "codexStatus":status,"updatedAt":1
                })],
                &Default::default(),
            )
        };
        assert!(!merge("Codex running")?);
        assert!(merge("Idle")?);
        assert!(!merge("Idle")?);
        board.store.save_setting(KEY, &json!(false))?;
        drop(board);
        assert!(!enabled(&open()?));
        Ok(())
    }
}
