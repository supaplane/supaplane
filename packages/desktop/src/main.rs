mod fold;
mod workbench;

use fold::Fold;

use workbench::{Smoke, Workbench};

use gpui::{
    base::Disableable as _,
    component::{
        Icon,
        button::{Button, ButtonVariants as _},
        input::{Textarea, TextareaState},
        message_scroller::{MessageScroller, MessageScrollerState},
        text::{TextView, TextViewState},
        theme::ThemeMode,
    },
    prelude::*,
    *,
};
use gpui_kit as gpui;
use gpui_webview::WebView;
use serde::{Deserialize, Serialize};
use std::{
    io::{BufRead, BufReader, Write},
    process::{Command, Stdio},
    time::Duration,
};

#[derive(Clone, Deserialize)]
struct WorkspaceItem {
    id: String,
    label: String,
    branch: Option<String>,
    cwd: String,
    repository: Option<String>,
    freshness: String,
}

#[derive(Clone, Deserialize)]
struct SessionItem {
    id: String,
    workspace_id: String,
    title: String,
    provider: String,
    status: String,
    model: Option<String>,
    mode: Option<String>,
    #[serde(default)]
    #[allow(dead_code)]
    project_id: Option<String>,
    #[serde(default)]
    #[allow(dead_code)]
    role: Option<String>,
    #[serde(default)]
    #[allow(dead_code)]
    coordinator_session_id: Option<String>,
    #[serde(default)]
    #[allow(dead_code)]
    parent_session_id: Option<String>,
    #[serde(default)]
    #[allow(dead_code)]
    target_session_id: Option<String>,
    #[serde(default)]
    #[allow(dead_code)]
    latest_report_kind: Option<String>,
    #[serde(default)]
    #[allow(dead_code)]
    latest_report_summary: Option<String>,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum BridgeEvent {
    Ready {
        provider: String,
        server_id: String,
    },
    Workspace {
        #[serde(flatten)]
        workspace: WorkspaceItem,
    },
    WorkspaceSelected {
        id: String,
    },
    Session {
        #[serde(flatten)]
        session: SessionItem,
        selected: bool,
    },
    SessionEvent {
        session_id: String,
        event: SessionEvent,
    },
    Error {
        message: String,
    },
    Disconnected,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum SessionEvent {
    Delta { id: String, text: String },
    Final { id: String, text: String },
    Status { status: String },
    Error { message: String },
    DiffAvailable { id: String, path: String },
    ReviewPage { url: String, request: u64 },
    ReviewError { message: String, request: u64 },
    ReviewRendered { layout: String, request: u64 },
    Disconnected,
}

#[derive(Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum BridgeCommand {
    OpenWorkspace {
        path: String,
    },
    StartSession {
        workspace_id: String,
    },
    Prompt {
        session_id: String,
        text: String,
    },
    OpenReview {
        session_id: String,
        id: String,
        request: u64,
        light: bool,
    },
    Abort {
        session_id: String,
    },
    CloseReview,
}

enum ReviewPane {
    Closed,
    Loading(String),
    Open { webview: Entity<WebView> },
    Failed(String),
}

struct TranscriptRow {
    id: String,
    author: &'static str,
    markdown: Entity<TextViewState>,
}

struct SessionView {
    composer: Entity<TextareaState>,
    scroller: Entity<MessageScrollerState>,
    bridge: async_channel::Sender<BridgeCommand>,
    events: async_channel::Sender<BridgeEvent>,
    diff: Option<(String, String)>,
    review: ReviewPane,
    review_request: u64,
    smoke: bool,
    rows: Vec<TranscriptRow>,
    provider: String,
    model: Option<String>,
    mode: Option<String>,
    session_id: String,
    status: String,
    ready: bool,
    busy: bool,
    next_prompt: usize,
    delta_count: usize,
    final_count: usize,
}

impl SessionView {
    fn add_row(&mut self, id: String, author: &'static str, text: &str, cx: &mut Context<Self>) {
        let markdown = cx.new(|cx| TextViewState::markdown(text, cx));
        self.rows.push(TranscriptRow {
            id,
            author,
            markdown,
        });
        self.scroller.update(cx, |state, cx| state.append(1, cx));
    }

    fn submit(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if !self.ready || self.busy {
            return;
        }
        let value = self.composer.read(cx).value();
        let prompt = value.trim();
        if prompt.is_empty() {
            return;
        }
        if self
            .bridge
            .try_send(BridgeCommand::Prompt {
                session_id: self.session_id.clone(),
                text: prompt.to_owned(),
            })
            .is_err()
        {
            self.status = "The daemon connection ended".into();
            self.ready = false;
            cx.notify();
            return;
        }
        self.next_prompt += 1;
        self.add_row(format!("prompt-{}", self.next_prompt), "You", prompt, cx);
        self.composer
            .update(cx, |input, cx| input.set_value("", window, cx));
        self.busy = true;
        self.status = "Sending prompt…".into();
        self.scroller
            .update(cx, |state, cx| state.scroll_to_end(cx));
        cx.notify();
    }

    fn open_review(&mut self, cx: &mut Context<Self>) {
        let Some((id, path)) = &self.diff else { return };
        self.review_request += 1;
        let command = BridgeCommand::OpenReview {
            session_id: self.session_id.clone(),
            id: id.clone(),
            request: self.review_request,
            light: matches!(gpui::component::Theme::global(cx).mode, ThemeMode::Light),
        };
        self.review = if self.bridge.try_send(command).is_ok() {
            ReviewPane::Loading(path.clone())
        } else {
            ReviewPane::Failed("Could not request the diff".into())
        };
        cx.emit(ReviewChanged);
        cx.notify();
    }

    fn close_review(&mut self, cx: &mut Context<Self>) {
        if matches!(&self.review, ReviewPane::Closed) {
            return;
        }
        if let ReviewPane::Open { webview, .. } = &self.review {
            if let Err(error) = webview.read(cx).set_visible(false) {
                eprintln!("Hiding the review pane failed: {error}");
            }
        }
        self.review_request += 1;
        self.review = ReviewPane::Closed;
        let _ = self.bridge.try_send(BridgeCommand::CloseReview);
        cx.emit(ReviewChanged);
        cx.notify();
    }

    fn load_review(&mut self, url: String, window: &mut Window, cx: &mut Context<Self>) {
        if !matches!(&self.review, ReviewPane::Loading(_)) {
            return;
        }
        let allowed = url.clone();
        let destination = if self.smoke {
            format!("{url}#smoke")
        } else {
            url
        };
        let sender = self.events.clone();
        let smoke = self.smoke;
        let review_request = self.review_request;
        let session_id = self.session_id.clone();
        let builder = wry::WebViewBuilder::new()
            .with_incognito(true)
            .with_url(&destination)
            .with_navigation_handler(move |candidate| candidate.split('#').next() == Some(&allowed))
            .with_new_window_req_handler(|_, _| wry::NewWindowResponse::Deny)
            .with_ipc_handler(move |request| {
                let event = match request.body().as_str() {
                    "review:split" if smoke => SessionEvent::ReviewRendered {
                        layout: "split".into(),
                        request: review_request,
                    },
                    "review:unified" if smoke => SessionEvent::ReviewRendered {
                        layout: "unified".into(),
                        request: review_request,
                    },
                    "review:error" => SessionEvent::ReviewError {
                        message: "The diff could not be loaded".into(),
                        request: review_request,
                    },
                    _ => return,
                };
                let _ = sender.try_send(BridgeEvent::SessionEvent {
                    session_id: session_id.clone(),
                    event,
                });
            });
        self.review = match WebView::build(builder, window, cx) {
            Ok(webview) => ReviewPane::Open {
                webview: cx.new(|_| webview),
            },
            Err(error) => ReviewPane::Failed(format!("Could not open the diff: {error}")),
        };
        cx.emit(ReviewChanged);
        self.scroller.update(cx, |state, cx| state.remeasure(cx));
    }

    fn verify_review(&mut self, layout: &str, cx: &mut Context<Self>) {
        let ReviewPane::Open { webview, .. } = &self.review else {
            return;
        };
        if layout == "split" {
            webview
                .read(cx)
                .raw()
                .evaluate_script("document.getElementById('diff-layout').click()")
                .expect("switch Pierre to unified layout");
        } else if layout == "unified" {
            self.close_review(cx);
            println!(
                "GPUI smoke passed: two isolated sessions, composer shortcuts, retained draft, streamed replies, changed-file selection, and highlighted split and unified diffs in light mode"
            );
            cx.quit();
        }
    }

    fn response(&mut self, id: String, text: String, append: bool, cx: &mut Context<Self>) {
        if let Some((index, row)) = self
            .rows
            .iter()
            .enumerate()
            .find(|(_, row)| row.author == "Agent" && row.id == id)
        {
            row.markdown.update(cx, |document, cx| {
                if append {
                    document.push_str(&text, cx);
                } else {
                    document.set_text(&text, cx);
                }
            });
            self.scroller
                .update(cx, |state, cx| state.remeasure_items(index..index + 1, cx));
        } else {
            self.add_row(id, "Agent", &text, cx);
        }
    }

    fn receive(&mut self, event: SessionEvent, window: &mut Window, cx: &mut Context<Self>) {
        match event {
            SessionEvent::Delta { id, text } => {
                self.delta_count += 1;
                self.response(id, text, true, cx);
            }
            SessionEvent::Final { id, text } => {
                self.final_count += 1;
                self.response(id, text, false, cx);
            }
            SessionEvent::Status { status } => {
                self.busy = matches!(status.as_str(), "running" | "waiting");
                self.status = match status.as_str() {
                    "running" => "Agent is working…".into(),
                    "idle" | "done" => "Ready".into(),
                    _ => status,
                };
            }
            SessionEvent::DiffAvailable { id, path } => {
                self.diff = Some((id, path));
                cx.emit(ReviewChanged);
            }
            SessionEvent::ReviewPage { url, request } => {
                if request == self.review_request {
                    self.load_review(url, window, cx);
                }
            }
            SessionEvent::ReviewError { message, request } => {
                if request == self.review_request {
                    if self.smoke {
                        eprintln!("GPUI smoke review error: {message}");
                    }
                    self.close_review(cx);
                    self.review = ReviewPane::Failed(message);
                }
            }
            SessionEvent::ReviewRendered { layout, request } => {
                if request == self.review_request {
                    self.verify_review(&layout, cx);
                }
            }
            SessionEvent::Disconnected => {
                if self.ready {
                    self.status = "Disconnected from daemon".into();
                }
                self.close_review(cx);
                self.ready = false;
                self.busy = false;
            }
            SessionEvent::Error { message } => {
                self.busy = false;
                self.status = message;
            }
        }
        cx.notify();
    }
}

pub(crate) struct ReviewChanged;
impl EventEmitter<ReviewChanged> for SessionView {}

impl SessionView {
    fn focus_composer(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.composer
            .update(cx, |state, cx| state.focus(window, cx));
    }

    fn abort(&mut self, cx: &mut Context<Self>) {
        if self
            .bridge
            .try_send(BridgeCommand::Abort {
                session_id: self.session_id.clone(),
            })
            .is_ok()
        {
            self.status = "Stopping…".into();
            cx.notify();
        }
    }
}

impl Render for SessionView {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let f = Fold::current(cx);
        let view = cx.entity().downgrade();
        let transcript =
            MessageScroller::new("transcript", self.scroller.clone(), move |index, _, cx| {
                let Some(view) = view.upgrade() else {
                    return div().into_any_element();
                };
                let Some(row) = view.read(cx).rows.get(index) else {
                    return div().into_any_element();
                };
                let f = Fold::current(cx);
                div()
                    .id((row.author, index))
                    .w_full()
                    .min_w_0()
                    .pb(px(18.))
                    .child(
                        div()
                            .min_w_0()
                            .text_size(px(15.))
                            .line_height(px(24.))
                            .text_color(f.text)
                            .when(row.author == "You", |card| {
                                card.rounded(px(8.))
                                    .border_1()
                                    .border_color(f.subtle_border)
                                    .bg(f.panel)
                                    .px(px(15.))
                                    .py_3()
                            })
                            .child(
                                TextView::new(&row.markdown)
                                    .selectable(true)
                                    .stream_fade(row.author == "Agent"),
                            ),
                    )
                    .into_any_element()
            })
            .with_list_style(
                StyleRefinement::default()
                    .px(px(fold::CONVERSATION_GUTTER))
                    .pt(px(24.))
                    .pb_4(),
            )
            .with_jump_button_label("Jump to latest");
        let hint = if !self.ready {
            "Your draft is still here. Sending is paused."
        } else if self.status == "Ready" {
            "Enter to send · Shift+Enter for a new line"
        } else {
            &self.status
        }
        .to_owned();
        let model = fold::composer_badge(
            "model",
            self.model.as_ref().unwrap_or(&self.provider).clone(),
            f,
        );
        let action = if self.busy {
            Button::new("stop")
                .primary()
                .label(if self.status == "Stopping…" {
                    "Stopping…"
                } else {
                    "Stop"
                })
                .h(px(44.))
                .disabled(!self.ready || self.status == "Stopping…")
                .on_click(cx.listener(|view, _, _, cx| view.abort(cx)))
        } else {
            Button::new("send")
                .primary()
                .icon(Icon::default().path("fold/send.svg"))
                .accessibility_label("Send message")
                .tooltip("Send message")
                .h(px(44.))
                .w(px(44.))
                .disabled(!self.ready)
                .on_click(cx.listener(|view, _, window, cx| view.submit(window, cx)))
        };
        div()
            .size_full()
            .flex()
            .flex_col()
            .bg(f.app)
            .text_color(f.text)
            .child(
                fold::conversation_measure()
                    .flex_1()
                    .min_h_0()
                    .child(if self.rows.is_empty() {
                        div()
                            .size_full()
                            .flex()
                            .items_center()
                            .justify_center()
                            .text_color(f.muted)
                            .child("Send a message to start the session")
                            .into_any_element()
                    } else {
                        transcript.into_any_element()
                    }),
            )
            .child(
                fold::conversation_measure()
                    .flex_shrink_0()
                    .px(px(fold::CONVERSATION_GUTTER))
                    .pb_4()
                    .child(
                        div()
                            .text_size(px(11.))
                            .text_color(f.muted)
                            .pb_2()
                            .child(hint),
                    )
                    .child(
                        div()
                            .id("composer")
                            .flex()
                            .flex_col()
                            .gap_2()
                            .p_3()
                            .rounded(px(12.))
                            .border_1()
                            .border_color(f.border)
                            .bg(f.elevated)
                            .child(
                                div()
                                    .flex()
                                    .items_start()
                                    .gap_2()
                                    .child(
                                        div().flex_1().min_w_0().child(
                                            Textarea::new(&self.composer)
                                                .appearance(false)
                                                .bordered(false)
                                                .h(px(58.))
                                                .aria_label(format!("Message {}", self.provider)),
                                        ),
                                    )
                                    .child(
                                        div()
                                            .flex_shrink_0()
                                            .rounded(px(4.))
                                            .border_1()
                                            .border_color(f.border)
                                            .px_1()
                                            .py_0p5()
                                            .text_size(px(10.))
                                            .text_color(f.muted)
                                            .child("⌘L to focus"),
                                    ),
                            )
                            .child(
                                div()
                                    .flex()
                                    .items_center()
                                    .gap_2()
                                    .child(model)
                                    .when_some(self.mode.clone(), |toolbar, mode| {
                                        toolbar.child(fold::composer_badge("mode", mode, f))
                                    })
                                    .child(div().flex_1())
                                    .child(action),
                            ),
                    ),
            )
    }
}

fn start_bridge(
    args: &[String],
) -> std::io::Result<(
    async_channel::Sender<BridgeCommand>,
    async_channel::Receiver<BridgeEvent>,
    async_channel::Sender<BridgeEvent>,
)> {
    let (prompts, input) = async_channel::bounded::<BridgeCommand>(4);
    let (output, events) = async_channel::unbounded();
    let mut child = Command::new("bun")
        .arg(concat!(env!("CARGO_MANIFEST_DIR"), "/bridge.ts"))
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .spawn()?;
    let mut stdin = child.stdin.take().expect("bridge stdin pipe");
    let stdout = child.stdout.take().expect("bridge stdout pipe");
    std::thread::spawn(move || {
        while let Ok(command) = input.recv_blocking() {
            let Ok(json) = serde_json::to_string(&command) else {
                continue;
            };
            if writeln!(stdin, "{json}").is_err() {
                break;
            }
        }
    });
    let bridge_events = output.clone();
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if let Ok(event) = serde_json::from_str(&line)
                && bridge_events.send_blocking(event).is_err()
            {
                break;
            }
        }
        let _ = child.wait();
        let _ = bridge_events.try_send(BridgeEvent::Disconnected);
    });
    Ok((prompts, events, output))
}

fn main() -> std::io::Result<()> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let smoke = args.as_slice() == ["--smoke"];
    let bridge_args = if smoke {
        vec!["--fixture".into()]
    } else {
        args
    };
    let (bridge, events, event_sender) = start_bridge(&bridge_args)?;
    gpui::application()
        .with_assets(fold::FoldAssets)
        .run(move |cx| {
            gpui::init(cx);
            cx.bind_keys([
                KeyBinding::new("cmd-l", workbench::FocusComposer, None),
                KeyBinding::new("escape", workbench::DismissSidePanel, Some("Workbench")),
            ]);
            fold::set_theme(ThemeMode::Dark, cx);
            gpui::open_window(
                WindowOptions {
                    window_bounds: Some(WindowBounds::centered(
                        None,
                        size(px(1280.), px(800.)),
                        cx,
                    )),
                    window_min_size: Some(size(px(800.), px(500.))),
                    titlebar: Some(TitlebarOptions {
                        title: Some("Supaplane".into()),
                        appears_transparent: true,
                        traffic_light_position: Some(point(px(14.), px(17.))),
                    }),
                    ..Default::default()
                },
                cx,
                move |window, cx| {
                    let view = cx.new(|cx| Workbench {
                        bridge,
                        events: event_sender,
                        workspaces: Vec::new(),
                        sessions: Vec::new(),
                        workspace_id: None,
                        session_id: None,
                        provider: None,
                        server_id: String::new(),
                        focus: cx.focus_handle(),
                        navigation_open: true,
                        inspection_open: false,
                        starting: false,
                        error: None,
                        smoke: if smoke {
                            Smoke::WaitingForWorkspace
                        } else {
                            Smoke::Off
                        },
                    });
                    view.read(cx).focus.clone().focus(window, cx);
                    let receiver = view.downgrade();
                    window
                        .spawn(cx, async move |cx| {
                            while let Ok(event) = events.recv().await {
                                let outcome = cx.update(|window, cx| {
                                    receiver.update(cx, |view, cx| {
                                        view.receive(event, window, cx);
                                    })
                                });
                                if !matches!(outcome, Ok(Ok(()))) {
                                    return;
                                }
                            }
                        })
                        .detach();
                    if smoke {
                        window
                            .spawn(cx, async move |cx| {
                                cx.background_executor()
                                    .timer(Duration::from_secs(15))
                                    .await;
                                eprintln!("GPUI smoke did not finish in time");
                                std::process::exit(1);
                            })
                            .detach();
                    }
                    view
                },
            )
            .expect("open Supaplane window");
            cx.on_window_closed(|cx, _| {
                if cx.windows().is_empty() {
                    cx.quit();
                }
            })
            .detach();
            cx.activate(true);
        });
    Ok(())
}
