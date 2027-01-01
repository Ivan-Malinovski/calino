//! One foreground ntfy stream. Never share the DAV HTTP plugin's cookie jar.
use reqwest::{Client, Url, redirect::Policy};
use std::{sync::Mutex, time::Duration};
use tauri::{State, WebviewWindow, ipc::Channel};
use tokio::sync::oneshot;

#[derive(Default)]
pub struct Stream(Mutex<Option<(String, oneshot::Sender<()>)>>);

impl Stream {
    // A reloaded webview loses both its JS channel and its session keys.
    pub fn reset(&self) {
        if let Ok(mut current) = self.0.lock() {
            *current = None;
        }
    }
}

fn stream_url(endpoint: &str) -> Result<Url, ()> {
    let mut url = Url::parse(endpoint).map_err(|_| ())?;
    let topic = url.path().strip_prefix("/up").ok_or(())?;
    if url.scheme() != "https"
        || endpoint != format!("{}{}", url.origin().ascii_serialization(), url.path())
        || topic.len() != 12
        || !topic
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
    {
        return Err(());
    }
    url.set_path(&format!("{}/sse", url.path()));
    Ok(url)
}

// ntfy emits one JSON data line per event. Bound incomplete and multi-line frames.
#[derive(Default)]
struct Frames(Vec<u8>);
impl Frames {
    fn feed(
        &mut self,
        bytes: &[u8],
        mut emit: impl FnMut(&str) -> Result<(), ()>,
    ) -> Result<(), ()> {
        for &byte in bytes {
            if self.0.len() >= 8192 {
                return Err(());
            }
            self.0.push(byte);
            if self.0.ends_with(b"\n\n") || self.0.ends_with(b"\r\n\r\n") {
                let frame = std::str::from_utf8(&self.0).map_err(|_| ())?;
                let mut lines = frame.lines().filter_map(|line| line.strip_prefix("data:"));
                if let Some(data) = lines.next() {
                    if lines.next().is_some() {
                        return Err(());
                    }
                    emit(data.trim_start())?;
                }
                self.0.clear();
            }
        }
        Ok(())
    }
}

async fn verify_provider(client: &Client, url: &Url) -> Result<(), ()> {
    let mut probe = url.clone();
    probe.set_path(url.path().strip_suffix("/sse").ok_or(())?);
    probe.set_query(Some("up=1"));
    let mut response = client
        .get(probe)
        .timeout(Duration::from_secs(12))
        .send()
        .await
        .map_err(|_| ())?;
    if response.status() != 200 {
        return Err(());
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| ())? {
        if body.len() + chunk.len() > 1024 {
            return Err(());
        }
        body.extend_from_slice(&chunk);
    }
    let value: serde_json::Value = serde_json::from_slice(&body).map_err(|_| ())?;
    if value["unifiedpush"]["version"] != 1 {
        return Err(());
    }
    Ok(())
}

async fn listen(url: Url, events: Channel<String>) -> Result<(), ()> {
    let client = Client::builder()
        .https_only(true)
        .redirect(Policy::none())
        .connect_timeout(Duration::from_secs(10))
        .read_timeout(Duration::from_secs(90))
        .build()
        .map_err(|_| ())?;
    verify_provider(&client, &url).await?;
    let mut response = client
        .get(url)
        .header("Accept", "text/event-stream")
        .send()
        .await
        .map_err(|_| ())?;
    if response.status() != 200
        || response
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.split(';').next())
            != Some("text/event-stream")
    {
        return Err(());
    }
    let mut frames = Frames::default();
    let mut since = tokio::time::Instant::now();
    let mut count = 0;
    while let Some(chunk) = response.chunk().await.map_err(|_| ())? {
        if since.elapsed() >= Duration::from_secs(1) {
            since = tokio::time::Instant::now();
            count = 0;
        }
        frames.feed(&chunk, |data| {
            count += 1;
            if count > 16 {
                return Err(());
            }
            events.send(data.to_owned()).map_err(|_| ())
        })?;
    }
    Err(())
}

#[tauri::command]
pub async fn ntfy_stream(
    window: WebviewWindow,
    state: State<'_, Stream>,
    id: String,
    endpoint: String,
    events: Channel<String>,
) -> Result<(), ()> {
    if window.label() != "main" || id.len() > 64 {
        return Err(());
    }
    let url = stream_url(&endpoint)?;
    let (cancel, stop) = oneshot::channel();
    {
        let mut current = state.0.lock().map_err(|_| ())?;
        if current.is_some() {
            return Err(());
        }
        *current = Some((id.clone(), cancel));
    }
    let result = tokio::select! {
        _ = stop => Ok(()),
        result = listen(url, events) => result,
    };
    clear(&state, &id)?;
    result
}

fn clear(state: &Stream, id: &str) -> Result<(), ()> {
    let mut current = state.0.lock().map_err(|_| ())?;
    if current.as_ref().is_some_and(|(key, _)| key == id) {
        *current = None;
    }
    Ok(())
}

#[tauri::command]
pub fn stop_ntfy(window: WebviewWindow, state: State<'_, Stream>, id: String) -> Result<(), ()> {
    if window.label() != "main" {
        return Err(());
    }
    clear(&state, &id)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_opaque_https_topics() {
        let endpoint = "https://notify.invalid/up0123456789_-";
        assert_eq!(
            stream_url(endpoint).unwrap().as_str(),
            format!("{endpoint}/sse")
        );
        for bad in [
            "http://notify.invalid/up0123456789_-",
            "https://user@notify.invalid/up0123456789_-",
            "https://notify.invalid/up0123456789_-?x",
            "https://notify.invalid/up0123456789/a",
        ] {
            assert!(stream_url(bad).is_err());
        }
    }
    #[test]
    fn stale_stop_does_not_cancel_new_stream() {
        let state = Stream::default();
        let (cancel, mut stop) = oneshot::channel();
        *state.0.lock().unwrap() = Some(("current".to_owned(), cancel));
        clear(&state, "previous").unwrap();
        assert_eq!(stop.try_recv(), Err(oneshot::error::TryRecvError::Empty));
        clear(&state, "current").unwrap();
        assert_eq!(stop.try_recv(), Err(oneshot::error::TryRecvError::Closed));
    }

    #[test]
    fn fragmented_bounded_sse() {
        let mut frames = Frames::default();
        let mut out = vec![];
        for part in b"event: open\r\ndata: {}\r\n\r\ndata: 42\n\n".chunks(3) {
            frames
                .feed(part, |data| {
                    out.push(data.to_owned());
                    Ok(())
                })
                .unwrap();
        }
        assert_eq!(out, ["{}", "42"]);
        assert!(frames.feed(&[b'a'; 8193], |_| Ok(())).is_err());
    }
}
