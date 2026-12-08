use super::{FocusComposer, Workbench};
use crate::{
    ReviewPane, SessionItem, WorkspaceItem,
    fold::{self, Fold, dot, icon},
    gpui,
};
use gpui::{
    base::Disableable as _,
    component::{
        Icon, TitleBar,
        button::{Button, ButtonVariants as _},
        theme::{ActiveTheme as _, ThemeMode},
    },
    prelude::*,
    *,
};

fn symbol(name: &'static str) -> Icon {
    Icon::default().path(SharedString::from(format!("fold/{name}.svg")))
}

fn plain(id: impl Into<ElementId>) -> Button {
    Button::new(id).ghost().h(px(44.)).rounded_none()
}

fn active_tab(f: &Fold, label: &'static str) -> Div {
    div()
        .h(px(44.))
        .px_1()
        .flex()
        .items_center()
        .text_color(f.text)
        .border_b_2()
        .border_color(f.accent)
        .child(label)
}

fn fact(f: &Fold, label: &str, value: impl Into<SharedString>) -> Div {
    div()
        .flex()
        .flex_col()
        .gap_1()
        .pt(px(12.))
        .child(
            div()
                .text_size(px(11.))
                .text_color(f.muted)
                .child(label.to_owned()),
        )
        .child(
            div()
                .text_size(px(12.))
                .line_height(px(19.))
                .text_color(f.text)
                .child(value.into()),
        )
}

impl Workbench {
    fn current_workspace(&self) -> Option<&WorkspaceItem> {
        self.workspaces
            .iter()
            .find(|item| Some(&item.id) == self.workspace_id.as_ref())
    }

    fn current_session(&self) -> Option<&SessionItem> {
        self.sessions
            .iter()
            .map(|(item, _)| item)
            .find(|item| Some(&item.id) == self.session_id.as_ref())
    }

    pub(super) fn show_review(&mut self, cx: &mut Context<Self>) {
        if let Some(view) = self.active_page() {
            self.inspection_open = true;
            view.update(cx, |view, cx| {
                if matches!(view.review, ReviewPane::Closed | ReviewPane::Failed(_)) {
                    view.open_review(cx);
                }
            });
            cx.notify();
        }
    }

    fn show_session_details(&mut self, cx: &mut Context<Self>) {
        if let Some(view) = self.active_page() {
            view.update(cx, |view, cx| view.close_review(cx));
        }
    }

    fn change_theme(&mut self, mode: ThemeMode, cx: &mut Context<Self>) {
        let reviewing = self.active_page().is_some_and(|page| {
            matches!(
                page.read(cx).review,
                ReviewPane::Open { .. } | ReviewPane::Loading(_)
            )
        });
        if reviewing {
            self.show_session_details(cx);
        }
        fold::set_theme(mode, cx);
        if reviewing {
            self.show_review(cx);
        }
        cx.notify();
    }

    fn can_review(&self, cx: &App) -> bool {
        self.active_page()
            .is_some_and(|view| view.read(cx).diff.is_some())
    }

    fn titlebar(&self, f: &Fold, cx: &mut Context<Self>) -> TitleBar {
        let local = if self.provider.is_some() {
            "Connected"
        } else {
            "Offline"
        };
        let mode_switch = div()
            .flex()
            .items_center()
            .gap_1()
            .rounded_full()
            .p_0p5()
            .border_1()
            .border_color(f.border)
            .bg(f.inset)
            .text_size(px(12.))
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap_1()
                    .justify_center()
                    .w(px(76.))
                    .h(px(36.))
                    .text_color(f.muted)
                    .child(icon("chat", f.muted))
                    .child("Chat"),
            )
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap_1()
                    .justify_center()
                    .w(px(76.))
                    .h(px(36.))
                    .rounded_full()
                    .bg(f.accent)
                    .text_color(f.on_accent)
                    .child(icon("work", f.on_accent))
                    .child("Work"),
            );
        TitleBar::new()
            .h(px(52.))
            .pl(px(78.))
            .pr_2()
            .bg(f.panel)
            .border_color(f.panel)
            .child(
                div()
                    .flex()
                    .items_center()
                    .w_full()
                    .gap_2()
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap_1()
                            .child(
                                plain("toggle-navigation")
                                    .icon(symbol("panel"))
                                    .tooltip("Toggle navigation")
                                    .on_click(cx.listener(|view, _, _, cx| {
                                        view.navigation_open = !view.navigation_open;
                                        cx.notify();
                                    })),
                            )
                            .child(
                                plain("toggle-inspection")
                                    .icon(symbol("inspection"))
                                    .tooltip("Toggle inspection")
                                    .on_click(cx.listener(|view, _, _, cx| {
                                        view.inspection_open = !view.inspection_open;
                                        if !view.inspection_open {
                                            view.show_session_details(cx);
                                        }
                                        cx.notify();
                                    })),
                            ),
                    )
                    .child(
                        div()
                            .flex()
                            .flex_1()
                            .items_center()
                            .justify_center()
                            .gap_3()
                            .min_w_0()
                            .child(
                                div()
                                    .flex()
                                    .gap_1()
                                    .items_center()
                                    .text_size(px(13.))
                                    .font_weight(FontWeight::MEDIUM)
                                    .child(
                                        img("fold/mark.png")
                                            .w(px(15.))
                                            .h(px(12.))
                                            .object_fit(ObjectFit::Contain),
                                    )
                                    .child("Supaplane"),
                            )
                            .child(mode_switch),
                    )
                    .child(
                        div()
                            .flex()
                            .flex_shrink_0()
                            .items_center()
                            .gap_2()
                            .h(px(44.))
                            .px_2()
                            .text_size(px(11.))
                            .text_color(f.muted)
                            .child(dot(f.status(local)))
                            .child("Local")
                            .child(local),
                    ),
            )
    }

    fn sidebar(&self, f: &Fold, cx: &mut Context<Self>) -> Div {
        let mut list = div()
            .id("workspaces")
            .flex_1()
            .min_h_0()
            .overflow_y_scroll()
            .flex()
            .flex_col();
        for workspace in &self.workspaces {
            let id = workspace.id.clone();
            let selected = self.workspace_id.as_ref() == Some(&id);
            let count = self
                .sessions
                .iter()
                .filter(|(session, _)| session.workspace_id == id)
                .count();
            let branch = workspace.branch.as_deref().unwrap_or("Local directory");
            let detail = format!(
                "{branch} · {count} {}",
                if count == 1 { "session" } else { "sessions" }
            );
            let heading = workspace
                .repository
                .as_ref()
                .unwrap_or(&workspace.label)
                .clone();
            let row = plain(SharedString::from(format!("workspace-{id}")))
                .w_full()
                .h(px(60.))
                .justify_start()
                .px(px(14.))
                .child(
                    div()
                        .flex()
                        .gap_2()
                        .items_start()
                        .w_full()
                        .min_w_0()
                        .child(
                            img("fold/plane.png")
                                .w(px(20.))
                                .h(px(20.))
                                .object_fit(ObjectFit::Contain),
                        )
                        .child(
                            div()
                                .flex()
                                .flex_col()
                                .gap_1()
                                .min_w_0()
                                .items_start()
                                .child(
                                    div()
                                        .w_full()
                                        .truncate()
                                        .text_size(px(13.))
                                        .child(workspace.label.clone()),
                                )
                                .child(
                                    div()
                                        .w_full()
                                        .truncate()
                                        .text_size(px(11.))
                                        .text_color(f.muted)
                                        .child(detail),
                                ),
                        ),
                )
                .on_click(cx.listener(move |view, _, window, cx| {
                    view.select_workspace(id.clone(), window, cx)
                }));
            list = list
                .child(
                    div()
                        .px(px(14.))
                        .h(px(44.))
                        .flex()
                        .items_center()
                        .text_size(px(13.))
                        .truncate()
                        .child(heading),
                )
                .child(
                    div()
                        .border_l_2()
                        .border_color(if selected { f.accent } else { f.panel })
                        .bg(if selected { f.selected } else { f.panel })
                        .child(row),
                );
            if selected {
                for (session, _) in self
                    .sessions
                    .iter()
                    .filter(|(session, _)| session.workspace_id == workspace.id)
                {
                    let id = session.id.clone();
                    let selected = self.session_id.as_ref() == Some(&id);
                    let label = session.title.clone();
                    let status = session.status.clone();
                    list = list.child(
                        div().bg(if selected { f.selected } else { f.panel }).child(
                            plain(SharedString::from(format!("sidebar-session-{id}")))
                                .w_full()
                                .justify_start()
                                .pl(px(43.))
                                .pr(px(14.))
                                .child(
                                    div()
                                        .flex()
                                        .items_center()
                                        .gap_2()
                                        .w_full()
                                        .min_w_0()
                                        .child(dot(f.status(&status)))
                                        .child(
                                            div()
                                                .flex_1()
                                                .min_w_0()
                                                .truncate()
                                                .text_size(px(12.))
                                                .child(label),
                                        )
                                        .child(
                                            div()
                                                .text_size(px(10.))
                                                .text_color(f.muted)
                                                .child(status),
                                        ),
                                )
                                .on_click(cx.listener(move |view, _, window, cx| {
                                    view.select_session(Some(id.clone()), window, cx)
                                })),
                        ),
                    );
                }
            }
            list = list.child(div().h(px(1.)).bg(f.border));
        }
        let next_theme = if matches!(cx.theme().mode, ThemeMode::Dark) {
            ThemeMode::Light
        } else {
            ThemeMode::Dark
        };
        div()
            .flex()
            .flex_col()
            .flex_shrink_0()
            .w(px(288.))
            .h_full()
            .bg(f.panel)
            .child(
                div()
                    .border_b_1()
                    .border_color(f.border)
                    .bg(if self.workspace_id.is_none() {
                        f.selected
                    } else {
                        f.panel
                    })
                    .child(
                        plain("home")
                            .label("Home")
                            .icon(symbol("home"))
                            .w_full()
                            .justify_start()
                            .px(px(14.))
                            .on_click(cx.listener(|view, _, window, cx| {
                                view.workspace_id = None;
                                view.select_session(None, window, cx);
                                cx.notify();
                            })),
                    ),
            )
            .child(list)
            .child(
                div()
                    .flex()
                    .items_center()
                    .justify_between()
                    .px_2()
                    .border_t_1()
                    .border_color(f.border)
                    .child(
                        plain("open-workspace")
                            .label("Open workspace")
                            .icon(symbol("plus"))
                            .disabled(self.provider.is_none() || self.starting)
                            .on_click(
                                cx.listener(|view, _, window, cx| view.open_workspace(window, cx)),
                            ),
                    )
                    .child(
                        plain("theme-toggle")
                            .label(if matches!(next_theme, ThemeMode::Light) {
                                "Light"
                            } else {
                                "Dark"
                            })
                            .on_click(cx.listener(move |view, _, _, cx| {
                                view.change_theme(next_theme, cx);
                            })),
                    ),
            )
    }

    fn session_tabs(&self, f: &Fold, cx: &mut Context<Self>) -> impl IntoElement {
        let mut tabs = div()
            .id("session-tabs")
            .h(px(45.))
            .flex_shrink_0()
            .flex()
            .items_center()
            .px_2()
            .overflow_x_scroll()
            .border_b_1()
            .border_color(f.border)
            .bg(f.panel)
            .child(
                plain("all-changes")
                    .label("All changes")
                    .icon(symbol("changes"))
                    .disabled(!self.can_review(cx))
                    .on_click(cx.listener(|view, _, _, cx| view.show_review(cx))),
            );
        for (session, _) in &self.sessions {
            if self.workspace_id.as_ref() != Some(&session.workspace_id) {
                continue;
            }
            let id = session.id.clone();
            let selected = self.session_id.as_ref() == Some(&id);
            tabs = tabs.child(
                div()
                    .flex_shrink_0()
                    .border_b_2()
                    .border_color(if selected { f.accent } else { f.panel })
                    .child(
                        plain(SharedString::from(format!("tab-{id}")))
                            .label(session.title.clone())
                            .icon(symbol("agent"))
                            .on_click(cx.listener(move |view, _, window, cx| {
                                view.select_session(Some(id.clone()), window, cx)
                            })),
                    ),
            );
        }
        tabs.child(
            plain("new-session")
                .icon(symbol("plus"))
                .tooltip("Start a new session")
                .disabled(self.workspace_id.is_none() || self.provider.is_none() || self.starting)
                .on_click(cx.listener(|view, _, _, cx| view.start_session(cx))),
        )
    }

    fn empty_state(&self, f: &Fold, cx: &mut Context<Self>) -> AnyElement {
        let (heading, description) = if self.provider.is_none() {
            (
                "Connect to your computer",
                "Connect to a running daemon to see your workspaces.",
            )
        } else if self.current_workspace().is_none() {
            (
                "Choose where to work",
                "Select a project or session from the workspace navigation.",
            )
        } else {
            (
                "Choose a session",
                "Start a session with one of this daemon’s registered providers.",
            )
        };
        div()
            .size_full()
            .flex()
            .items_center()
            .justify_center()
            .px_6()
            .child(
                div()
                    .flex()
                    .flex_col()
                    .items_center()
                    .gap_3()
                    .max_w(px(360.))
                    .text_center()
                    .child(
                        img("fold/mark.png")
                            .w(px(25.))
                            .h(px(20.))
                            .object_fit(ObjectFit::Contain),
                    )
                    .child(
                        div()
                            .text_size(px(22.))
                            .font_weight(FontWeight::SEMIBOLD)
                            .child(heading),
                    )
                    .child(
                        div()
                            .text_size(px(13.))
                            .line_height(px(20.))
                            .text_color(f.muted)
                            .child(description),
                    )
                    .when(self.workspace_id.is_some(), |content| {
                        content.child(
                            Button::new("start-session")
                                .primary()
                                .label(if self.starting {
                                    "Starting session…"
                                } else {
                                    "Start a session"
                                })
                                .h(px(44.))
                                .disabled(self.provider.is_none() || self.starting)
                                .on_click(cx.listener(|view, _, _, cx| view.start_session(cx))),
                        )
                    }),
            )
            .into_any_element()
    }

    fn inspection(&self, f: &Fold, cx: &mut Context<Self>) -> Div {
        let page = self.active_page();
        let review = page.as_ref().map(|page| &page.read(cx).review);
        let reviewing = review.is_some_and(|review| !matches!(review, ReviewPane::Closed));
        let session = self.current_session();
        let status = session.map_or("No active session", |s| s.status.as_str());
        let details = if reviewing {
            match review {
                Some(ReviewPane::Open { webview }) => {
                    div().size_full().child(webview.clone()).into_any_element()
                }
                Some(ReviewPane::Loading(path)) => div()
                    .p_4()
                    .text_color(f.muted)
                    .child(format!("Loading {path}…"))
                    .into_any_element(),
                Some(ReviewPane::Failed(message)) => div()
                    .p_4()
                    .text_color(f.error)
                    .child(message.clone())
                    .into_any_element(),
                _ => div().into_any_element(),
            }
        } else {
            let mut facts = div()
                .id("inspection-details")
                .size_full()
                .overflow_y_scroll()
                .px_4()
                .py_5()
                .child(
                    div()
                        .text_size(px(11.))
                        .font_weight(FontWeight::MEDIUM)
                        .text_color(f.muted)
                        .child("WORKSPACE"),
                );
            if let Some(workspace) = self.current_workspace() {
                facts = facts
                    .child(fact(f, "Directory", workspace.cwd.clone()))
                    .child(fact(
                        f,
                        "Branch",
                        workspace
                            .branch
                            .clone()
                            .unwrap_or_else(|| "Local directory".into()),
                    ))
                    .child(fact(f, "State", workspace.freshness.clone()));
            } else {
                facts = facts.child(
                    div()
                        .pt_3()
                        .text_size(px(12.))
                        .text_color(f.muted)
                        .child("Choose a workspace to inspect its details."),
                );
            }
            if let Some(session) = session {
                facts = facts
                    .child(
                        div()
                            .pt_6()
                            .text_size(px(11.))
                            .font_weight(FontWeight::MEDIUM)
                            .text_color(f.muted)
                            .child("AGENT SESSION"),
                    )
                    .child(fact(f, "Provider", session.provider.clone()))
                    .child(fact(
                        f,
                        "Model",
                        session
                            .model
                            .clone()
                            .unwrap_or_else(|| "Provider default".into()),
                    ))
                    .child(fact(
                        f,
                        "Mode",
                        session
                            .mode
                            .clone()
                            .unwrap_or_else(|| "Provider default".into()),
                    ))
                    .child(fact(f, "Session", session.id.clone()));
            }
            facts.into_any_element()
        };
        let daemon_status = if self.provider.is_some() {
            "Connected"
        } else {
            "Offline"
        };
        div()
            .size_full()
            .flex()
            .flex_col()
            .border_l_1()
            .border_color(f.border)
            .bg(f.panel)
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap_2()
                    .h(px(44.))
                    .px_3()
                    .border_b_1()
                    .border_color(f.border)
                    .text_size(px(12.))
                    .child(dot(f.status(status)))
                    .child(status.to_owned()),
            )
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap_3()
                    .h(px(44.))
                    .px_3()
                    .border_b_1()
                    .border_color(f.border)
                    .text_size(px(12.))
                    .child(if reviewing {
                        plain("inspect-session")
                            .label("Session")
                            .on_click(cx.listener(|view, _, _, cx| view.show_session_details(cx)))
                            .into_any_element()
                    } else {
                        active_tab(f, "Session").into_any_element()
                    })
                    .child(if reviewing {
                        active_tab(f, "Changes").into_any_element()
                    } else {
                        plain("inspect-changes")
                            .label("Changes")
                            .disabled(!self.can_review(cx))
                            .on_click(cx.listener(|view, _, _, cx| view.show_review(cx)))
                            .into_any_element()
                    }),
            )
            .child(div().flex_1().min_h_0().child(details))
            .when(!reviewing, |panel| {
                panel.child(
                    div()
                        .flex_shrink_0()
                        .min_h(px(124.))
                        .border_t_1()
                        .border_color(f.border)
                        .child(
                            div()
                                .px_3()
                                .border_b_1()
                                .border_color(f.border)
                                .text_size(px(12.))
                                .child(active_tab(f, "Daemon")),
                        )
                        .child(
                            div()
                                .p_3()
                                .text_size(px(11.))
                                .child(
                                    div()
                                        .flex()
                                        .gap_2()
                                        .items_center()
                                        .child(dot(f.status(daemon_status)))
                                        .child(daemon_status),
                                )
                                .child(
                                    div()
                                        .text_color(f.muted)
                                        .font_family(cx.theme().mono_font_family.clone())
                                        .pt_1()
                                        .child(if self.server_id.is_empty() {
                                            "Waiting for handshake".into()
                                        } else {
                                            self.server_id.clone()
                                        }),
                                ),
                        ),
                )
            })
    }
}

impl Render for Workbench {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let f = Fold::current(cx);
        let viewport = window.viewport_size().width;
        let inspector_width = (viewport * 0.30).clamp(px(246.), px(430.));
        let content = self
            .active_page()
            .map_or_else(|| self.empty_state(f, cx), IntoElement::into_any_element);
        let workspace = self.current_workspace();
        let label = workspace
            .map_or("Workspaces", |workspace| workspace.label.as_str())
            .to_owned();
        let branch = workspace.and_then(|workspace| workspace.branch.clone());
        div()
            .id("fold-workbench")
            .track_focus(&self.focus)
            .size_full()
            .flex()
            .flex_col()
            .bg(f.panel)
            .text_color(f.text)
            .font_family(cx.theme().font_family.clone())
            .text_size(px(13.))
            .on_action(cx.listener(|view, _: &FocusComposer, window, cx| {
                if let Some(page) = view.active_page() {
                    page.update(cx, |page, cx| page.focus_composer(window, cx));
                }
            }))
            .child(self.titlebar(f, cx))
            .when_some(self.error.clone(), |shell, error| {
                shell.child(div().px_5().py_2().text_color(f.error).child(error))
            })
            .child(
                div()
                    .flex()
                    .flex_1()
                    .min_h_0()
                    .pr_2()
                    .pb_2()
                    .when(!self.navigation_open, |body| body.pl_2())
                    .when(self.navigation_open, |body| body.child(self.sidebar(f, cx)))
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .flex_1()
                            .min_w_0()
                            .min_h_0()
                            .overflow_hidden()
                            .bg(f.app)
                            .rounded_l(px(12.))
                            .border_y_1()
                            .border_l_1()
                            .when(!self.inspection_open, |pane| {
                                pane.rounded_r(px(12.)).border_r_1()
                            })
                            .border_color(f.border)
                            .child(
                                div()
                                    .flex()
                                    .items_center()
                                    .gap_2()
                                    .h(px(44.))
                                    .px(px(14.))
                                    .flex_shrink_0()
                                    .bg(f.panel)
                                    .border_b_1()
                                    .border_color(f.border)
                                    .child(icon("branch", f.muted))
                                    .child(
                                        div()
                                            .flex_1()
                                            .min_w_0()
                                            .truncate()
                                            .text_size(px(14.))
                                            .font_weight(FontWeight::MEDIUM)
                                            .child(label),
                                    )
                                    .when_some(branch, |header, branch| {
                                        header.child(
                                            div()
                                                .flex()
                                                .items_center()
                                                .gap_1()
                                                .px_2()
                                                .py_1()
                                                .rounded(px(6.))
                                                .border_1()
                                                .border_color(f.border)
                                                .text_size(px(11.))
                                                .text_color(f.secondary)
                                                .font_family(cx.theme().mono_font_family.clone())
                                                .child(icon("file", f.muted))
                                                .child(branch),
                                        )
                                    }),
                            )
                            .child(self.session_tabs(f, cx))
                            .child(div().flex_1().min_h_0().child(content)),
                    )
                    .when(self.inspection_open, |body| {
                        body.child(
                            div()
                                .h_full()
                                .w(inspector_width)
                                .flex_shrink_0()
                                .rounded_r(px(12.))
                                .border_y_1()
                                .border_r_1()
                                .border_color(f.border)
                                .overflow_hidden()
                                .child(self.inspection(f, cx)),
                        )
                    }),
            )
    }
}
