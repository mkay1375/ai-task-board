use super::*;
fn list(mut client: transport::Rpc) -> Result<Vec<Value>> {
    let mut params = json!({"limit":100});
    let mut cursors = HashSet::new();
    let mut all = vec![];
    loop {
        let page = client.call("project/list", params.clone())?;
        all.extend_from_slice(page["data"].as_array().context("Invalid Codex list.")?);
        let Some(next) = page["nextCursor"].as_str().filter(|s| !s.is_empty()) else {
            break;
        };
        ensure!(cursors.insert(next.to_owned()), "Repeated Codex cursor.");
        params["cursor"] = json!(next);
    }
    Ok(all)
}

pub fn projects(p: &Value) -> Result<Value> {
    let file = Path::new(home(p)?).join(".codex-global-state.json");
    let mut result = vec![];
    let mut add = |name: &Value, path: &Value| {
        if let Some(path) = path.as_str().filter(|s| absolute(s)) {
            let label = name
                .as_str()
                .filter(|s| !s.is_empty())
                .or_else(|| Path::new(path).file_name()?.to_str())
                .unwrap_or(path);
            result.push(json!({"path":path,"name":label,"projectOpenUrl":project_link(p,path)}));
        }
    };
    let remote = if p["socket"].is_string() {
        rpc(p).and_then(list)
    } else {
        Ok(vec![])
    };
    let mut found = false;
    if let Ok(entries) = &remote {
        for entry in entries {
            for root in entry["roots"].as_array().into_iter().flatten() {
                if root["path"].as_str().is_some_and(absolute) {
                    found = true;
                    add(&entry["name"], &root["path"]);
                }
            }
        }
    }
    if !found && file.exists() {
        let state: Value = serde_json::from_slice(&fs::read(file)?)?;
        if let Some(projects) = state["local-projects"].as_object() {
            let ids = if let Some(order) = state["project-order"].as_array() {
                order.iter().filter_map(Value::as_str).collect::<Vec<_>>()
            } else {
                projects.keys().map(String::as_str).collect()
            };
            for project in ids.iter().filter_map(|id| projects.get(*id)) {
                found = true;
                for root in project["rootPaths"].as_array().into_iter().flatten() {
                    add(&project["name"], root);
                }
            }
        }
        if !found {
            for root in state["electron-saved-workspace-roots"]
                .as_array()
                .into_iter()
                .flatten()
            {
                add(&Value::Null, root);
            }
        }
    } else if !found {
        remote?;
    }
    Ok(Value::Array(result))
}
