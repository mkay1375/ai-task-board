use super::*;
use std::{
    io::{BufRead, BufReader, Write},
    os::unix::{
        fs::{FileTypeExt, MetadataExt},
        net::UnixStream,
    },
    process::{Child, Stdio},
    sync::mpsc::{self, Receiver},
    time::{Duration, Instant},
};
use tungstenite::{Message, WebSocket};

const TIMEOUT: Duration = Duration::from_secs(8);

enum Channel {
    Socket(Box<WebSocket<UnixStream>>),
    Cli(Child, Receiver<String>),
}
impl Drop for Channel {
    fn drop(&mut self) {
        if let Self::Cli(child, _) = self {
            child.stdin.take();
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

pub struct Rpc {
    channel: Channel,
    id: u64,
    pub completed: Option<Value>,
    pub answer: Option<String>,
    pub watching: Option<Value>,
}

pub(super) fn socket(p: &Value) -> Result<PathBuf> {
    let home = home(p)?;
    Ok(if let Some(s) = p["socket"].as_str() {
        ensure!(absolute(s), "Use an absolute App Server socket path.");
        PathBuf::from(s)
    } else {
        Path::new(home).join("app-server-control/app-server-control.sock")
    })
}

fn websocket(path: &Path) -> Result<Channel> {
    let meta = fs::metadata(path).with_context(|| {
        format!(
            "Start the shared Codex App Server. Missing socket at {}.",
            path.display()
        )
    })?;
    // SAFETY: geteuid takes no arguments and has no preconditions.
    ensure!(
        meta.file_type().is_socket() && meta.uid() == unsafe { libc::geteuid() },
        "Expected a Unix socket owned by this user."
    );
    let stream = UnixStream::connect(path)
        .context("Could not connect to the selected shared Codex App Server.")?;
    stream.set_read_timeout(Some(TIMEOUT))?;
    stream.set_write_timeout(Some(TIMEOUT))?;
    let (socket, _) = tungstenite::client("ws://localhost/rpc", stream)
        .map_err(|e| anyhow::anyhow!("App Server WebSocket handshake failed: {e}"))?;
    Ok(Channel::Socket(Box::new(socket)))
}

fn cli(p: &Value) -> Result<Channel> {
    let bin = variable("AI_BOARD_CODEX_BIN")
        .map(PathBuf::from)
        .or_else(|| desktop::cli().ok())
        .unwrap_or_else(|| PathBuf::from("codex"));
    let mut child = Command::new(bin)
        .args(["app-server", "--stdio"])
        .env("CODEX_HOME", home(p)?)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .context("Install ChatGPT or set AI_BOARD_CODEX_BIN to your Codex CLI path.")?;
    let stdout = child.stdout.take().unwrap();
    let (tx, rx) = mpsc::sync_channel(16);
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if tx.send(line).is_err() {
                break;
            }
        }
    });
    Ok(Channel::Cli(child, rx))
}

pub fn rpc(p: &Value, experimental: bool) -> Result<Rpc> {
    let path = socket(p)?;
    let channel = if p["socket"].is_null() && !path.exists() {
        cli(p)?
    } else {
        websocket(&path)?
    };
    Rpc::initialize(channel, experimental)
}

#[derive(Debug)]
pub(super) struct Rejected(String);
impl std::fmt::Display for Rejected {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}
impl std::error::Error for Rejected {}

impl Rpc {
    pub(super) fn shared(path: &Path) -> Result<Self> {
        Self::initialize(websocket(path)?, false)
    }
    fn initialize(channel: Channel, experimental: bool) -> Result<Self> {
        let mut rpc = Self {
            channel,
            id: 0,
            completed: None,
            answer: None,
            watching: None,
        };
        let mut info =
            json!({"clientInfo":{"name":"ai_task_board","version":env!("CARGO_PKG_VERSION")}});
        if experimental {
            info["capabilities"] = json!({"experimentalApi":true});
        }
        rpc.call("initialize", info)?;
        rpc.send(json!({"method":"initialized"}))?;
        Ok(rpc)
    }
    fn send(&mut self, packet: Value) -> Result<()> {
        match &mut self.channel {
            Channel::Socket(ws) => ws.send(Message::text(packet.to_string()))?,
            Channel::Cli(child, _) => writeln!(
                child.stdin.as_mut().context("Codex disconnected.")?,
                "{packet}"
            )?,
        }
        Ok(())
    }
    fn receive(&mut self, deadline: Option<Instant>) -> Result<Value> {
        loop {
            let timeout = deadline.map(|d| d.saturating_duration_since(Instant::now()));
            ensure!(timeout != Some(Duration::ZERO), "Codex request timed out.");
            let text = match &mut self.channel {
                Channel::Socket(ws) => {
                    ws.get_mut().set_read_timeout(timeout)?;
                    match ws.read()? {
                        Message::Text(s) => s.to_string(),
                        Message::Binary(s) => String::from_utf8(s.to_vec())?,
                        Message::Close(_) => bail!("Codex disconnected."),
                        _ => continue,
                    }
                }
                Channel::Cli(_, rx) => rx
                    .recv_timeout(timeout.unwrap_or(TIMEOUT))
                    .context("Codex timed out or disconnected.")?,
            };
            let msg: Value = serde_json::from_str(&text)?;
            if msg.get("method").is_some() {
                if let Some(id) = msg.get("id") {
                    self.send(json!({"id":id,"error":{"code":-32601,"message":"Interactive requests must be handled in Codex."}}))?;
                } else if self.watching.as_ref() == Some(&msg["params"]["threadId"]) {
                    let params = &msg["params"];
                    if msg["method"] == "turn/completed" {
                        self.completed = Some(params["turn"].clone());
                    } else if msg["method"] == "item/completed"
                        && params["item"]["type"] == "agentMessage"
                    {
                        self.answer = params["item"]["text"].as_str().map(str::to_owned);
                    }
                }
            }
            return Ok(msg);
        }
    }
    pub(super) fn wait(&mut self, deadline: Option<Instant>) -> Result<()> {
        while self.completed.is_none() {
            self.receive(deadline)?;
        }
        Ok(())
    }
    pub fn call(&mut self, method: &str, params: Value) -> Result<Value> {
        self.id += 1;
        self.send(json!({"id":self.id,"method":method,"params":params}))?;
        let deadline = Instant::now() + TIMEOUT;
        loop {
            let msg = self.receive(Some(deadline))?;
            if msg.get("method").is_some() || msg["id"] != self.id {
                continue;
            }
            if !msg["error"].is_null() {
                return Err(Rejected(
                    msg["error"]["message"]
                        .as_str()
                        .unwrap_or("Codex rejected the request.")
                        .to_owned(),
                )
                .into());
            }
            return msg
                .get("result")
                .cloned()
                .context("Missing Codex response.");
        }
    }
}
