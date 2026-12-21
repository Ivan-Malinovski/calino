//! Wayland shortcuts belong to the desktop, not the XWayland key grabber.
use crate::shortcuts::{DesktopState, activate};
use ashpd::desktop::{
    Session,
    global_shortcuts::{GlobalShortcuts, NewShortcut},
};
use futures_util::StreamExt;
use tauri::{AppHandle, Manager};
use tokio::sync::Mutex;

type Binding = Session<'static, GlobalShortcuts<'static>>;
#[derive(Default)]
pub struct State(Mutex<Option<(Binding, String)>>);

pub async fn backend() -> &'static str {
    let Ok(portal) = GlobalShortcuts::new().await else {
        return "manual";
    };
    match portal.get_property::<u32>("version").await {
        Ok(1) => "portal1",
        Ok(2..) => "portal",
        _ => "manual",
    }
}

pub async fn update(
    app: AppHandle,
    labels: [String; 2],
    configure: bool,
    enabled: bool,
) -> Result<(), String> {
    let state = app.state::<DesktopState>();
    let mut slot = state.portal.0.lock().await;
    if !enabled {
        if let Some((session, _)) = slot.as_ref() {
            session.close().await.map_err(|e| e.to_string())?;
            *slot = None;
        }
        return Ok(());
    }
    let portal = GlobalShortcuts::new().await.map_err(|e| e.to_string())?;
    if let Some((session, _)) = slot.as_ref() {
        if configure {
            portal
                .configure_shortcuts(session, None, None)
                .await
                .map_err(|e| e.to_string())?;
        }
        return Ok(());
    }
    let session = portal.create_session().await.map_err(|e| e.to_string())?;
    let path = serde_json::to_value(&session)
        .map_err(|e| e.to_string())?
        .as_str()
        .ok_or("Invalid portal session")?
        .to_owned();
    match listen(
        &portal,
        &session,
        app.clone(),
        path.clone(),
        labels,
        configure,
    )
    .await
    {
        Ok(()) => {
            *slot = Some((session, path));
            Ok(())
        }
        Err(e) => {
            let _ = session.close().await;
            Err(e.to_string())
        }
    }
}

async fn listen(
    portal: &GlobalShortcuts<'static>,
    session: &Binding,
    app: AppHandle,
    path: String,
    labels: [String; 2],
    configure: bool,
) -> Result<(), ashpd::Error> {
    // Never initiate a new permission dialog silently if a previous grant was revoked.
    if !configure {
        let saved = portal.list_shortcuts(session).await?.response()?;
        if saved.shortcuts().is_empty() {
            return Err(ashpd::Error::NoResponse);
        }
    }
    let mut activated = portal.receive_activated().await?;
    let mut closed = session.receive_closed().await?;
    let [toggle, mini] = labels;
    let actions = [
        NewShortcut::new("toggle", toggle),
        NewShortcut::new("mini", mini),
    ];
    portal
        .bind_shortcuts(session, &actions, None)
        .await?
        .response()?;
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::select! {
                _ = closed.next() => break,
                signal = activated.next() => {
                    let Some(signal) = signal else {break};
                    if signal.session_handle().as_str() != path {continue;}
                    match signal.shortcut_id() {
                        "toggle" => activate(&app,false,true),
                        "mini" => activate(&app,true,true),
                        _ => (),
                    }
                }
            }
        }
        let state = app.state::<DesktopState>();
        let mut slot = state.portal.0.lock().await;
        if slot.as_ref().is_some_and(|(_, id)| id == &path) {
            *slot = None;
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.eval("window.dispatchEvent(new Event('calino-portal-closed'))");
            }
        }
    });
    Ok(())
}
