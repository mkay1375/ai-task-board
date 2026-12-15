use anyhow::{ensure, Context, Result};
use serde_json::json;
use std::{
    io::{BufRead, BufReader, Write},
    net::TcpListener,
    thread,
    time::Duration,
};
use tauri::test::{mock_builder, mock_context, noop_assets};
use tauri_plugin_updater::{Error, UpdaterExt};

// Public verification vector for b"test" from minisign-verify's verify()
// test, encoded as Tauri expects. No signing key or executable payload.
const PUBLIC_KEY:&str="dW50cnVzdGVkIGNvbW1lbnQ6IHRlc3QKUldRZjZMUkNHQTlpNTNtbFllY080SXpUNTFUR1Bwdld1Y05TQ2gxQ0JNMFFUYUxuNzNZN0dGTzM=";
const SIGNATURE:&str="dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIG1pbmlzaWduIHNlY3JldCBrZXkKUldRZjZMUkNHQTlpNTlTTE9GeHo2Tnh2QVNYREplUnR1Wnlrd1FlcGJERUd0ODdpZzFCTnBXYVZXdU5ybTczWWlJaUpicTcxV2krZFA5ZUtMOE9DMzUxdndJYXNTU2JYeHdBPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNTU1Nzc5OTY2CWZpbGU6dGVzdApRdEtNWFd5WWN3ZHBaQWxQRjd0RTJFTkprUmQxdWp2S2psajFtOVJ0SFRCblpQYTVXS1U1dVdSczVHb1A1TS9WcUU4MVFGdU1LSTVrL1NmTlFVYU9BQT09";

#[test]
fn reject_tampered_download_before_installation() -> Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let base = format!("http://{}", listener.local_addr()?);
    let manifest =
        json!({"version":"99.0.0","url":format!("{base}/archive"),"signature":SIGNATURE});
    let server = thread::spawn(move || -> Result<()> {
        for (path, body) in [
            ("/feed", manifest.to_string()),
            ("/archive", "Test".to_owned()),
        ] {
            let (mut stream, _) = listener.accept()?;
            stream.set_read_timeout(Some(Duration::from_secs(5)))?;
            let mut lines = BufReader::new(&stream).lines();
            ensure!(lines
                .next()
                .context("Missing request")??
                .starts_with(&format!("GET {path} ")));
            for line in lines {
                if line?.is_empty() {
                    break;
                }
            }
            write!(
                stream,
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            )?;
        }
        Ok(())
    });
    let mut context = mock_context(noop_assets());
    // Only this in-memory test app accepts HTTP for the loopback feed.
    context.config_mut().plugins.0.insert(
        "updater".into(),
        json!({
            "pubkey":PUBLIC_KEY,
            "dangerousInsecureTransportProtocol":true
        }),
    );
    let app = mock_builder()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .build(context)?;
    let updater = app
        .updater_builder()
        .no_proxy()
        .timeout(Duration::from_secs(5))
        .endpoints(vec![format!("{base}/feed").parse()?])?
        .build()?;
    tauri::async_runtime::block_on(async {
        let update = updater.check().await?.context("Missing update")?;
        // The unmodified payload must pass, ruling out a malformed test signature.
        update.verify(b"test")?;
        let mut size = 0;
        let result = update.download(|n, _| size += n, || {}).await;
        assert_eq!(size, 4);
        assert!(matches!(result, Err(Error::Minisign(_))), "{result:?}");
        Ok::<_, anyhow::Error>(())
    })?;
    server.join().unwrap()
}
