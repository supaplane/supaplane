mod chrome;

actions!(workbench, [FocusComposer, DismissSidePanel]);

use super::{
    BridgeCommand, BridgeEvent, ReviewChanged, ReviewPane, SessionEvent, SessionItem, SessionView,
    WorkspaceItem, fold, gpui,
};
use gpui::{
    component::{
        input::{InputEvent, TextareaState},
        message_scroller::MessageScrollerState,
        theme::ThemeMode,
    },
    *,
};

pub(super) enum Smoke {
    Off,
    WaitingForWorkspace,
    FirstSession,
    SecondSession { first_id: String },
    Review,
}

pub(super) struct Workbench {
    pub(super) bridge: async_channel::Sender<BridgeCommand>,
    pub(super) events: async_channel::Sender<BridgeEvent>,
    pub(super) workspaces: Vec<WorkspaceItem>,
    pub(super) sessions: Vec<(SessionItem, Entity<SessionView>)>,
    pub(super) workspace_id: Option<String>,
    pub(super) session_id: Option<String>,
    pub(super) provider: Option<String>,
    pub(super) server_id: String,
    pub(super) focus: FocusHandle,
    pub(super) navigation_open: bool,
    pub(super) inspection_open: bool,
    pub(super) starting: bool,
    pub(super) error: Option<String>,
    pub(super) smoke: Smoke,
}

impl Workbench {
    fn page(&self, id: &str) -> Option<Entity<SessionView>> {
        self.sessions
            .iter()
            .find(|(session, _)| session.id == id)
            .map(|(_, view)| view.clone())
    }

    fn active_page(&self) -> Option<Entity<SessionView>> {
        self.session_id.as_deref().and_then(|id| self.page(id))
    }

    fn select_session(&mut self, id: Option<String>, window: &mut Window, cx: &mut Context<Self>) {
        if self.session_id == id {
            return;
        }
        if let Some(view) = self.active_page() {
            view.update(cx, |view, cx| view.close_review(cx));
        }
        self.session_id = id;
        if window.viewport_size().width < px(fold::DOCKED_PANELS_WIDTH) {
            self.navigation_open = false;
        }
        self.focus.focus(window, cx);
        cx.notify();
    }

    fn select_workspace(&mut self, id: String, window: &mut Window, cx: &mut Context<Self>) {
        if self.workspace_id.as_ref() == Some(&id) {
            return;
        }
        let session = self
            .sessions
            .iter()
            .rev()
            .find(|(session, _)| session.workspace_id == id);
        self.select_session(session.map(|(session, _)| session.id.clone()), window, cx);
        self.workspace_id = Some(id);
        if window.viewport_size().width < px(fold::DOCKED_PANELS_WIDTH) {
            self.navigation_open = false;
        }
        cx.notify();
    }

    fn queue(&mut self, command: BridgeCommand, cx: &mut Context<Self>) -> bool {
        if self.bridge.try_send(command).is_ok() {
            return true;
        }
        self.error = Some("Could not reach the daemon".into());
        cx.notify();
        false
    }

    fn open_workspace(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        let picker = cx.prompt_for_paths(PathPromptOptions {
            files: false,
            directories: true,
            multiple: false,
            prompt: Some("Open workspace".into()),
        });
        let view = cx.entity().downgrade();
        window
            .spawn(cx, async move |cx| match picker.await {
                Ok(Ok(Some(paths))) => {
                    if let Some(path) = paths.first() {
                        let path = path.to_string_lossy().into_owned();
                        let _ = cx.update(|_, cx| {
                            view.update(cx, |view, cx| {
                                view.queue(BridgeCommand::OpenWorkspace { path }, cx);
                            })
                        });
                    }
                }
                Ok(Err(error)) => {
                    let _ = cx.update(|_, cx| {
                        view.update(cx, |view, cx| {
                            view.error = Some(error.to_string());
                            cx.notify();
                        })
                    });
                }
                _ => {}
            })
            .detach();
    }

    fn start_session(&mut self, cx: &mut Context<Self>) {
        if self.starting || self.provider.is_none() {
            return;
        }
        if let Some(workspace_id) = self.workspace_id.clone() {
            self.error = None;
            self.starting = self.queue(BridgeCommand::StartSession { workspace_id }, cx);
            cx.notify();
        }
    }

    fn upsert_session(
        &mut self,
        session: SessionItem,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        let status = SessionEvent::Status {
            status: session.status.clone(),
        };
        let view = if let Some((item, view)) = self
            .sessions
            .iter_mut()
            .find(|(item, _)| item.id == session.id)
        {
            view.update(cx, |page, cx| {
                page.model.clone_from(&session.model);
                page.mode.clone_from(&session.mode);
                cx.notify();
            });
            *item = session;
            view.clone()
        } else {
            let composer = cx.new(|cx| {
                TextareaState::new(window, cx)
                    .placeholder("Message the agent")
                    .submit_on_enter(true)
            });
            let scroller = cx.new(|cx| MessageScrollerState::new(0, cx));
            let view = cx.new(|cx| {
                cx.subscribe_in(
                    &composer,
                    window,
                    |view: &mut SessionView, input, event, window, cx| {
                        if matches!(event, InputEvent::PressEnter { shift: false, .. })
                            && !input.read(cx).is_composing()
                        {
                            view.submit(window, cx);
                        }
                    },
                )
                .detach();
                SessionView {
                    composer,
                    scroller,
                    bridge: self.bridge.clone(),
                    events: self.events.clone(),
                    rows: Vec::new(),
                    provider: session.provider.clone(),
                    model: session.model.clone(),
                    mode: session.mode.clone(),
                    session_id: session.id.clone(),
                    status: "Ready".into(),
                    ready: true,
                    busy: false,
                    next_prompt: 0,
                    delta_count: 0,
                    final_count: 0,
                    diff: None,
                    review: ReviewPane::Closed,
                    review_request: 0,
                    smoke: !matches!(self.smoke, Smoke::Off),
                }
            });
            cx.subscribe(&view, |_, _, _: &ReviewChanged, cx| cx.notify())
                .detach();
            self.sessions.push((session, view.clone()));
            view
        };
        view.update(cx, |view, cx| view.receive(status, window, cx));
    }

    pub(super) fn receive(
        &mut self,
        event: BridgeEvent,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        match event {
            BridgeEvent::Ready {
                provider,
                server_id,
            } => {
                self.provider = Some(provider);
                self.server_id = server_id;
            }
            BridgeEvent::Workspace { workspace } => {
                if let Some(item) = self
                    .workspaces
                    .iter_mut()
                    .find(|item| item.id == workspace.id)
                {
                    *item = workspace;
                } else {
                    self.workspaces.push(workspace);
                }
            }
            BridgeEvent::WorkspaceSelected { id } => {
                self.select_workspace(id, window, cx);
                if matches!(self.smoke, Smoke::WaitingForWorkspace) {
                    self.smoke = Smoke::FirstSession;
                    self.start_session(cx);
                }
            }
            BridgeEvent::Session { session, selected } => {
                let id = session.id.clone();
                let workspace_id = session.workspace_id.clone();
                let idle = session.status == "idle";
                self.upsert_session(session, window, cx);
                if selected {
                    self.starting = false;
                    self.select_workspace(workspace_id, window, cx);
                    self.select_session(Some(id.clone()), window, cx);
                    if matches!(
                        self.smoke,
                        Smoke::FirstSession | Smoke::SecondSession { .. }
                    ) {
                        let page = self.active_page().expect("selected fixture session");
                        page.update(cx, |view, cx| {
                            view.composer.update(cx, |input, cx| {
                                input.set_value("Verify the native session", window, cx)
                            });
                        });
                        window
                            .spawn(cx, async move |cx| {
                                cx.update(|window, cx| {
                                    window.draw(cx).clear(cx);
                                    window
                                        .dispatch_keystroke(Keystroke::parse("cmd-l").unwrap(), cx);
                                    assert!(
                                        page.read(cx)
                                            .composer
                                            .read(cx)
                                            .focus_handle(cx)
                                            .is_focused(window)
                                    );
                                    window.draw(cx).clear(cx);
                                    window
                                        .dispatch_keystroke(Keystroke::parse("enter").unwrap(), cx);
                                })
                                .expect("fixture window is open");
                            })
                            .detach();
                    }
                } else if idle && self.session_id.as_ref() == Some(&id) {
                    self.verify_switching(id, window, cx);
                }
            }
            BridgeEvent::SessionEvent { session_id, event } => {
                if let Some(view) = self.page(&session_id) {
                    view.update(cx, |view, cx| view.receive(event, window, cx));
                }
                return;
            }
            BridgeEvent::Error { message } => {
                if !matches!(self.smoke, Smoke::Off) {
                    eprintln!("GPUI smoke bridge error: {message}");
                }
                self.error = Some(message);
                self.starting = false;
            }
            BridgeEvent::Disconnected => {
                self.provider = None;
                self.starting = false;
                for (_, view) in &self.sessions {
                    view.update(cx, |view, cx| {
                        view.receive(SessionEvent::Disconnected, window, cx)
                    });
                }
            }
        }
        cx.notify();
    }

    fn verify_switching(&mut self, id: String, window: &mut Window, cx: &mut Context<Self>) {
        if matches!(
            self.smoke,
            Smoke::Off | Smoke::Review | Smoke::WaitingForWorkspace
        ) {
            return;
        }
        let Some(view) = self.page(&id) else { return };
        let session = view.read(cx);
        if session.rows.len() != 2 || session.delta_count != 2 || session.final_count != 1 {
            return;
        }
        match &self.smoke {
            Smoke::FirstSession => {
                self.smoke = Smoke::SecondSession { first_id: id };
                view.update(cx, |view, cx| {
                    view.composer.update(cx, |input, cx| {
                        input.set_value("Draft in the first session", window, cx)
                    })
                });
                self.start_session(cx);
            }
            Smoke::SecondSession { first_id } if first_id != &id => {
                let first_id = first_id.clone();
                self.smoke = Smoke::Review;
                self.select_session(Some(first_id), window, cx);
                let page = self.active_page().expect("first session retained");
                let session = page.read(cx);
                assert_eq!(session.rows.len(), 2);
                assert_eq!(
                    session.composer.read(cx).value().as_ref(),
                    "Draft in the first session"
                );
                fold::set_theme(ThemeMode::Light, cx);
                self.show_review(cx);
            }
            _ => {}
        }
    }
}
