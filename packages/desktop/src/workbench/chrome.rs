use super::{DismissSidePanel, FocusComposer, Workbench};
use crate::{
    ReviewPane, SessionItem, WorkspaceItem,
    fold::{self, Fold, dot, icon, panel_toggle},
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

    fn close_panels(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.navigation_open = false;
        self.inspection_open = false;
        self.show_session_details(cx);
        self.focus.focus(window, cx);
        cx.notify();
    }

    fn titlebar(&self, f: &Fold, docked: bool, cx: &mut Context<Self>) -> TitleBar {
        let local = if self.provider.is_some() {
            "Connected"
        } else {
            "Offline"
        };
        let navigation_visible = self.navigation_open && (docked || !self.inspection_open);
        TitleBar::new()
            .h(px(52.))
            .pl(px(78.))
            .pr_3()
            .bg(f.app)
            .border_color(f.app)
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap_2()
                    .w_full()
                    .child(
                        panel_toggle(
                            "toggle-navigation",
                            "panel",
                            navigation_visible,
                            "navigation",
                        )
                        .on_click(cx.listener(move |view, _, _, cx| {
                            view.navigation_open = !navigation_visible;
                            if !docked {
                                view.inspection_open = false;
                                view.show_session_details(cx);
                            }
                            cx.notify();
                        })),
                    )
                    .child(fold::wordmark(cx))
                    .child(div().flex_1())
                    .child(
                        div()
                            .flex()
                            .flex_shrink_0()
                            .items_center()
                            .gap_2()
                            .h(px(44.))
                            .px_2()
                            .text_size(px(12.))
                            .text_color(f.muted)
                            .child(dot(f.status(local)))
                            .child(format!("Local · {local}")),
                    )
                    .child(
                        panel_toggle(
                            "toggle-inspection",
                            "inspection",
                            self.inspection_open,
                            "inspector",
                        )
                        .on_click(cx.listener(move |view, _, _, cx| {
                            view.inspection_open = !view.inspection_open;
                            if !docked {
                                view.navigation_open = false;
                            }
                            if !view.inspection_open {
                                view.show_session_details(cx);
                            }
                            cx.notify();
                        })),
                    ),
            )
    }

    fn sidebar(&self, f: &Fold, width: Pixels, cx: &mut Context<Self>) -> Div {
        let mut list = div()
            .id("workspaces")
            .flex_1()
            .min_h_0()
            .overflow_y_scroll()
            .flex()
            .flex_col()
            .px_2()
            .py_4()
            .child(
                div()
                    .px_2()
                    .pb_1()
                    .text_size(px(11.))
                    .font_weight(FontWeight::SEMIBOLD)
                    .text_color(f.muted)
                    .child("Workspaces"),
            );
        let mut groups = Vec::<(&str, Vec<&WorkspaceItem>)>::new();
        for workspace in &self.workspaces {
            let group = workspace
                .repository
                .as_deref()
                .unwrap_or("Local directories");
            if let Some((_, members)) = groups.iter_mut().find(|(name, _)| *name == group) {
                members.push(workspace);
            } else {
                groups.push((group, vec![workspace]));
            }
        }
        for (group, workspaces) in groups {
            list = list.child(
                div()
                    .px_2()
                    .h(px(36.))
                    .flex_shrink_0()
                    .flex()
                    .items_center()
                    .text_size(px(12.))
                    .text_color(f.secondary)
                    .font_weight(FontWeight::MEDIUM)
                    .truncate()
                    .child(group.to_owned()),
            );
            for workspace in workspaces {
                list = list.child(self.workspace_rows(workspace, f, cx));
            }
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
            .w(width)
            .border_r_1()
            .border_color(f.border)
            .pt_2()
            .h_full()
            .bg(f.panel)
            .child(
                div()
                    .mx_2()
                    .rounded(px(8.))
                    .bg(if self.workspace_id.is_none() {
                        f.selected
                    } else {
                        f.panel
                    })
                    .child(
                        plain("home")
                            .label("Home")
                            .rounded(px(8.))
                            .icon(symbol("home"))
                            .w_full()
                            .justify_start()
                            .px(px(14.))
                            .on_click(cx.listener(|view, _, window, cx| {
                                view.workspace_id = None;
                                view.select_session(None, window, cx);
                                if window.viewport_size().width < px(fold::DOCKED_PANELS_WIDTH) {
                                    view.navigation_open = false;
                                }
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

    fn workspace_rows(&self, workspace: &WorkspaceItem, f: &Fold, cx: &mut Context<Self>) -> Div {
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
        let row = plain(SharedString::from(format!("workspace-{id}")))
            .w_full()
            .h(px(48.))
            .rounded(px(8.))
            .justify_start()
            .px_2()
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
        let mut list = div().flex().flex_col().flex_shrink_0().gap_0p5().child(
            div()
                .rounded(px(8.))
                .overflow_hidden()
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
                    div()
                        .ml_5()
                        .rounded(px(8.))
                        .bg(if selected { f.selected } else { f.panel })
                        .child(
                            plain(SharedString::from(format!("sidebar-session-{id}")))
                                .w_full()
                                .justify_start()
                                .rounded(px(8.))
                                .px_2()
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
        list
    }

    fn conversation_header(&self, f: &Fold, width: Pixels, cx: &mut Context<Self>) -> Div {
        let workspace = self.current_workspace();
        let name = workspace.map_or("Workspaces", |workspace| &workspace.label);
        let session = self.current_session();
        let title = session.map_or(name, |session| session.title.as_str());
        let compact = width < px(460.);
        div()
            .flex()
            .items_center()
            .gap_3()
            .min_h(px(64.))
            .px(px(fold::CONVERSATION_GUTTER))
            .flex_shrink_0()
            .bg(f.panel)
            .border_b_1()
            .border_color(f.border)
            .child(
                div()
                    .flex_1()
                    .min_w_0()
                    .when(session.is_some(), |context| {
                        context.child(
                            div()
                                .flex()
                                .items_center()
                                .gap_1()
                                .text_size(px(11.))
                                .text_color(f.muted)
                                .child(icon("work", f.muted).size(px(12.)))
                                .child(div().min_w_0().truncate().child(name.to_owned())),
                        )
                    })
                    .child(
                        div()
                            .truncate()
                            .text_size(px(17.))
                            .font_weight(FontWeight::SEMIBOLD)
                            .child(title.to_owned()),
                    ),
            )
            .when_some(
                workspace
                    .and_then(|workspace| workspace.branch.clone())
                    .filter(|_| !compact),
                |header, branch| {
                    header.child(
                        div()
                            .flex()
                            .items_center()
                            .gap_1()
                            .min_w_0()
                            .max_w(width * 0.24)
                            .text_size(px(11.))
                            .text_color(f.muted)
                            .font_family(cx.theme().mono_font_family.clone())
                            .child(icon("branch", f.muted).size(px(12.)))
                            .child(div().min_w_0().truncate().child(branch)),
                    )
                },
            )
            .when_some(session, |header, session| {
                header.child(
                    div()
                        .flex()
                        .flex_shrink_0()
                        .items_center()
                        .gap_1()
                        .text_size(px(11.))
                        .text_color(f.muted)
                        .child(dot(f.status(&session.status)))
                        .child(session.status.clone()),
                )
            })
            .when(workspace.is_some(), |header| {
                header.child(
                    Button::new("new-session")
                        .secondary()
                        .outline()
                        .h(px(44.))
                        .min_w(px(44.))
                        .icon(symbol("plus"))
                        .when(!compact, |button| button.label("New session"))
                        .accessibility_label("Start a new session")
                        .tooltip("Start a new session")
                        .disabled(self.provider.is_none() || self.starting)
                        .on_click(cx.listener(|view, _, _, cx| view.start_session(cx))),
                )
            })
    }

    fn session_tabs(&self, f: &Fold, cx: &mut Context<Self>) -> Option<Stateful<Div>> {
        let workspace_id = self.workspace_id.as_ref()?;
        let mut sessions = self
            .sessions
            .iter()
            .filter(|(session, _)| &session.workspace_id == workspace_id)
            .peekable();
        sessions.peek()?;
        let mut tabs = div()
            .id("session-tabs")
            .h(px(45.))
            .flex_shrink_0()
            .flex()
            .items_center()
            .px_3()
            .overflow_x_scroll()
            .border_b_1()
            .border_color(f.border)
            .bg(f.panel);
        for (session, _) in sessions {
            let id = session.id.clone();
            let selected = self.session_id.as_ref() == Some(&id);
            let colour = if selected { f.text } else { f.muted };
            tabs = tabs.child(
                div()
                    .flex_shrink_0()
                    .max_w(px(240.))
                    .border_b_2()
                    .border_color(if selected { f.accent } else { f.panel })
                    .child(
                        plain(SharedString::from(format!("tab-{id}")))
                            .max_w_full()
                            .px_2()
                            .tooltip(session.title.clone())
                            .child(
                                div()
                                    .flex()
                                    .items_center()
                                    .gap_1()
                                    .min_w_0()
                                    .text_size(px(12.))
                                    .text_color(colour)
                                    .child(icon("agent", colour))
                                    .child(div().min_w_0().truncate().child(session.title.clone())),
                            )
                            .on_click(cx.listener(move |view, _, window, cx| {
                                view.select_session(Some(id.clone()), window, cx)
                            })),
                    ),
            );
        }
        Some(tabs)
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
                        .child("Workspace"),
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
                            .child("Session"),
                    )
                    .child(fact(f, "Status", session.status.clone()))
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
                    .h(px(64.))
                    .flex_shrink_0()
                    .px_4()
                    .border_b_1()
                    .border_color(f.border)
                    .font_weight(FontWeight::SEMIBOLD)
                    .child("Inspector"),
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
        let docked = viewport >= px(fold::DOCKED_PANELS_WIDTH);
        let navigation_width = if docked {
            (viewport * 0.19).clamp(px(216.), px(256.))
        } else {
            (viewport - px(68.)).min(px(330.))
        };
        let inspector_width = if docked {
            (viewport * 0.24).clamp(px(264.), px(330.))
        } else {
            navigation_width
        };
        let navigation_visible = self.navigation_open && (docked || !self.inspection_open);
        let drawer_open = !docked && (navigation_visible || self.inspection_open);
        let mut conversation_width = viewport - px(24.);
        if docked && navigation_visible {
            conversation_width -= navigation_width;
        }
        if docked && self.inspection_open {
            conversation_width -= inspector_width;
        }
        let content = self
            .active_page()
            .map_or_else(|| self.empty_state(f, cx), IntoElement::into_any_element);
        div()
            .id("fold-workbench")
            .track_focus(&self.focus)
            .key_context("Workbench")
            .size_full()
            .flex()
            .flex_col()
            .bg(f.app)
            .text_color(f.text)
            .font_family(cx.theme().font_family.clone())
            .text_size(px(13.))
            .on_action(cx.listener(|view, _: &FocusComposer, window, cx| {
                if window.viewport_size().width < px(fold::DOCKED_PANELS_WIDTH) {
                    view.close_panels(window, cx);
                }
                if let Some(page) = view.active_page() {
                    page.update(cx, |page, cx| page.focus_composer(window, cx));
                }
            }))
            .on_action(cx.listener(|view, _: &DismissSidePanel, window, cx| {
                if view.inspection_open {
                    view.inspection_open = false;
                    view.show_session_details(cx);
                } else {
                    view.navigation_open = false;
                }
                view.focus.focus(window, cx);
                cx.notify();
            }))
            .child(self.titlebar(f, docked, cx))
            .when_some(self.error.clone(), |shell, error| {
                shell.child(div().px_5().py_2().text_color(f.error).child(error))
            })
            .child(
                fold::workbench_frame(f)
                    .when(docked && navigation_visible, |frame| {
                        frame.child(self.sidebar(f, navigation_width, cx))
                    })
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .flex_1()
                            .min_w_0()
                            .min_h_0()
                            .overflow_hidden()
                            .bg(f.app)
                            .child(self.conversation_header(f, conversation_width, cx))
                            .children(self.session_tabs(f, cx))
                            .child(div().flex_1().min_h_0().child(content)),
                    )
                    .when(docked && self.inspection_open, |frame| {
                        frame.child(
                            div()
                                .h_full()
                                .w(inspector_width)
                                .flex_shrink_0()
                                .overflow_hidden()
                                .child(self.inspection(f, cx)),
                        )
                    })
                    .when(drawer_open, |frame| {
                        frame
                            .child(
                                div()
                                    .id("drawer-backdrop")
                                    .absolute()
                                    .inset_0()
                                    .occlude()
                                    .bg(fold::drawer_overlay())
                                    .on_click(cx.listener(|view, _, window, cx| {
                                        view.close_panels(window, cx);
                                    })),
                            )
                            .when(navigation_visible, |frame| {
                                frame.child(
                                    div()
                                        .absolute()
                                        .left_0()
                                        .top_0()
                                        .bottom_0()
                                        .occlude()
                                        .child(self.sidebar(f, navigation_width, cx)),
                                )
                            })
                            .when(self.inspection_open, |frame| {
                                frame.child(
                                    div()
                                        .absolute()
                                        .right_0()
                                        .top_0()
                                        .bottom_0()
                                        .w(inspector_width)
                                        .occlude()
                                        .child(self.inspection(f, cx)),
                                )
                            })
                    }),
            )
    }
}
