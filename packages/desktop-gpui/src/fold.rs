use gpui::{
    component::{ActiveTheme as _, Theme, ThemeMode},
    *,
};
use gpui_kit as gpui;
use std::{borrow::Cow, sync::LazyLock};

const TOKENS: &str = include_str!("../../../docs/fold-tokens.css");

pub(crate) struct Fold {
    pub(crate) app: Rgba,
    pub(crate) panel: Rgba,
    pub(crate) elevated: Rgba,
    pub(crate) inset: Rgba,
    pub(crate) border: Rgba,
    pub(crate) subtle_border: Rgba,
    pub(crate) text: Rgba,
    pub(crate) secondary: Rgba,
    pub(crate) muted: Rgba,
    placeholder: Rgba,
    pub(crate) accent: Rgba,
    pub(crate) on_accent: Rgba,
    pub(crate) selected: Rgba,
    pub(crate) hover: Rgba,
    pub(crate) error: Rgba,
    pub(crate) live: Rgba,
    pub(crate) landed: Rgba,
    pub(crate) crashed: Rgba,
    accent_hover: Rgba,
    control_border: Rgba,
    focus: Rgba,
}

static DARK: LazyLock<Fold> = LazyLock::new(|| Fold::from_tokens(false));
static LIGHT: LazyLock<Fold> = LazyLock::new(|| Fold::from_tokens(true));

impl Fold {
    pub(crate) fn current(cx: &App) -> &'static Self {
        if matches!(cx.theme().mode, ThemeMode::Light) {
            &LIGHT
        } else {
            &DARK
        }
    }

    fn from_tokens(light: bool) -> Self {
        let base = TOKENS.split('}').next().expect("Fold base colour block");
        let light_overrides = TOKENS
            .split_once("[data-theme=\"light\"] {")
            .and_then(|(_, block)| block.split('}').next())
            .expect("Fold light colour block");
        let colour = |name| {
            let value = light
                .then(|| declaration(light_overrides, name))
                .flatten()
                .or_else(|| declaration(base, name))
                .expect("Fold colour token");
            let value = value
                .strip_prefix("var(--fold-")
                .and_then(|alias| alias.strip_suffix(')'))
                .map_or(value, |alias| {
                    declaration(base, alias).expect("Fold colour alias")
                });
            rgb(u32::from_str_radix(value.trim_start_matches('#'), 16)
                .expect("Fold hexadecimal colour"))
        };
        let panel = colour("bg-panel");
        let text = colour("text-primary");
        let accent = colour("accent");
        Self {
            app: colour("bg-app"),
            panel,
            elevated: colour("bg-elevated"),
            inset: colour("bg-inset"),
            border: colour("border-hairline"),
            subtle_border: colour("border-subtle"),
            text,
            secondary: colour("text-secondary"),
            muted: colour("text-muted"),
            placeholder: colour("text-subtle"),
            accent,
            on_accent: colour("text-on-accent"),
            selected: mix(panel, accent, 0.09),
            hover: mix(panel, text, 0.06),
            error: colour("text-error"),
            live: colour("state-live"),
            landed: colour("state-landed"),
            crashed: colour("state-error"),
            accent_hover: colour("accent-hover"),
            control_border: colour("border-control"),
            focus: colour("border-focus"),
        }
    }

    pub(crate) fn status(&self, status: &str) -> Rgba {
        match status {
            "running" | "waiting" | "Connecting" => self.live,
            "idle" | "done" | "Connected" => self.landed,
            "error" => self.crashed,
            _ => self.muted,
        }
    }
}

fn declaration<'a>(block: &'a str, name: &str) -> Option<&'a str> {
    block.lines().find_map(|line| {
        let (key, value) = line.trim().strip_prefix("--fold-")?.split_once(':')?;
        (key == name).then(|| value.trim().trim_end_matches(';'))
    })
}

fn mix(base: Rgba, overlay: Rgba, amount: f32) -> Rgba {
    Rgba {
        r: base.r + (overlay.r - base.r) * amount,
        g: base.g + (overlay.g - base.g) * amount,
        b: base.b + (overlay.b - base.b) * amount,
        a: 1.,
    }
}

pub(crate) fn set_theme(mode: ThemeMode, cx: &mut App) {
    Theme::change(mode, None, cx);
    let f = Fold::current(cx);
    let fonts = cx.text_system().all_font_names();
    Theme::update(cx, |theme| {
        let colours = &mut theme.colors;
        colours.background = f.app.into();
        colours.foreground = f.text.into();
        colours.border = f.border.into();
        colours.input = f.control_border.into();
        colours.ring = f.focus.into();
        colours.muted = f.panel.into();
        colours.muted_foreground = f.placeholder.into();
        colours.primary = f.accent.into();
        colours.primary_foreground = f.on_accent.into();
        colours.primary_hover = f.accent_hover.into();
        colours.primary_active = f.accent_hover.into();
        colours.secondary = f.elevated.into();
        colours.secondary_foreground = f.text.into();
        colours.secondary_hover = f.hover.into();
        colours.accent = f.selected.into();
        colours.accent_foreground = f.text.into();
        colours.selection = f.selected.into();
        colours.title_bar = f.panel.into();
        colours.title_bar_border = f.border.into();
        theme.radius = px(8.);
        if fonts.iter().any(|name| name == "Inter") {
            theme.font_family = "Inter".into();
        }
        theme.font_size = px(13.);
        if fonts.iter().any(|name| name == "JetBrains Mono") {
            theme.mono_font_family = "JetBrains Mono".into();
        }
    });
}

pub(crate) fn dot(colour: Rgba) -> Div {
    div().flex_shrink_0().size(px(6.)).rounded_full().bg(colour)
}

pub(crate) fn icon(name: &'static str, colour: Rgba) -> Svg {
    svg()
        .path(SharedString::from(format!("fold/{name}.svg")))
        .size(px(16.))
        .flex_shrink_0()
        .text_color(colour)
}

pub(crate) struct FoldAssets;

impl AssetSource for FoldAssets {
    fn load(&self, path: &str) -> Result<Option<Cow<'static, [u8]>>> {
        let asset: &[u8] = match path {
            "fold/mark.png" => include_bytes!("../../web/src/assets/fold/a8ecd.png"),
            "fold/plane.png" => include_bytes!("../../web/src/assets/fold/5e3ef.png"),
            "fold/panel.svg" => include_bytes!("../../web/src/assets/fold/9aedd.svg"),
            "fold/inspection.svg" => include_bytes!("../../web/src/assets/fold/722dd.svg"),
            "fold/chat.svg" => include_bytes!("../../web/src/assets/fold/000ea.svg"),
            "fold/work.svg" => include_bytes!("../../web/src/assets/fold/bc035.svg"),
            "fold/home.svg" => include_bytes!("../../web/src/assets/fold/6f630.svg"),
            "fold/plus.svg" => include_bytes!("../../web/src/assets/fold/7a006.svg"),
            "fold/changes.svg" => include_bytes!("../../web/src/assets/fold/6c40c.svg"),
            "fold/agent.svg" => include_bytes!("../../web/src/assets/fold/d673c.svg"),
            "fold/branch.svg" => include_bytes!("../../web/src/assets/fold/c0d7e.svg"),
            "fold/file.svg" => include_bytes!("../../web/src/assets/fold/211e4.svg"),
            "fold/model.svg" => include_bytes!("../../web/src/assets/fold/f1b7b.svg"),
            "fold/send.svg" => include_bytes!("../../web/src/assets/fold/bdd5f.svg"),
            _ => return gpui::assets::Assets.load(path),
        };
        Ok(Some(Cow::Borrowed(asset)))
    }

    fn list(&self, path: &str) -> Result<Vec<SharedString>> {
        gpui::assets::Assets.list(path)
    }
}
