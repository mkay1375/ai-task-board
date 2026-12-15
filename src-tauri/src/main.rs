#![recursion_limit = "256"]
mod board;
mod discovery;
mod engine;
mod ipc;
mod lifecycle;
mod platform;
mod storage;

use anyhow::{ensure, Context, Result};
use board::{Board, Input};
use engine::Engine;
use serde::Serialize;
use serde_json::Value;
use std::{
    path::{Path, PathBuf},
    process::Command,
    sync::Arc,
};
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem},
    tray::TrayIconBuilder,
    AppHandle, Emitter, Manager,
};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_updater::UpdaterExt;

#[derive(Serialize)]
struct Failure {
    status: u16,
    message: String,
}
fn failure(error: impl ToString) -> Failure {
    let message = error.to_string();
    let status = if message.starts_with("Conflict:") {
        409
    } else if message.contains("not found") {
        404
    } else if message.contains("GitHub") || message.contains("Codex ") {
        502
    } else {
        400
    };
    Failure { status, message }
}
macro_rules! commands {
    ($($name:ident($body:ty) -> $reply:ty),* $(,)?) => {
        $(
            #[tauri::command]
            async fn $name(
                state: tauri::State<'_, Arc<Engine>>,
                input: Input,
            ) -> Result<$reply, Failure> {
                let engine = state.inner().clone();
                tauri::async_runtime::spawn_blocking(move || {
                    let action = stringify!($name);
                    ipc::decode::<$body>(&input, action).map_err(failure)?;
                    let result = engine.execute(action, input).map_err(failure)?;
                    serde_json::from_value(result).map_err(|error|Failure{
                        status:500, message:format!("Invalid {action} response: {error}")
                    })
                }).await.map_err(failure)?
            }
        )*
        fn builder() -> tauri::Builder<tauri::Wry> {
            tauri::Builder::default().invoke_handler(tauri::generate_handler![$($name,)*external_link])
        }
    }
}

commands!(
    board(()) -> board::Snapshot,
    preferences(()) -> ipc::Preferences,
    save_preferences(ipc::PreferencePatch) -> ipc::Preferences,
    column_layout(ipc::Columns) -> ipc::Layout,
    settings(ipc::Configure) -> board::Snapshot,
    instances(Vec<ipc::Fields>) -> ipc::Instances,
    open_codex(ipc::Url) -> ipc::Requested,
    projects(()) -> Vec<ipc::Project>,
    models(()) -> Vec<ipc::Model>,
    skills(ipc::Folder) -> Vec<ipc::Skill>,
    history_more(Option<ipc::Fields>) -> board::Snapshot,
    refresh(Option<ipc::Fields>) -> ipc::Refreshing,
    create_todo(ipc::Create) -> ipc::Created,
    open_terminal(Option<ipc::Fields>) -> ipc::Requested,
    note(ipc::Note) -> board::Snapshot,
    rename(ipc::Title) -> board::Snapshot,
    send_todo(Option<ipc::Fields>) -> board::Snapshot,
    remove_todo(Option<ipc::Fields>) -> board::Snapshot,
    auto_resolve(ipc::Override) -> board::Snapshot,
    cancel_auto_resolve(ipc::Countdown) -> board::Snapshot,
    later(ipc::Hold) -> board::Snapshot,
    done(ipc::Completion) -> board::Snapshot,
    pull(ipc::Pull) -> board::Snapshot,
    todo_detail(()) -> ipc::Fields,
    conversation(()) -> ipc::Transcript,
);

#[tauri::command]
async fn external_link(url: String) -> Result<(), String> {
    let link = url::Url::parse(&url).map_err(|e| e.to_string())?;
    if !matches!(link.scheme(), "https" | "http")
        || link.host_str().is_none()
        || !link.username().is_empty()
        || link.password().is_some()
    {
        return Err("Invalid external link".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        Command::new("/usr/bin/open").arg(link.as_str()).status()
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())?
    .success()
    .then_some(())
    .ok_or_else(|| "Could not open this link".into())
}

fn show(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}
fn alert(message: &str) {
    let _ = Command::new("/usr/bin/osascript")
        .args([
            "-e",
            "on run argv\ndisplay alert \"AI Task Board\" message (item 1 of argv)\nend run",
            "--",
            message,
        ])
        .status();
}
fn choose(dir: &Path) -> Result<Option<PathBuf>> {
    if dir.join("board.sqlite").exists() || dir.join(".start-empty").exists() {
        return Ok(None);
    }
    let prompt = r#"set choice to button returned of (display dialog "Start a new board or import a stopped board. Your original files stay in place. Closing hides the board. Quit from the menu bar." with title "AI Task Board" buttons {"Import folder", "Import file", "Start empty"} default button "Start empty")
if choice is "Import folder" then return POSIX path of (choose folder with prompt "Choose the stopped .board folder")
if choice is "Import file" then return POSIX path of (choose file with prompt "Choose a stopped SQLite database or tasks JSON file")
return "" "#;
    let output = Command::new("/usr/bin/osascript")
        .args(["-e", prompt])
        .output()?;
    ensure!(
        output.status.success(),
        "Setup cancelled. Reopen AI Task Board to try again."
    );
    let path = String::from_utf8(output.stdout)?;
    Ok((!path.trim_end().is_empty()).then(|| PathBuf::from(path.trim_end_matches('\n'))))
}
fn open_board(app: &AppHandle) -> Result<Board> {
    let dir = match std::env::var_os("AI_BOARD_DATA_DIR") {
        Some(path) => PathBuf::from(path),
        None => app.path().app_data_dir()?,
    };
    ensure!(dir.is_absolute(), "Use an absolute board data directory");
    let store = match choose(&dir)? {
        None => storage::Store::open(&dir, None)?,
        Some(path) => {
            let profiles = platform::profiles(None)?;
            let id = profiles
                .first()
                .and_then(|p| p["id"].as_str())
                .context("Missing profile")?;
            storage::Store::open_with_profile(&dir, Some(&path), id)?
        }
    };
    Board::new(store)
}
const KEY: Option<&str> = option_env!("BOARD_UPDATER_KEY");
const FEED: Option<&str> = option_env!("BOARD_UPDATER_URL");
async fn update(app: AppHandle) -> Result<()> {
    let url = url::Url::parse(FEED.context("Updates are disabled.")?)?;
    ensure!(url.scheme() == "https", "Updates require HTTPS.");
    let updater = app
        .updater_builder()
        .endpoints(vec![url])?
        .pubkey(KEY.context("Missing public key")?)
        .build()?;
    if let Some(update) = updater.check().await? {
        update.download_and_install(|_, _| {}, || {}).await?;
        alert("Update installed. Quit and reopen to finish.");
    } else {
        alert("AI Task Board is up to date.")
    }
    Ok(())
}
fn setup(app: &mut tauri::App) -> Result<()> {
    let b = open_board(app.handle())?;
    let enabled = b.store.setting("notifications")? == true;
    let handle = app.handle().clone();
    let notifier = handle.clone();
    let engine = Engine::start(
        b,
        move |revision| {
            let _ = handle.emit("board-changed", revision);
        },
        move || {
            if notifier.try_state::<Arc<Engine>>().is_some_and(|e| {
                e.lock()
                    .store
                    .setting("notifications")
                    .ok()
                    .is_some_and(|v| v == true)
            }) {
                let _ = notifier
                    .notification()
                    .builder()
                    .title("AI Task Board")
                    .body("Task activity changed.")
                    .show();
            }
        },
    );
    app.manage(engine);
    let open = MenuItem::with_id(app, "show", "Show AI Task Board", true, None::<&str>)?;
    let login = CheckMenuItem::with_id(
        app,
        "login",
        "Open at Login",
        true,
        app.autolaunch().is_enabled().unwrap_or(false),
        None::<&str>,
    )?;
    let notify = CheckMenuItem::with_id(
        app,
        "notify",
        "Private Notifications",
        true,
        enabled,
        None::<&str>,
    )?;
    let configured =
        KEY.is_some_and(|s| !s.is_empty()) && FEED.is_some_and(|s| s.starts_with("https://"));
    let updates = MenuItem::with_id(
        app,
        "update",
        if configured {
            "Check and Install Signed Update"
        } else {
            "Updates Disabled"
        },
        configured,
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(app, "quit", "Quit AI Task Board", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &login, &notify, &updates, &quit])?;
    TrayIconBuilder::new()
        .icon(app.default_window_icon().context("Missing icon")?.clone())
        .menu(&menu)
        .on_menu_event(move |app, event| {
            let result = (|| -> Result<()> {
                match event.id.as_ref() {
                    "show" => show(app),
                    "quit" => app.exit(0),
                    "login" => {
                        let manager = app.autolaunch();
                        if login.is_checked()? {
                            manager.enable()?
                        } else {
                            manager.disable()?
                        }
                    }
                    "notify" => app
                        .state::<Arc<Engine>>()
                        .lock()
                        .store
                        .save_setting("notifications", &Value::Bool(notify.is_checked()?))?,
                    "update" if configured => {
                        let app = app.clone();
                        tauri::async_runtime::spawn(async move {
                            if let Err(e) = update(app).await {
                                alert(&e.to_string())
                            }
                        });
                    }
                    _ => {}
                }
                Ok(())
            })();
            if let Err(e) = result {
                alert(&e.to_string())
            }
        })
        .build(app)?;
    Ok(())
}
fn main() {
    let result = builder()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| show(app)))
        .plugin(tauri_plugin_autostart::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(
            tauri::plugin::Builder::<tauri::Wry>::new("navigation")
                .on_navigation(|_, url| {
                    url.scheme() == "tauri" && url.host_str() == Some("localhost")
                })
                .build(),
        )
        .setup(|app| {
            if let Err(error) = setup(app) {
                eprintln!("Startup failed: {error:#}");
                if std::env::var_os("AI_BOARD_DATA_DIR").is_none() {
                    alert(&format!("{error:#}"))
                }
                app.handle().exit(1);
            }
            Ok(())
        })
        .on_window_event(|w, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = w.hide();
            }
        })
        .build(tauri::generate_context!());
    match result {
        Ok(app) => app.run(|app, event| {
            if matches!(event, tauri::RunEvent::Reopen { .. }) {
                show(app)
            }
        }),
        Err(error) => {
            eprintln!("{error:?}");
            if std::env::var_os("AI_BOARD_DATA_DIR").is_none() {
                alert(&error.to_string())
            }
            std::process::exit(1)
        }
    }
}
