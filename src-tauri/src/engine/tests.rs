use super::*;
use crate::storage::Store;
use std::sync::atomic::{AtomicU64, Ordering};
fn request(engine: &Arc<Engine>, command: &str, id: &str, body: Value) -> Result<Value> {
    let input =
        serde_json::from_value(json!({"id":id,"todo":command.contains("todo"),"body":body}))?;
    engine.execute(command, input)
}
#[test]
fn legacy_short_answer_examples() -> Result<()> {
    let cases: Vec<Value> = serde_json::from_str(include_str!(
        "../../../frontend/e2e/contracts/auto-resolve.json"
    ))?;
    for case in cases {
        let mut row = case["input"].clone();
        reconcile(
            &mut row,
            &case["previous"],
            &Settings::default(),
            case["now"].as_i64().unwrap(),
        );
        assert_eq!(row["autoResolve"], case["expected"]);
    }
    Ok(())
}
#[test]
fn profile_identity_and_concurrent_edits() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let mut b = Board::new(Store::open(dir.path(), None)?)?;
    b.profiles = vec![
        json!({"id":"demo","enabled":true,"name":"Demo"}),
        json!({"id":"second","enabled":true,"name":"Second"}),
    ];
    for p in &b.profiles {
        let task =
            json!({"instanceId":p["id"],"threadId":"same","title":"Sample","updatedAt":now()/1000});
        b.merge(p, vec![task], &HashMap::new())?;
    }
    let demo = b.find(false, "demo-same")?;
    let second = b.find(false, "second-same")?;
    assert_ne!(demo["id"], second["id"]);
    let stale = index(b.visible()?);
    let rev = Arc::new(AtomicU64::new(0));
    let counter = rev.clone();
    let e = Arc::new(Engine {
        state: Mutex::new(b),
        change: Box::new(move |n| {
            counter.store(n, Ordering::SeqCst);
        }),
        notify: Box::new(|| {}),
        local: mpsc::sync_channel(1).0,
        git: mpsc::sync_channel(1).0,
        refresh_remote: Default::default(),
    });
    let id = text(&demo["id"]);
    request(&e, "later", id, json!({"later":true}))?;
    request(&e, "rename", id, json!({"title":"New name"}))?;
    request(&e, "note", id, json!({"note":" Private "}))?;
    {
        let b = e.lock();
        b.merge(&b.profiles[0],vec![json!({"instanceId":"demo","threadId":"same","title":"Changed","codexStatus":"Codex running"})],&stale)?;
    }
    let snap = request(&e, "board", "", Value::Null)?;
    assert_eq!(snap["tasks"][0]["title"], "New name");
    assert_eq!(snap["tasks"][0]["later"], true);
    assert_eq!(snap["tasks"][0]["note"], "Private");
    assert_eq!(snap["revision"], rev.load(Ordering::SeqCst));
    assert!(request(&e, "cancel_auto_resolve", id, json!({"turnId":"stale"})).is_err());
    let undo = request(&e, "later", id, json!({"later":false}))?;
    assert_eq!(undo["tasks"][0]["later"], false);
    let draft = request(
        &e,
        "create_todo",
        "",
        json!({"title":"Test","prompt":"secret","cwd":"/workspace/demo-project","skills":[],"instanceId":"demo"}),
    )?;
    let input = text(&draft["id"]);
    let list = e.lock().snapshot()?;
    assert!(list["todos"][0].get("prompt").is_none());
    assert_eq!(
        request(&e, "todo_detail", input, Value::Null)?["prompt"],
        "secret"
    );
    request(&e, "remove_todo", input, Value::Null)?;
    assert!(e.lock().snapshot()?["todos"].as_array().unwrap().is_empty());
    let layout = request(
        &e,
        "column_layout",
        "",
        json!({"collapsedColumns":["later","later"]}),
    )?;
    assert_eq!(layout["columnLayout"]["collapsedColumns"], json!(["later"]));
    drop(e);
    let reopened = Store::open(dir.path(), None)?;
    assert_eq!(reopened.rows("tasks")?[0]["note"], "Private");
    assert_eq!(reopened.setting("column-layout")?["revision"], 1);
    Ok(())
}
#[test]
fn webview_note_contract() -> Result<()> {
    let input: Input =
        serde_json::from_str(include_str!("../../../frontend/e2e/contracts/note.json"))?;
    assert_eq!(input.id.as_deref(), Some("demo-running"));
    assert!(!input.todo);
    assert_eq!(input.body["note"], "Keep the same appearance.");
    Ok(())
}
