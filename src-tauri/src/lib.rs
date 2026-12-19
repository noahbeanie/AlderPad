use anyhow::Result;
use base64::Engine;
use notify::{Config, RecommendedWatcher, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl};
use tauri::webview::WebviewWindowBuilder;
use tauri_plugin_clipboard_manager::ClipboardExt;
use tokio::fs;
use tokio::io::AsyncWriteExt;

mod search;
mod wikilinks;

use search::SearchIndex;

// Note metadata for list display
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NoteMetadata {
    pub id: String,
    pub title: String,
    pub preview: String,
    pub modified: i64,
    #[serde(default)]
    pub created: i64,
    #[serde(default)]
    pub tags: Vec<String>,
}

fn file_created_secs(metadata: Option<&std::fs::Metadata>, fallback: i64) -> i64 {
    metadata
        .and_then(|m| m.created().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
        .unwrap_or(fallback)
}

/// Split optional leading YAML frontmatter (`---` ... `---` on strict delimiter lines)
/// from `content`, returning `(Some(frontmatter_body), remaining_body)` or `(None, content)`.
/// Strips an optional leading UTF-8 BOM only when checking for frontmatter.
fn split_frontmatter(content: &str) -> (Option<&str>, &str) {
    let without_bom = content.strip_prefix('\u{FEFF}').unwrap_or(content);
    let Some(after_open_dashes) = without_bom.strip_prefix("---") else {
        return (None, content);
    };
    let Some(open_nl) = after_open_dashes.find('\n') else {
        return (None, content);
    };
    let open_rest = after_open_dashes[..open_nl].trim_end_matches('\r');
    if !open_rest.chars().all(|c| c == ' ' || c == '\t') {
        return (None, content);
    }

    let rest = &after_open_dashes[open_nl + 1..];
    let mut offset = 0usize;
    while offset <= rest.len() {
        let line_end = rest[offset..]
            .find('\n')
            .map(|i| offset + i)
            .unwrap_or(rest.len());
        let line_no_cr = rest[offset..line_end].trim_end_matches('\r');
        if let Some(after_close) = line_no_cr.strip_prefix("---") {
            if after_close.chars().all(|c| c == ' ' || c == '\t') {
                let fm = &rest[..offset];
                let body_start = if line_end < rest.len() {
                    line_end + 1
                } else {
                    rest.len()
                };
                return (Some(fm), &rest[body_start..]);
            }
        }
        if line_end == rest.len() {
            break;
        }
        offset = line_end + 1;
    }

    (None, content)
}

/// Strip an unquoted trailing YAML `# comment` from a scalar/inline value.
fn strip_yaml_comment(s: &str) -> &str {
    let mut in_single = false;
    let mut in_double = false;
    let bytes = s.as_bytes();
    for (i, &b) in bytes.iter().enumerate() {
        match b {
            b'\'' if !in_double => in_single = !in_single,
            b'"' if !in_single && (i == 0 || bytes[i - 1] != b'\\') => in_double = !in_double,
            b'#' if !in_single && !in_double && i > 0 && matches!(bytes[i - 1], b' ' | b'\t') => {
                return s[..i].trim_end();
            }
            _ => {}
        }
    }
    s.trim_end()
}

/// Extract normalized, deduplicated tags from YAML frontmatter (`tags:`) and inline `#tag` tokens.
/// Skips fenced code blocks, inline code spans, headings, markdown links, wikilinks, URLs,
/// and 3/6/8-digit hex colors (e.g. `#ff8800`, `#a1b`).
pub(crate) fn extract_tags(content: &str) -> Vec<String> {
    let mut tags: std::collections::BTreeSet<String> = std::collections::BTreeSet::new();
    let normalized = content.replace("\r\n", "\n");
    let (fm_opt, body) = split_frontmatter(&normalized);

    // 1. Parse optional YAML frontmatter `tags:` (inline `[a, b]` or multiline `- a`)
    if let Some(fm) = fm_opt {
        let mut in_tags_list = false;
        for line in fm.lines() {
            let trimmed = line.trim();
            if let Some(after_raw) = trimmed.strip_prefix("tags:") {
                let after = strip_yaml_comment(after_raw.trim());
                if let Some(inner) = after.strip_prefix('[').and_then(|s| s.strip_suffix(']')) {
                    for part in inner.split(',') {
                        let t = part
                            .trim()
                            .trim_matches(|c| c == '"' || c == '\'' || c == '#')
                            .to_lowercase();
                        if !t.is_empty() && t.chars().next().is_some_and(|c| c.is_ascii_alphabetic()) {
                            tags.insert(t);
                        }
                    }
                    in_tags_list = false;
                } else if after.is_empty() {
                    in_tags_list = true;
                } else {
                    for part in after.split([',', ' ']) {
                        let t = part
                            .trim()
                            .trim_matches(|c| c == '"' || c == '\'' || c == '#')
                            .to_lowercase();
                        if !t.is_empty() && t.chars().next().is_some_and(|c| c.is_ascii_alphabetic()) {
                            tags.insert(t);
                        }
                    }
                    in_tags_list = false;
                }
            } else if in_tags_list {
                if let Some(item_raw) = trimmed.strip_prefix("- ") {
                    let item = strip_yaml_comment(item_raw.trim());
                    let t = item
                        .trim()
                        .trim_matches(|c| c == '"' || c == '\'' || c == '#')
                        .to_lowercase();
                    if !t.is_empty() && t.chars().next().is_some_and(|c| c.is_ascii_alphabetic()) {
                        tags.insert(t);
                    }
                } else if !trimmed.is_empty() && !trimmed.starts_with('#') {
                    in_tags_list = false;
                }
            }
        }
    }

    // 2. Scan inline `#tag` tokens outside fenced code blocks, inline code spans, headings, and links
    let mut in_fence = false;
    let mut fence_char = '`';
    let mut fence_len = 0usize;

    for raw_line in body.lines() {
        // Strip leading blockquote markers (`> `) so callouts/quotes are scanned accurately
        let mut line = raw_line;
        loop {
            let s = line.trim_start();
            if let Some(rest) = s.strip_prefix('>') {
                line = rest.strip_prefix(' ').unwrap_or(rest);
            } else {
                break;
            }
        }

        let trimmed = line.trim_start();
        if !in_fence {
            if let Some(first) = trimmed.chars().next() {
                if first == '`' || first == '~' {
                    let count = trimmed.chars().take_while(|&c| c == first).count();
                    let info = &trimmed[count..];
                    // CommonMark: backtick fence info strings cannot contain backticks
                    if count >= 3 && (first == '~' || !info.contains('`')) {
                        in_fence = true;
                        fence_char = first;
                        fence_len = count;
                        continue;
                    }
                }
            }
        } else {
            let count = trimmed.chars().take_while(|&c| c == fence_char).count();
            if count >= fence_len && trimmed[count..].trim().is_empty() {
                in_fence = false;
            }
            continue;
        }

        // Skip ATX heading lines (so H1 titles / headings don't produce tags)
        let hash_prefix = trimmed.bytes().take_while(|&b| b == b'#').count();
        if (1..=6).contains(&hash_prefix)
            && trimmed
                .as_bytes()
                .get(hash_prefix)
                .is_none_or(|&b| b == b' ' || b == b'\t')
        {
            continue;
        }

        let bytes = line.as_bytes();
        let mut i = 0usize;
        while i < bytes.len() {
            // Exact-run-length inline code span (`...`, ``...``, ```inline```)
            if bytes[i] == b'`' {
                let mut tick_count = 0usize;
                while i + tick_count < bytes.len() && bytes[i + tick_count] == b'`' {
                    tick_count += 1;
                }
                let search_start = i + tick_count;
                let mut j = search_start;
                let mut found_end = None;
                while j < bytes.len() {
                    if bytes[j] == b'`' {
                        let mut run = 0usize;
                        while j + run < bytes.len() && bytes[j + run] == b'`' {
                            run += 1;
                        }
                        if run == tick_count {
                            found_end = Some(j + run);
                            break;
                        }
                        j += run;
                    } else {
                        j += 1;
                    }
                }
                i = found_end.unwrap_or(search_start);
                continue;
            }

            // Skip wikilinks `[[...]]`
            if i + 1 < bytes.len() && bytes[i] == b'[' && bytes[i + 1] == b'[' {
                if let Some(rel_close) = line[i + 2..].find("]]") {
                    i = i + 2 + rel_close + 2;
                    continue;
                }
            }

            // Skip markdown links `[text](dest)` (including `/toc` `[Section](#overview)`)
            if bytes[i] == b'[' && (i == 0 || bytes[i - 1] != b'\\') {
                if let Some(rel_bracket) = line[i + 1..].find("](") {
                    let after_paren = i + 1 + rel_bracket + 2;
                    if let Some(rel_paren) = line[after_paren..].find(')') {
                        i = after_paren + rel_paren + 1;
                        continue;
                    }
                }
            }

            if bytes[i] == b'#' {
                let valid_boundary = i == 0
                    || matches!(bytes[i - 1], b' ' | b'\t' | b'(' | b'[' | b',' | b';');
                if valid_boundary && i + 1 < bytes.len() && bytes[i + 1].is_ascii_alphabetic() {
                    let start = i + 1;
                    let mut end = start;
                    while end < bytes.len()
                        && (bytes[end].is_ascii_alphanumeric()
                            || matches!(bytes[end], b'-' | b'_' | b'/'))
                    {
                        end += 1;
                    }
                    let raw = line[start..end].trim_end_matches(['/', '-', '_']);
                    let is_hex_color = matches!(raw.len(), 3 | 6 | 8)
                        && raw.bytes().all(|b| b.is_ascii_hexdigit())
                        && raw.bytes().any(|b| b.is_ascii_digit());
                    let has_empty_segment = raw.contains("//");
                    if !raw.is_empty() && !is_hex_color && !has_empty_segment {
                        tags.insert(raw.to_lowercase());
                    }
                    i = end;
                    continue;
                }
            }
            i += 1;
        }
    }

    tags.into_iter().collect()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CliStatus {
    pub supported: bool,
    pub installed: bool,
    pub path: Option<String>,
}

// Full note content
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Note {
    pub id: String,
    pub title: String,
    pub content: String,
    pub path: String,
    pub modified: i64,
}

// Theme color customization
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ThemeColors {
    pub bg: Option<String>,
    pub bg_secondary: Option<String>,
    pub bg_muted: Option<String>,
    pub bg_emphasis: Option<String>,
    pub text: Option<String>,
    pub text_muted: Option<String>,
    pub text_inverse: Option<String>,
    pub border: Option<String>,
    pub accent: Option<String>,
}

// Theme settings
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThemeSettings {
    pub mode: String, // "light" | "dark" | "system"
    pub custom_light_colors: Option<ThemeColors>,
    pub custom_dark_colors: Option<ThemeColors>,
}

impl Default for ThemeSettings {
    fn default() -> Self {
        Self {
            mode: "system".to_string(),
            custom_light_colors: None,
            custom_dark_colors: None,
        }
    }
}

// Editor font settings (simplified)
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct EditorFontSettings {
    pub base_font_family: Option<String>, // "system-sans" | "serif" | "monospace"
    pub base_font_size: Option<f32>,      // in px, default 16
    pub bold_weight: Option<i32>,         // 600, 700, 800 for headings and bold
    pub line_height: Option<f32>,         // default 1.6
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum TextDirection {
    Auto,
    Ltr,
    Rtl,
}

// App config (stored in app data directory - just the notes folder path)
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AppConfig {
    pub notes_folder: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notes_folder_uri: Option<String>,
}

// Per-folder settings (stored in .alderpad/settings.json within notes folder)
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Settings {
    pub theme: ThemeSettings,
    #[serde(rename = "editorFont")]
    pub editor_font: Option<EditorFontSettings>,
    #[serde(rename = "pinnedNoteIds")]
    pub pinned_note_ids: Option<Vec<String>>,
    #[serde(rename = "pinnedFolderPaths")]
    pub pinned_folder_paths: Option<Vec<String>>,
    #[serde(rename = "noteOrder")]
    pub note_order: Option<std::collections::HashMap<String, Vec<String>>>,
    #[serde(rename = "folderOrder")]
    pub folder_order: Option<std::collections::HashMap<String, Vec<String>>>,
    #[serde(rename = "textDirection")]
    pub text_direction: Option<TextDirection>,
    #[serde(rename = "editorWidth")]
    pub editor_width: Option<String>,
    #[serde(rename = "defaultNoteName")]
    pub default_note_name: Option<String>,
    #[serde(rename = "interfaceZoom")]
    pub interface_zoom: Option<f32>,
    #[serde(rename = "customEditorWidthPx")]
    pub custom_editor_width_px: Option<u32>,
    /// Custom sidebar width in px; `None` means the default width is used.
    #[serde(rename = "sidebarWidthPx")]
    pub sidebar_width_px: Option<u32>,
    #[serde(rename = "foldersEnabled")]
    pub folders_enabled: Option<bool>,
    #[serde(rename = "ignoredPatterns")]
    pub ignored_patterns: Option<Vec<String>>,
    #[serde(rename = "customColorsLight")]
    pub custom_colors_light: Option<std::collections::HashMap<String, String>>,
    #[serde(rename = "customColorsDark")]
    pub custom_colors_dark: Option<std::collections::HashMap<String, String>>,
    #[serde(rename = "customShortcuts")]
    pub custom_shortcuts: Option<std::collections::HashMap<String, String>>,
    #[serde(rename = "templatesSeeded")]
    pub templates_seeded: Option<bool>,
    #[serde(rename = "starterNotesSeeded")]
    pub starter_notes_seeded: Option<bool>,
    #[serde(rename = "noteSortOrder")]
    pub note_sort_order: Option<String>,
    #[serde(rename = "spellCheck")]
    pub spell_check: Option<bool>,
}

// Search result
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchResult {
    pub id: String,
    pub title: String,
    pub preview: String,
    pub modified: i64,
    pub score: f32,
}

// File watcher state
pub struct FileWatcherState {
    #[allow(dead_code)]
    watcher: RecommendedWatcher,
}

// App state with improved structure
pub struct AppState {
    pub app_config: RwLock<AppConfig>,  // notes_folder path (stored in app data)
    pub settings: RwLock<Settings>,      // per-folder settings (stored in .alderpad/)
    pub notes_cache: RwLock<HashMap<String, NoteMetadata>>,
    pub file_watcher: Mutex<Option<FileWatcherState>>,
    pub search_index: Mutex<Option<SearchIndex>>,
    pub debounce_map: Arc<Mutex<HashMap<PathBuf, Instant>>>,
    pub save_lock: tokio::sync::Mutex<()>,
}

impl Default for AppState {
    fn default() -> Self {
        Self {
            app_config: RwLock::new(AppConfig::default()),
            settings: RwLock::new(Settings::default()),
            notes_cache: RwLock::new(HashMap::new()),
            file_watcher: Mutex::new(None),
            search_index: Mutex::new(None),
            debounce_map: Arc::new(Mutex::new(HashMap::new())),
            save_lock: tokio::sync::Mutex::new(()),
        }
    }
}

/// Returns true when `id` is a canonical ISO daily note (`Daily/YYYY-MM-DD` or root `YYYY-MM-DD`).
/// Daily notes stay pinned to their date filename even when their H1 heading is customized or
/// generated from a custom `templates/Daily.md`, so clicking "Today" never creates duplicates.
fn is_iso_daily_note_id(id: &str) -> bool {
    let leaf = if let Some((folder, rest)) = id.split_once('/') {
        if !folder.eq_ignore_ascii_case("daily") || rest.contains('/') {
            return false;
        }
        rest
    } else {
        id
    };

    let bytes = leaf.as_bytes();
    if bytes.len() != 10 || bytes[4] != b'-' || bytes[7] != b'-' {
        return false;
    }
    if !bytes[0..4].iter().all(|b| b.is_ascii_digit())
        || !bytes[5..7].iter().all(|b| b.is_ascii_digit())
        || !bytes[8..10].iter().all(|b| b.is_ascii_digit())
    {
        return false;
    }
    let month: u32 = leaf[5..7].parse().unwrap_or(0);
    let day: u32 = leaf[8..10].parse().unwrap_or(0);
    (1..=12).contains(&month) && (1..=31).contains(&day)
}

/// Determine the target `(final_id, file_path, old_id_and_path)` for `save_note`.
fn resolve_save_target_id(
    folder_path: &Path,
    id: Option<String>,
    sanitized_leaf: &str,
) -> Result<(String, PathBuf, Option<(String, PathBuf)>), String> {
    if let Some(existing_id) = id {
        let old_file_path = abs_path_from_id(folder_path, &existing_id)?;

        // Keep canonical ISO daily notes anchored to their YYYY-MM-DD filename
        if is_iso_daily_note_id(&existing_id) {
            return Ok((existing_id, old_file_path, None));
        }

        // Preserve directory prefix for notes in subfolders
        let (dir_prefix, desired_id) = if let Some(pos) = existing_id.rfind('/') {
            let prefix = &existing_id[..pos];
            (Some(prefix.to_string()), format!("{}/{}", prefix, sanitized_leaf))
        } else {
            (None, sanitized_leaf.to_string())
        };

        if existing_id != desired_id {
            let mut new_id = desired_id.clone();
            let mut counter = 1;

            // Allow case-only renames only when both paths refer to the same filesystem entry (macOS/Windows)
            while new_id != existing_id
                && abs_path_from_id(folder_path, &new_id)
                    .map(|p| p.exists() && !is_same_filesystem_entry(&old_file_path, &p))
                    .unwrap_or(false)
            {
                new_id = if let Some(ref prefix) = dir_prefix {
                    format!("{}/{}-{}", prefix, sanitized_leaf, counter)
                } else {
                    format!("{}-{}", sanitized_leaf, counter)
                };
                counter += 1;
            }

            let new_file_path = abs_path_from_id(folder_path, &new_id)?;
            Ok((new_id, new_file_path, Some((existing_id, old_file_path))))
        } else {
            Ok((existing_id, old_file_path, None))
        }
    } else {
        // New notes go in root
        let mut new_id = sanitized_leaf.to_string();
        let mut counter = 1;

        while abs_path_from_id(folder_path, &new_id)
            .map(|p| p.exists())
            .unwrap_or(false)
        {
            new_id = format!("{}-{}", sanitized_leaf, counter);
            counter += 1;
        }

        let new_file_path = abs_path_from_id(folder_path, &new_id)?;
        Ok((new_id, new_file_path, None))
    }
}

async fn remove_file_with_retry(path: &Path) {
    for attempt in 0..4u64 {
        match fs::remove_file(path).await {
            Ok(()) => return,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return,
            Err(_) if attempt < 3 => {
                tokio::time::sleep(Duration::from_millis(40 * (attempt + 1))).await;
            }
            Err(_) => return,
        }
    }
}

fn is_windows_reserved_name(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or(name).trim_end_matches(' ');
    matches!(
        stem.to_ascii_uppercase().as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    )
}

fn is_same_filesystem_entry(a: &Path, b: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        match (std::fs::symlink_metadata(a), std::fs::symlink_metadata(b)) {
            (Ok(ma), Ok(mb)) => ma.dev() == mb.dev() && ma.ino() == mb.ino(),
            _ => false,
        }
    }
    #[cfg(not(unix))]
    {
        match (std::fs::canonicalize(a), std::fs::canonicalize(b)) {
            (Ok(ca), Ok(cb)) => ca == cb,
            _ => a.to_string_lossy().eq_ignore_ascii_case(&b.to_string_lossy()),
        }
    }
}

fn has_parent_dir_component(s: &str) -> bool {
    Path::new(s)
        .components()
        .any(|c| matches!(c, std::path::Component::ParentDir | std::path::Component::CurDir))
}

fn is_blocked_asset_extension(path: &Path) -> bool {
    let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
        return false;
    };
    matches!(
        ext.to_ascii_lowercase().as_str(),
        "exe"
            | "bat"
            | "cmd"
            | "com"
            | "msi"
            | "msp"
            | "ps1"
            | "psm1"
            | "vbs"
            | "vbe"
            | "js"
            | "jse"
            | "wsf"
            | "wsh"
            | "scr"
            | "pif"
            | "hta"
            | "cpl"
            | "sh"
            | "bash"
            | "zsh"
            | "command"
            | "app"
            | "desktop"
            | "run"
            | "appimage"
            | "jar"
            | "dll"
            | "so"
            | "dylib"
            | "reg"
    )
}

// Utility: Sanitize filename from title
fn sanitize_filename(title: &str) -> String {
    let sanitized: String = title
        .chars()
        .filter(|c| *c != '\u{00A0}' && *c != '\u{FEFF}' && !c.is_ascii_control())
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '-',
            _ => c,
        })
        .collect();

    let trimmed = sanitized.trim();
    if trimmed.is_empty() || trimmed == "." || trimmed == ".." || is_effectively_empty(trimmed) {
        return "Untitled".to_string();
    }

    // Truncate to <= 200 UTF-8 bytes on a char boundary to stay safely under 255-byte filesystem limits
    let mut out = if trimmed.len() > 200 {
        let mut end = 200;
        while !trimmed.is_char_boundary(end) {
            end -= 1;
        }
        trimmed[..end].trim_end().to_string()
    } else {
        trimmed.to_string()
    };

    if out.is_empty() || out == "." || out == ".." {
        return "Untitled".to_string();
    }
    if is_windows_reserved_name(&out) {
        out = format!("{}-note", out);
    }
    out
}

fn ordinal_suffix(day: u32) -> &'static str {
    match (day % 100, day % 10) {
        (11..=13, _) => "th",
        (_, 1) => "st",
        (_, 2) => "nd",
        (_, 3) => "rd",
        _ => "th",
    }
}

/// Expands template tags in a note name template using local timezone
fn expand_note_name_template(template: &str) -> String {
    use chrono::{Datelike, Local};

    let mut result = template.to_string();

    // Get current time in local timezone
    let now = Local::now();

    // Timestamp tag (Unix timestamp)
    result = result.replace("{timestamp}", &now.timestamp().to_string());

    // Date tags
    result = result.replace("{date}", &now.format("%Y-%m-%d").to_string());
    result = result.replace("{year}", &now.format("%Y").to_string());
    result = result.replace("{month}", &now.format("%m").to_string());
    result = result.replace("{day}", &now.format("%d").to_string());

    // Text-based date tags (English, locale-independent)
    result = result.replace("{monthName}", &now.format("%B").to_string());
    result = result.replace("{monthShort}", &now.format("%b").to_string());
    result = result.replace("{weekday}", &now.format("%A").to_string());
    result = result.replace("{weekdayShort}", &now.format("%a").to_string());
    let day_num = now.day();
    result = result.replace(
        "{dayOrdinal}",
        &format!("{}{}", day_num, ordinal_suffix(day_num)),
    );

    // Time tags (use dash instead of colon for filename safety)
    result = result.replace("{time}", &now.format("%H-%M-%S").to_string());

    // Note: {counter} is handled in create_note function

    result
}

// Utility: Check if a string is effectively empty
fn is_effectively_empty(s: &str) -> bool {
    s.chars()
        .all(|c| c.is_whitespace() || c == '\u{00A0}' || c == '\u{FEFF}')
}

/// Strip YAML frontmatter (leading `---` ... `---` block on strict delimiter lines) from content.
pub(crate) fn strip_frontmatter(content: &str) -> &str {
    split_frontmatter(content).1
}

// Utility: Extract title from markdown content
pub(crate) fn extract_title(content: &str) -> String {
    let body = strip_frontmatter(content);
    for line in body.lines() {
        let trimmed = line.trim();
        if trimmed == "#" {
            continue;
        }
        if let Some(title) = trimmed.strip_prefix("# ") {
            let title = title.trim();
            if !is_effectively_empty(title) {
                return title.to_string();
            }
            continue;
        }
        if !is_effectively_empty(trimmed) {
            return trimmed.chars().take(50).collect();
        }
    }
    "Untitled".to_string()
}

// Utility: Generate preview from content (strip markdown formatting)
pub(crate) fn generate_preview(content: &str) -> String {
    let body = strip_frontmatter(content);
    // Skip the first line (title), find first non-empty line
    for line in body.lines().skip(1) {
        let trimmed = line.trim();
        if !trimmed.is_empty() {
            let stripped = strip_markdown(trimmed);
            if !stripped.is_empty() {
                return stripped.chars().take(100).collect();
            }
        }
    }
    String::new()
}

// Strip common markdown formatting from text
pub(crate) fn strip_markdown(text: &str) -> String {
    let mut result = text.to_string();

    // Remove heading markers (##, ###, etc.)
    let trimmed = result.trim_start();
    if trimmed.starts_with('#') {
        result = trimmed.trim_start_matches('#').trim_start().to_string();
    }

    // Remove strikethrough (~~text~~) - before other markers
    while let Some(start) = result.find("~~") {
        if let Some(end) = result[start + 2..].find("~~") {
            let inner = &result[start + 2..start + 2 + end];
            result = format!("{}{}{}", &result[..start], inner, &result[start + 4 + end..]);
        } else {
            break;
        }
    }

    // Remove bold (**text** or __text__) - before italic
    while let Some(start) = result.find("**") {
        if let Some(end) = result[start + 2..].find("**") {
            let inner = &result[start + 2..start + 2 + end];
            result = format!("{}{}{}", &result[..start], inner, &result[start + 4 + end..]);
        } else {
            break;
        }
    }
    while let Some(start) = result.find("__") {
        if let Some(end) = result[start + 2..].find("__") {
            let inner = &result[start + 2..start + 2 + end];
            result = format!("{}{}{}", &result[..start], inner, &result[start + 4 + end..]);
        } else {
            break;
        }
    }

    // Remove inline code (`code`)
    while let Some(start) = result.find('`') {
        if let Some(end) = result[start + 1..].find('`') {
            let inner = &result[start + 1..start + 1 + end];
            result = format!("{}{}{}", &result[..start], inner, &result[start + 2 + end..]);
        } else {
            break;
        }
    }

    // Remove images ![alt](url) - must come before links
    let img_re = regex::Regex::new(r"!\[([^\]]*)\]\([^)]+\)").unwrap();
    result = img_re.replace_all(&result, "$1").to_string();

    // Remove links [text](url)
    let link_re = regex::Regex::new(r"\[([^\]]+)\]\([^)]+\)").unwrap();
    result = link_re.replace_all(&result, "$1").to_string();

    // Remove italic (*text* or _text_) - simple approach after bold is removed
    // Match *text* where text doesn't contain *
    while let Some(start) = result.find('*') {
        if let Some(end) = result[start + 1..].find('*') {
            if end > 0 {
                let inner = &result[start + 1..start + 1 + end];
                result = format!("{}{}{}", &result[..start], inner, &result[start + 2 + end..]);
            } else {
                break;
            }
        } else {
            break;
        }
    }
    // Match _text_ where text doesn't contain _
    while let Some(start) = result.find('_') {
        if let Some(end) = result[start + 1..].find('_') {
            if end > 0 {
                let inner = &result[start + 1..start + 1 + end];
                result = format!("{}{}{}", &result[..start], inner, &result[start + 2 + end..]);
            } else {
                break;
            }
        } else {
            break;
        }
    }

    // Remove task list markers
    result = result
        .replace("- [ ] ", "")
        .replace("- [x] ", "")
        .replace("- [X] ", "");

    // Remove list markers at start (-, *, +, 1.)
    let list_re = regex::Regex::new(r"^(\s*[-+*]|\s*\d+\.)\s+").unwrap();
    result = list_re.replace(&result, "").to_string();

    result.trim().to_string()
}

/// Directories to exclude from note discovery and ID resolution (app-internal, always excluded).
const EXCLUDED_DIRS: &[&str] = &[".git", ".alderpad", ".obsidian", ".trash", "assets", "templates"];

/// Default user-configurable directories to ignore (common build/dependency folders).
const DEFAULT_IGNORED_DIRS: &[&str] = &[
    "node_modules",
    ".next",
    ".nuxt",
    "dist",
    "build",
    "out",
    "target",
    "vendor",
    "__pycache__",
    ".venv",
    "venv",
    ".cache",
    "coverage",
    ".svn",
    ".hg",
    "bower_components",
    ".turbo",
    ".parcel-cache",
];

/// Get the effective ignored directories from settings (or defaults if not customized).
fn get_effective_ignored_dirs(settings: &Settings) -> Vec<String> {
    settings.ignored_patterns.clone().unwrap_or_else(|| {
        DEFAULT_IGNORED_DIRS.iter().map(|s| s.to_string()).collect()
    })
}

fn is_excluded_dir_name(name: &str) -> bool {
    EXCLUDED_DIRS.iter().any(|d| d.eq_ignore_ascii_case(name))
}

/// Filter for WalkDir: skips excluded and user-ignored directories (never the vault root itself).
pub(crate) fn is_visible_notes_entry(entry: &walkdir::DirEntry, ignored_dirs: &[String]) -> bool {
    if entry.depth() == 0 {
        return true;
    }
    if entry.file_type().is_dir() {
        let name = entry.file_name().to_str().unwrap_or("");
        return !is_excluded_dir_name(name) && !ignored_dirs.iter().any(|d| d.eq_ignore_ascii_case(name));
    }
    true
}

/// Convert an absolute file path to a note ID (relative path from notes root, no .md extension, POSIX separators).
/// Returns None if the path is outside the root, not a .md file, or in an excluded/ignored directory.
pub(crate) fn id_from_abs_path(notes_root: &Path, file_path: &Path, ignored_dirs: &[String]) -> Option<String> {
    let rel = file_path.strip_prefix(notes_root).ok()?;

    // Skip files inside excluded or ignored directories.
    // Only block specific known dirs so that dot-prefixed *files* like ".foo.md" are still visible.
    for component in rel.parent().unwrap_or(Path::new("")).components() {
        if let std::path::Component::Normal(name) = component {
            let name_str = name.to_str()?;
            if is_excluded_dir_name(name_str) || ignored_dirs.iter().any(|d| d.eq_ignore_ascii_case(name_str)) {
                return None;
            }
        }
    }

    // Must be a .md file
    if file_path.extension()?.to_str()? != "md" {
        return None;
    }

    // Build ID: relative path without .md suffix, using POSIX separators.
    // Strip .md by converting to string and trimming (avoids with_extension
    // which breaks on stems containing dots like "meeting.2024-01-15.md").
    let rel_str = rel.to_str()?;
    let id = rel_str.strip_suffix(".md")?.replace(std::path::MAIN_SEPARATOR, "/");

    if id.is_empty() {
        None
    } else {
        Some(id)
    }
}

/// Convert a note ID to an absolute file path. Validates against path traversal.
fn abs_path_from_id(notes_root: &Path, id: &str) -> Result<PathBuf, String> {
    if id.trim().is_empty() {
        return Err("Invalid note ID: cannot be empty".to_string());
    }
    if id.contains('\\') || id.contains('\0') {
        return Err("Invalid note ID: invalid characters".to_string());
    }

    let rel = Path::new(id);

    for component in rel.components() {
        match component {
            std::path::Component::ParentDir => {
                return Err("Invalid note ID: parent directory references not allowed".to_string());
            }
            std::path::Component::CurDir => {
                return Err("Invalid note ID: current directory references not allowed".to_string());
            }
            std::path::Component::RootDir | std::path::Component::Prefix(_) => {
                return Err("Invalid note ID: absolute paths not allowed".to_string());
            }
            std::path::Component::Normal(name) => {
                if let Some(name_str) = name.to_str() {
                    if is_excluded_dir_name(name_str) {
                        return Err(format!("Invalid note ID: '{}' is a reserved directory", name_str));
                    }
                }
            }
        }
    }

    // Append ".md" via OsString to avoid with_extension replacing dots in stems
    // (e.g. "meeting.2024-01-15" would become "meeting.md" with with_extension)
    let joined = notes_root.join(rel);
    let mut file_path_os = joined.into_os_string();
    file_path_os.push(".md");
    let file_path = PathBuf::from(file_path_os);

    if !file_path.starts_with(notes_root) {
        return Err("Invalid note ID: path escapes notes folder".to_string());
    }

    // If notes_root exists on disk, verify the target (or deepest existing ancestor)
    // does not escape notes_root via a symlink.
    if let Ok(canonical_root) = std::fs::canonicalize(notes_root) {
        let mut probe = file_path.as_path();
        while !probe.exists() && std::fs::symlink_metadata(probe).is_err() {
            match probe.parent() {
                Some(p) if !p.as_os_str().is_empty() => probe = p,
                _ => break,
            }
        }
        if probe != notes_root {
            if let Ok(canonical_probe) = std::fs::canonicalize(probe) {
                if !canonical_probe.starts_with(&canonical_root) {
                    return Err("Invalid note ID: symlink escapes notes folder".to_string());
                }
            }
        }
    }

    Ok(file_path)
}

// Get app config file path (in app data directory)
fn get_app_config_path(app: &AppHandle) -> Result<PathBuf> {
    let app_data = app.path().app_data_dir()?;
    std::fs::create_dir_all(&app_data)?;
    Ok(app_data.join("config.json"))
}

// Get per-folder settings file path (in .alderpad/ within notes folder).
// Does not create directories so reading settings never mutates unmounted paths.
fn get_settings_path(notes_folder: &str) -> PathBuf {
    PathBuf::from(notes_folder)
        .join(".alderpad")
        .join("settings.json")
}

// Load app config from disk (notes folder path)
fn load_app_config(app: &AppHandle) -> AppConfig {
    let path = match get_app_config_path(app) {
        Ok(p) => p,
        Err(_) => return AppConfig::default(),
    };

    if path.exists() {
        std::fs::read_to_string(&path)
            .ok()
            .and_then(|content| serde_json::from_str(&content).ok())
            .unwrap_or_default()
    } else {
        AppConfig::default()
    }
}

// Save app config to disk
fn save_app_config(app: &AppHandle, config: &AppConfig) -> Result<()> {
    let path = get_app_config_path(app)?;
    let content = serde_json::to_string_pretty(config)?;
    std::fs::write(path, content)?;
    Ok(())
}

// Load per-folder settings from disk
fn load_settings(notes_folder: &str) -> Settings {
    let path = get_settings_path(notes_folder);

    if path.exists() {
        std::fs::read_to_string(&path)
            .ok()
            .and_then(|content| serde_json::from_str(&content).ok())
            .unwrap_or_default()
    } else {
        Settings::default()
    }
}

// Save per-folder settings to disk atomically
fn save_settings(notes_folder: &str, settings: &Settings) -> Result<()> {
    let path = get_settings_path(notes_folder);
    let content = serde_json::to_string_pretty(settings)?;
    wikilinks::write_file_atomic_sync(&path, content.as_bytes())?;
    Ok(())
}

// Clean up old entries from debounce map (entries older than 5 seconds)
fn cleanup_debounce_map(map: &Mutex<HashMap<PathBuf, Instant>>) {
    let mut map = map.lock().expect("debounce map mutex");
    let now = Instant::now();
    map.retain(|_, last| now.duration_since(*last) < Duration::from_secs(5));
}

#[cfg(target_os = "linux")]
fn is_network_uri(path: &str) -> bool {
    let lower = path.to_lowercase();
    lower.starts_with("smb://")
        || lower.starts_with("sftp://")
        || lower.starts_with("nfs://")
        || lower.starts_with("webdav://")
        || lower.starts_with("webdavs://")
        || lower.starts_with("ftp://")
}

/// Ask KDE's KIO-FUSE daemon (via D-Bus) to mount a network URL (e.g. smb://nas/share)
/// and return the resulting local FUSE filesystem path.
#[cfg(target_os = "linux")]
fn mount_network_uri_kio_fuse(uri: &str) -> Result<PathBuf, String> {
    // Try qdbus6 first (installed on KDE Plasma 6 / CachyOS)
    if let Ok(output) = std::process::Command::new("qdbus6")
        .args([
            "org.kde.KIOFuse",
            "/org/kde/KIOFuse",
            "org.kde.KIOFuse.VFS.mountUrl",
            uri,
        ])
        .output()
    {
        if output.status.success() {
            let mounted = String::from_utf8_lossy(&output.stdout).trim().to_string();
            if !mounted.is_empty() {
                return Ok(PathBuf::from(mounted));
            }
        }
    }

    // Fallback to gdbus
    if let Ok(output) = std::process::Command::new("gdbus")
        .args([
            "call",
            "--session",
            "--dest",
            "org.kde.KIOFuse",
            "--object-path",
            "/org/kde/KIOFuse",
            "--method",
            "org.kde.KIOFuse.VFS.mountUrl",
            uri,
        ])
        .output()
    {
        if output.status.success() {
            let stdout = String::from_utf8_lossy(&output.stdout);
            // gdbus returns: ('/run/user/1000/kio-fuse-XXXXXX/smb/...',)
            if let Some(start) = stdout.find('\'') {
                if let Some(end) = stdout[start + 1..].find('\'') {
                    let mounted = &stdout[start + 1..start + 1 + end];
                    if !mounted.is_empty() {
                        return Ok(PathBuf::from(mounted));
                    }
                }
            }
        }
    }

    Err(format!(
        "Could not mount network location '{}'. Open it once in Dolphin (or mount it locally) and try again.",
        uri
    ))
}

/// If a path lives under a temporary KDE kio-fuse mount (/run/user/<uid>/kio-fuse-<id>/<proto>/<rest>),
/// reconstruct its canonical network URI (e.g. smb://<rest>) so AlderPad can auto-remount it after reboot.
#[cfg(target_os = "linux")]
fn extract_kio_fuse_uri(path: &Path) -> Option<String> {
    let s = path.to_string_lossy();
    let idx = s.find("/kio-fuse-")?;
    let after = &s[idx + "/kio-fuse-".len()..];
    let slash_after_id = after.find('/')?;
    let remainder = &after[slash_after_id + 1..];
    let slash_after_proto = remainder.find('/')?;
    let proto = &remainder[..slash_after_proto];
    let rest = &remainder[slash_after_proto + 1..];
    if rest.is_empty() {
        return None;
    }
    Some(format!("{}://{}", proto, rest))
}

// Normalize notes folder path from plain paths, file:// URIs, and Linux network URIs (smb://, sftp://, etc.).
fn normalize_notes_folder_path(path: &str) -> Result<PathBuf, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("Notes folder path is empty".to_string());
    }

    #[cfg(target_os = "linux")]
    if is_network_uri(trimmed) {
        return mount_network_uri_kio_fuse(trimmed);
    }

    if trimmed.starts_with("file://") {
        let parsed = url::Url::parse(trimmed)
            .map_err(|e| format!("Invalid file URL for notes folder: {}", e))?;
        return parsed
            .to_file_path()
            .map_err(|_| "Invalid file URL for notes folder".to_string());
    }

    // Expand leading ~ to home directory (HOME on Unix, USERPROFILE on Windows)
    if trimmed == "~" || trimmed.starts_with("~/") || trimmed.starts_with("~\\") {
        if let Ok(home) = std::env::var("HOME").or_else(|_| std::env::var("USERPROFILE")) {
            let suffix = trimmed
                .strip_prefix("~/")
                .or_else(|| trimmed.strip_prefix("~\\"))
                .unwrap_or("");
            return Ok(PathBuf::from(home).join(suffix));
        }
    }

    Ok(PathBuf::from(trimmed))
}

/// Shared initialization logic for setting a notes folder.
/// Creates required directories, verifies write access, updates config/settings,
/// adds asset protocol scope, and rebuilds the search index.
fn initialize_notes_folder(app: &AppHandle, path_buf: &PathBuf, state: &AppState) -> Result<String, String> {
    let normalized_path = path_buf.to_string_lossy().into_owned();

    // Verify it's a valid directory
    if !path_buf.exists() {
        std::fs::create_dir_all(path_buf).map_err(|e| e.to_string())?;
    }

    // Create assets folder
    let assets = path_buf.join("assets");
    std::fs::create_dir_all(&assets).map_err(|e| e.to_string())?;

    // Create .alderpad config folder
    let alderpad_dir = path_buf.join(".alderpad");
    std::fs::create_dir_all(&alderpad_dir).map_err(|e| e.to_string())?;

    // Verify write access early to avoid later silent failures
    let write_test_path = alderpad_dir.join(".write-test");
    std::fs::write(&write_test_path, b"ok")
        .map_err(|e| format!("Notes folder is not writable: {}", e))?;
    let _ = std::fs::remove_file(&write_test_path);

    // Load per-folder settings (starts fresh with defaults if none exist)
    let mut settings = load_settings(&normalized_path);

    // Seed showcase notes & folders once if the chosen notes folder is brand-new and empty
    seed_starter_notes_if_empty(path_buf, &normalized_path, &mut settings);

    // Update app config
    {
        let mut app_config = state.app_config.write().expect("app_config write lock");
        app_config.notes_folder = Some(normalized_path.clone());
        #[cfg(target_os = "linux")]
        {
            app_config.notes_folder_uri = extract_kio_fuse_uri(path_buf);
        }
    }

    // Update settings in memory
    {
        let mut current_settings = state.settings.write().expect("settings write lock");
        *current_settings = settings;
    }

    // Save app config to disk
    {
        let app_config = state.app_config.read().expect("app_config read lock");
        save_app_config(app, &app_config).map_err(|e| e.to_string())?;
    }

    // Add notes folder to asset protocol scope so images can be served
    let _ = app.asset_protocol_scope().allow_directory(path_buf, true);

    // Initialize in-memory search index
    let search_index = SearchIndex::new();
    let ignored_dirs = {
        let settings = state.settings.read().expect("settings read lock");
        get_effective_ignored_dirs(&settings)
    };
    let _ = search_index.rebuild_index(path_buf, &ignored_dirs);
    {
        let mut index = state.search_index.lock().expect("search index mutex");
        *index = Some(search_index);
    }

    Ok(normalized_path)
}

// TAURI COMMANDS

#[tauri::command]
fn get_default_notes_folder(app: AppHandle) -> Result<String, String> {
    let base = app
        .path()
        .document_dir()
        .or_else(|_| app.path().home_dir())
        .map_err(|e| format!("Could not resolve default folder: {}", e))?;
    Ok(base.join("AlderPad").to_string_lossy().into_owned())
}

#[tauri::command]
fn get_notes_folder(state: State<AppState>) -> Option<String> {
    state
        .app_config
        .read()
        .expect("app_config read lock")
        .notes_folder
        .clone()
}

#[tauri::command]
fn set_notes_folder(app: AppHandle, path: String, state: State<AppState>) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    let explicit_network_uri = if is_network_uri(path.trim()) {
        Some(path.trim().to_string())
    } else {
        None
    };

    let path_buf = normalize_notes_folder_path(&path)?;
    initialize_notes_folder(&app, &path_buf, &state)?;

    #[cfg(target_os = "linux")]
    if let Some(uri) = explicit_network_uri {
        let mut app_config = state.app_config.write().expect("app_config write lock");
        app_config.notes_folder_uri = Some(uri);
        let _ = save_app_config(&app, &app_config);
    }

    Ok(())
}

#[tauri::command]
async fn list_notes(state: State<'_, AppState>) -> Result<Vec<NoteMetadata>, String> {
    let folder = {
        let app_config = state.app_config.read().expect("app_config read lock");
        app_config
            .notes_folder
            .clone()
            .ok_or("Notes folder not set")?
    };

    let path = PathBuf::from(&folder);
    if !path.exists() {
        return Ok(vec![]);
    }

    let ignored_dirs = {
        let settings = state.settings.read().expect("settings read lock");
        get_effective_ignored_dirs(&settings)
    };

    let path_clone = path.clone();
    let discovered = tokio::task::spawn_blocking(move || {
        use walkdir::WalkDir;
        let mut results: Vec<(String, String, String, i64, i64, Vec<String>)> = Vec::new();
        for entry in WalkDir::new(&path_clone)
            .max_depth(10)
            .into_iter()
            .filter_entry(|e| is_visible_notes_entry(e, &ignored_dirs))
            .flatten()
        {
            let file_path = entry.path();
            if !entry.file_type().is_file() {
                continue;
            }
            if let Some(id) = id_from_abs_path(&path_clone, file_path, &ignored_dirs) {
                if let Ok(content) = std::fs::read_to_string(file_path) {
                    let meta = entry.metadata().ok();
                    let modified = meta
                        .as_ref()
                        .and_then(|m| m.modified().ok())
                        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                        .map(|d| d.as_secs() as i64)
                        .unwrap_or(0);
                    let created = file_created_secs(meta.as_ref(), modified);
                    let title = extract_title(&content);
                    let preview = generate_preview(&content);
                    let tags = extract_tags(&content);
                    results.push((id, title, preview, modified, created, tags));
                }
            }
        }
        results
    })
    .await
    .map_err(|e| e.to_string())?;

    let mut notes: Vec<NoteMetadata> = discovered
        .into_iter()
        .map(|(id, title, preview, modified, created, tags)| NoteMetadata {
            id,
            title,
            preview,
            modified,
            created,
            tags,
        })
        .collect();

    // Load pinned note IDs from settings
    let pinned_ids: HashSet<String> = {
        let settings = state.settings.read().expect("settings read lock");
        settings
            .pinned_note_ids
            .as_ref()
            .map(|ids| ids.iter().cloned().collect())
            .unwrap_or_default()
    };

    // Sort: pinned notes first (by date), then unpinned notes (by date)
    notes.sort_by(|a, b| {
        let a_pinned = pinned_ids.contains(&a.id);
        let b_pinned = pinned_ids.contains(&b.id);

        match (a_pinned, b_pinned) {
            (true, false) => std::cmp::Ordering::Less,    // a pinned, b not -> a first
            (false, true) => std::cmp::Ordering::Greater, // b pinned, a not -> b first
            _ => b.modified.cmp(&a.modified),             // both same status -> sort by date (newest first)
        }
    });

    // Update cache efficiently
    {
        let mut cache = state.notes_cache.write().expect("cache write lock");
        cache.clear();
        for note in &notes {
            cache.insert(note.id.clone(), note.clone());
        }
    }

    Ok(notes)
}

#[tauri::command]
async fn read_note(id: String, state: State<'_, AppState>) -> Result<Note, String> {
    let folder = {
        let app_config = state.app_config.read().expect("app_config read lock");
        app_config
            .notes_folder
            .clone()
            .ok_or("Notes folder not set")?
    };

    let folder_path = PathBuf::from(&folder);
    let file_path = abs_path_from_id(&folder_path, &id)?;
    if !file_path.exists() {
        return Err("Note not found".to_string());
    }

    let content = fs::read_to_string(&file_path)
        .await
        .map_err(|e| e.to_string())?;
    let metadata = fs::metadata(&file_path)
        .await
        .map_err(|e| e.to_string())?;

    let modified = metadata
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);

    Ok(Note {
        id,
        title: extract_title(&content),
        content,
        path: file_path.to_string_lossy().into_owned(),
        modified,
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct WikilinksUpdatedPayload {
    count: usize,
    files: usize,
    updated_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct NoteConflictPayload {
    conflict_id: String,
    original_title: String,
}

#[tauri::command]
async fn save_note(
    id: Option<String>,
    content: String,
    expected_modified: Option<i64>,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Note, String> {
    let folder = {
        let app_config = state.app_config.read().expect("app_config read lock");
        app_config
            .notes_folder
            .clone()
            .ok_or("Notes folder not set")?
    };
    let folder_path = PathBuf::from(&folder);

    // Serialize saves across the vault so overlapping autosaves / flushes never race
    // on rename (`Note.md` + `Note-1.md`) or trigger false conflict copies against our own save.
    let _save_guard = state.save_lock.lock().await;

    // External-edit conflict backup protection (multi-device / NAS safety):
    // If the file on disk was modified externally after we loaded it and has different content,
    // preserve the external version as a timestamped Conflict copy before saving our edits.
    if let (Some(ref existing_id), Some(expected_mtime)) = (&id, expected_modified) {
        if let Ok(existing_path) = abs_path_from_id(&folder_path, existing_id) {
            if let Ok(meta) = fs::metadata(&existing_path).await {
                let disk_mtime = meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_secs() as i64)
                    .unwrap_or(0);
                // 1-second grace window avoids false positives on SMB/FAT/kio-fuse timestamp rounding
                if disk_mtime.abs_diff(expected_mtime) > 1 {
                    if let Ok(disk_content) = fs::read_to_string(&existing_path).await {
                        if disk_content != content {
                            let ts = chrono::Local::now().format("%Y-%m-%d %H-%M-%S").to_string();
                            let (conflict_id, conflict_path) =
                                wikilinks::build_conflict_backup_path(&folder_path, existing_id, &ts);
                            if let Some(parent) = conflict_path.parent() {
                                let _ = fs::create_dir_all(parent).await;
                            }
                            if fs::write(&conflict_path, disk_content.as_bytes()).await.is_ok() {
                                let conflict_title = extract_title(&disk_content);
                                let conflict_modified = fs::metadata(&conflict_path)
                                    .await
                                    .ok()
                                    .and_then(|m| m.modified().ok())
                                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                                    .map(|d| d.as_secs() as i64)
                                    .unwrap_or(disk_mtime);
                                {
                                    let index = state.search_index.lock().expect("search index mutex");
                                    if let Some(ref search_index) = *index {
                                        let _ = search_index.index_note(
                                            &conflict_id,
                                            &conflict_title,
                                            &disk_content,
                                            conflict_modified,
                                        );
                                    }
                                }
                                let _ = app.emit(
                                    "note-conflict-saved",
                                    NoteConflictPayload {
                                        conflict_id,
                                        original_title: extract_title(&content),
                                    },
                                );
                            }
                        }
                    }
                }
            }
        }
    }

    let title = extract_title(&content);
    let sanitized_leaf = sanitize_filename(&title);

    // Determine the file ID and path, handling renames (keeping ISO daily notes anchored to their date)
    let (final_id, file_path, old_id) =
        resolve_save_target_id(&folder_path, id, &sanitized_leaf)?;

    let is_case_only_rename = old_id
        .as_ref()
        .map(|(old, old_path)| {
            old.eq_ignore_ascii_case(&final_id)
                && *old != final_id
                && is_same_filesystem_entry(old_path, &file_path)
        })
        .unwrap_or(false);

    // For case-only renames, rename first so case-insensitive filesystems update casing cleanly
    if is_case_only_rename {
        if let Some((_, ref old_file_path)) = old_id {
            if old_file_path.exists() {
                let _ = fs::rename(old_file_path, &file_path).await;
            }
        }
    }

    // Write the file atomically (temp file + rename) so a crash or SMB blip can never leave a 0-byte note
    wikilinks::write_file_atomic(file_path.clone(), content.as_bytes().to_vec()).await?;

    // Delete old file AFTER successful write (with short retry for transient Windows AV/sync locks)
    if !is_case_only_rename {
        if let Some((_, ref old_file_path)) = old_id {
            if old_file_path.exists() && *old_file_path != file_path {
                remove_file_with_retry(old_file_path).await;
            }
        }
    }

    let metadata = fs::metadata(&file_path)
        .await
        .map_err(|e| e.to_string())?;
    let modified = metadata
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);

    // Update search index (delete old entry if renamed, then add new)
    {
        let index = state.search_index.lock().expect("search index mutex");
        if let Some(ref search_index) = *index {
            if let Some((ref old_id_str, _)) = old_id {
                let _ = search_index.delete_note(old_id_str);
            }
            let _ = search_index.index_note(&final_id, &title, &content, modified);
        }
    }

    // Update cache (remove old entry if renamed)
    if let Some((ref old_id_str, _)) = old_id {
        let mut cache = state.notes_cache.write().expect("cache write lock");
        cache.remove(old_id_str);
    }

    // Automatically rewrite [[wikilinks]] across the notes folder when a note renames
    if let Some((ref old_id_str, _)) = old_id {
        if *old_id_str != final_id {
            let ignored_dirs = {
                let settings = state.settings.read().expect("settings read lock");
                get_effective_ignored_dirs(&settings)
            };
            let folder_clone = folder_path.clone();
            let old_clone = old_id_str.clone();
            let new_clone = final_id.clone();
            let updated_files = tauri::async_runtime::spawn_blocking(move || {
                wikilinks::rewrite_wikilinks_across_folder(
                    &folder_clone,
                    &old_clone,
                    &new_clone,
                    &ignored_dirs,
                )
            })
            .await
            .unwrap_or_default();

            if !updated_files.is_empty() {
                let total_replacements: usize =
                    updated_files.iter().map(|f| f.replacements).sum();
                let updated_ids: Vec<String> =
                    updated_files.iter().map(|f| f.id.clone()).collect();
                {
                    let index = state.search_index.lock().expect("search index mutex");
                    if let Some(ref search_index) = *index {
                        for f in &updated_files {
                            let f_title = extract_title(&f.content);
                            let _ = search_index.index_note(&f.id, &f_title, &f.content, f.modified);
                        }
                    }
                }
                {
                    let mut cache = state.notes_cache.write().expect("cache write lock");
                    for f in &updated_files {
                        if let Some(meta) = cache.get_mut(&f.id) {
                            meta.modified = f.modified;
                        }
                    }
                }
                let _ = app.emit(
                    "wikilinks-updated",
                    WikilinksUpdatedPayload {
                        count: total_replacements,
                        files: updated_files.len(),
                        updated_ids,
                    },
                );
            }
        }
    }

    Ok(Note {
        id: final_id,
        title,
        content,
        path: file_path.to_string_lossy().into_owned(),
        modified,
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TrashedNote {
    trash_id: String,
    original_id: String,
    title: String,
    deleted_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DailyNoteResult {
    note: Note,
    created: bool,
}

async fn read_trash_index(trash_dir: &Path) -> Vec<TrashedNote> {
    let index_path = trash_dir.join("index.json");
    match fs::read_to_string(&index_path).await {
        Ok(raw) => serde_json::from_str::<Vec<TrashedNote>>(&raw).unwrap_or_default(),
        Err(_) => Vec::new(),
    }
}

async fn write_trash_index(trash_dir: &Path, entries: &[TrashedNote]) -> Result<(), String> {
    fs::create_dir_all(trash_dir)
        .await
        .map_err(|e| e.to_string())?;
    let index_path = trash_dir.join("index.json");
    let json = serde_json::to_string_pretty(entries).map_err(|e| e.to_string())?;
    wikilinks::write_file_atomic(index_path, json.into_bytes()).await
}

async fn move_file_resilient(from: &Path, to: &Path) -> Result<(), String> {
    if let Some(parent) = to.parent() {
        fs::create_dir_all(parent)
            .await
            .map_err(|e| e.to_string())?;
    }
    match fs::rename(from, to).await {
        Ok(()) => Ok(()),
        Err(_) => {
            fs::copy(from, to).await.map_err(|e| e.to_string())?;
            fs::remove_file(from).await.map_err(|e| e.to_string())?;
            Ok(())
        }
    }
}

#[tauri::command]
async fn delete_note(id: String, state: State<'_, AppState>) -> Result<TrashedNote, String> {
    let folder = {
        let app_config = state.app_config.read().expect("app_config read lock");
        app_config
            .notes_folder
            .clone()
            .ok_or("Notes folder not set")?
    };

    let folder_path = PathBuf::from(&folder);
    let file_path = abs_path_from_id(&folder_path, &id)?;
    let now = chrono::Utc::now().timestamp();
    let millis = chrono::Utc::now().timestamp_millis();

    static TRASH_COUNTER: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let mut title = id.rsplit('/').next().unwrap_or(&id).to_string();
    let trash_dir = folder_path.join(".trash");
    let leaf = sanitize_filename(&title);
    let seq = TRASH_COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let trash_id = format!("{}-{}-{}", millis, seq, leaf);

    if file_path.exists() {
        if let Ok(content) = fs::read_to_string(&file_path).await {
            let extracted = extract_title(&content);
            if !extracted.trim().is_empty() {
                title = extracted;
            }
        }
        let trash_file_path = trash_dir.join(format!("{}.md", trash_id));
        move_file_resilient(&file_path, &trash_file_path).await?;

        let mut entries = read_trash_index(&trash_dir).await;
        entries.retain(|e| e.trash_id != trash_id);
        entries.push(TrashedNote {
            trash_id: trash_id.clone(),
            original_id: id.clone(),
            title: title.clone(),
            deleted_at: now,
        });
        write_trash_index(&trash_dir, &entries).await?;
    }

    // Update search index
    {
        let index = state.search_index.lock().expect("search index mutex");
        if let Some(ref search_index) = *index {
            let _ = search_index.delete_note(&id);
        }
    }

    // Remove from cache
    {
        let mut cache = state.notes_cache.write().expect("cache write lock");
        cache.remove(&id);
    }

    Ok(TrashedNote {
        trash_id,
        original_id: id,
        title,
        deleted_at: now,
    })
}

#[tauri::command]
async fn restore_trashed_note(
    trash_id: String,
    state: State<'_, AppState>,
) -> Result<Note, String> {
    let folder = {
        let app_config = state.app_config.read().expect("app_config read lock");
        app_config
            .notes_folder
            .clone()
            .ok_or("Notes folder not set")?
    };

    if trash_id.is_empty()
        || trash_id == "."
        || trash_id == ".."
        || trash_id.contains('/')
        || trash_id.contains('\\')
        || trash_id.contains('\0')
    {
        return Err("Invalid trash ID".to_string());
    }

    let folder_path = PathBuf::from(&folder);
    let trash_dir = folder_path.join(".trash");
    let trash_file_path = trash_dir.join(format!("{}.md", trash_id));
    if !trash_file_path.exists() {
        return Err("Trashed note no longer exists".to_string());
    }

    let mut entries = read_trash_index(&trash_dir).await;
    let entry_idx = entries.iter().position(|e| e.trash_id == trash_id);
    let desired_id = entry_idx
        .map(|i| entries[i].original_id.clone())
        .unwrap_or_else(|| sanitize_filename(&trash_id));

    // Resolve collisions cleanly if another note already occupies the original path
    let (dir_prefix, base_leaf) = if let Some(pos) = desired_id.rfind('/') {
        (Some(desired_id[..pos].to_string()), desired_id[pos + 1..].to_string())
    } else {
        (None, desired_id.clone())
    };

    let mut final_id = desired_id.clone();
    let mut counter = 1;
    while abs_path_from_id(&folder_path, &final_id)
        .map(|p| p.exists())
        .unwrap_or(false)
    {
        final_id = if let Some(ref prefix) = dir_prefix {
            format!("{}/{}-{}", prefix, base_leaf, counter)
        } else {
            format!("{}-{}", base_leaf, counter)
        };
        counter += 1;
    }

    let target_path = abs_path_from_id(&folder_path, &final_id)?;
    move_file_resilient(&trash_file_path, &target_path).await?;

    if let Some(i) = entry_idx {
        entries.remove(i);
        let _ = write_trash_index(&trash_dir, &entries).await;
    }

    let content = fs::read_to_string(&target_path)
        .await
        .map_err(|e| e.to_string())?;
    let metadata = fs::metadata(&target_path)
        .await
        .map_err(|e| e.to_string())?;
    let modified = metadata
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    let created = file_created_secs(Some(&metadata), modified);
    let title = extract_title(&content);
    let preview = generate_preview(&content);
    let tags = extract_tags(&content);

    {
        let mut cache = state.notes_cache.write().expect("cache write lock");
        cache.insert(
            final_id.clone(),
            NoteMetadata {
                id: final_id.clone(),
                title: title.clone(),
                preview,
                modified,
                created,
                tags,
            },
        );
    }

    {
        let index = state.search_index.lock().expect("search index mutex");
        if let Some(ref search_index) = *index {
            let _ = search_index.index_note(&final_id, &title, &content, modified);
        }
    }

    Ok(Note {
        id: final_id,
        title,
        content,
        path: target_path.to_string_lossy().to_string(),
        modified,
    })
}

#[tauri::command]
async fn list_trashed_notes(state: State<'_, AppState>) -> Result<Vec<TrashedNote>, String> {
    let folder = {
        let app_config = state.app_config.read().expect("app_config read lock");
        app_config.notes_folder.clone()
    };
    let Some(folder) = folder else {
        return Ok(Vec::new());
    };

    let trash_dir = PathBuf::from(&folder).join(".trash");
    if !trash_dir.is_dir() {
        return Ok(Vec::new());
    }

    let mut entries = read_trash_index(&trash_dir).await;
    let before = entries.len();
    entries.retain(|e| trash_dir.join(format!("{}.md", e.trash_id)).is_file());
    if entries.len() != before {
        let _ = write_trash_index(&trash_dir, &entries).await;
    }

    entries.sort_by_key(|a| std::cmp::Reverse(a.deleted_at));
    Ok(entries)
}

#[tauri::command]
async fn permanently_delete_trashed_note(
    trash_id: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let folder = {
        let app_config = state.app_config.read().expect("app_config read lock");
        app_config
            .notes_folder
            .clone()
            .ok_or("Notes folder not set")?
    };

    if trash_id.is_empty()
        || trash_id == "."
        || trash_id == ".."
        || trash_id.contains('/')
        || trash_id.contains('\\')
        || trash_id.contains('\0')
    {
        return Err("Invalid trash ID".to_string());
    }

    let trash_dir = PathBuf::from(&folder).join(".trash");
    let trash_file = trash_dir.join(format!("{}.md", trash_id));
    if trash_file.exists() {
        fs::remove_file(&trash_file)
            .await
            .map_err(|e| e.to_string())?;
    }

    let mut entries = read_trash_index(&trash_dir).await;
    entries.retain(|e| e.trash_id != trash_id);
    write_trash_index(&trash_dir, &entries).await
}

#[tauri::command]
async fn empty_trash(state: State<'_, AppState>) -> Result<(), String> {
    let folder = {
        let app_config = state.app_config.read().expect("app_config read lock");
        app_config
            .notes_folder
            .clone()
            .ok_or("Notes folder not set")?
    };

    let trash_dir = PathBuf::from(&folder).join(".trash");
    if !trash_dir.is_dir() {
        return Ok(());
    }

    let mut read_dir = fs::read_dir(&trash_dir).await.map_err(|e| e.to_string())?;
    while let Some(entry) = read_dir.next_entry().await.map_err(|e| e.to_string())? {
        let path = entry.path();
        if path.is_file() {
            let _ = fs::remove_file(&path).await;
        }
    }
    Ok(())
}

#[tauri::command]
async fn open_or_create_daily_note(
    date_str: Option<String>,
    state: State<'_, AppState>,
) -> Result<DailyNoteResult, String> {
    let folder = {
        let app_config = state.app_config.read().expect("app_config read lock");
        app_config
            .notes_folder
            .clone()
            .ok_or("Notes folder not set")?
    };
    let folder_path = PathBuf::from(&folder);

    let today = date_str
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty() && !s.contains('/') && !s.contains('\\') && !s.contains(".."))
        .unwrap_or_else(|| chrono::Local::now().format("%Y-%m-%d").to_string());

    let folders_enabled = {
        let settings = state.settings.read().expect("settings read lock");
        settings.folders_enabled.unwrap_or(true)
    };

    let daily_id = if folders_enabled {
        format!("Daily/{}", today)
    } else {
        today.clone()
    };

    let _save_guard = state.save_lock.lock().await;
    let file_path = abs_path_from_id(&folder_path, &daily_id)?;
    let created = !file_path.exists();

    if created {
        if let Some(parent) = file_path.parent() {
            fs::create_dir_all(parent)
                .await
                .map_err(|e| e.to_string())?;
        }

        // Check for a custom Daily.md / daily.md template in {notes_folder}/templates/
        let templates_dir = folder_path.join("templates");
        let custom_template = if templates_dir.join("Daily.md").is_file() {
            fs::read_to_string(templates_dir.join("Daily.md")).await.ok()
        } else if templates_dir.join("daily.md").is_file() {
            fs::read_to_string(templates_dir.join("daily.md")).await.ok()
        } else {
            None
        };

        let time_now = chrono::Local::now().format("%H:%M").to_string();
        let content = if let Some(tpl) = custom_template {
            let rendered = tpl
                .replace("{{date}}", &today)
                .replace("{{DATE}}", &today)
                .replace("{{time}}", &time_now)
                .replace("{{TIME}}", &time_now);
            if rendered.trim_start().starts_with("# ") {
                rendered
            } else {
                format!("# {}\n\n{}", today, rendered)
            }
        } else {
            format!("# {}\n\n## Today\n\n- [ ] \n\n## Notes\n\n", today)
        };

        wikilinks::write_file_atomic(file_path.clone(), content.as_bytes().to_vec()).await?;
    }

    let content = fs::read_to_string(&file_path)
        .await
        .map_err(|e| e.to_string())?;
    let metadata = fs::metadata(&file_path)
        .await
        .map_err(|e| e.to_string())?;
    let modified = metadata
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    let created_ts = file_created_secs(Some(&metadata), modified);
    let title = extract_title(&content);
    let preview = generate_preview(&content);
    let tags = extract_tags(&content);

    if created {
        {
            let mut cache = state.notes_cache.write().expect("cache write lock");
            cache.insert(
                daily_id.clone(),
                NoteMetadata {
                    id: daily_id.clone(),
                    title: title.clone(),
                    preview,
                    modified,
                    created: created_ts,
                    tags,
                },
            );
        }
        {
            let index = state.search_index.lock().expect("search index mutex");
            if let Some(ref search_index) = *index {
                let _ = search_index.index_note(&daily_id, &title, &content, modified);
            }
        }
    }

    Ok(DailyNoteResult {
        note: Note {
            id: daily_id,
            title,
            content,
            path: file_path.to_string_lossy().to_string(),
            modified,
        },
        created,
    })
}

#[tauri::command]
async fn create_note(target_folder: Option<String>, state: State<'_, AppState>) -> Result<Note, String> {
    let folder = {
        let app_config = state.app_config.read().expect("app_config read lock");
        app_config
            .notes_folder
            .clone()
            .ok_or("Notes folder not set")?
    };
    let folder_path = PathBuf::from(&folder);

    // Get template from settings (default "Untitled")
    let template = {
        let settings = state.settings.read().expect("settings read lock");
        settings
            .default_note_name
            .clone()
            .unwrap_or_else(|| "Untitled".to_string())
    };

    // Expand template tags
    let expanded = expand_note_name_template(&template);

    // Sanitize leaf filename and expand {counter} before prepending folder_prefix
    let sanitized_leaf = sanitize_filename(&expanded);
    let normalized_folder = if let Some(ref folder_prefix) = target_folder {
        let trimmed_prefix = folder_prefix.trim_end_matches('/');
        if trimmed_prefix.is_empty() {
            None
        } else {
            validate_folder_path(trimmed_prefix)?;
            Some(trimmed_prefix.to_string())
        }
    } else {
        None
    };

    let with_folder = |leaf: String| -> String {
        if let Some(ref prefix) = normalized_folder {
            format!("{}/{}", prefix, leaf)
        } else {
            leaf
        }
    };

    // Handle {counter} tag
    let has_counter = template.contains("{counter}");
    let base_leaf = if has_counter {
        sanitized_leaf.replace("{counter}", "1")
    } else {
        sanitized_leaf.clone()
    };

    let base_id = with_folder(base_leaf.clone());
    let mut final_id = base_id.clone();
    let mut counter = if has_counter { 2 } else { 1 };

    // Ensure filename uniqueness
    while abs_path_from_id(&folder_path, &final_id)
        .map(|p| p.exists())
        .unwrap_or(false)
    {
        if has_counter {
            final_id = with_folder(sanitized_leaf.replace("{counter}", &counter.to_string()));
        } else {
            final_id = format!("{}-{}", base_id, counter);
        }
        counter += 1;
    }

    // Preserve the configured filename stem verbatim (including '-' and '_' in templates like {date}
    // or Note-{year}-{month}-{day}) so the first autosave never renames the file away from the template
    let display_title = final_id
        .rsplit('/')
        .next()
        .unwrap_or(&final_id)
        .to_string();

    let content = format!("# {}\n\n", display_title);
    let file_path = abs_path_from_id(&folder_path, &final_id)?;

    // Create parent directories (for templates like {year}/{month}/{day})
    if let Some(parent) = file_path.parent() {
        fs::create_dir_all(parent)
            .await
            .map_err(|e| e.to_string())?;
    }

    fs::write(&file_path, &content)
        .await
        .map_err(|e| e.to_string())?;

    let modified = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);

    // Update search index
    {
        let index = state.search_index.lock().expect("search index mutex");
        if let Some(ref search_index) = *index {
            let _ = search_index.index_note(&final_id, &display_title, &content, modified);
        }
    }

    Ok(Note {
        id: final_id,
        title: display_title,
        content,
        path: file_path.to_string_lossy().into_owned(),
        modified,
    })
}

/// Validate a relative folder path against traversal attacks
const RESERVED_FOLDER_NAMES: &[&str] = &[".git", ".alderpad", ".obsidian", ".trash", "assets", "templates"];

fn validate_folder_path(path: &str) -> Result<(), String> {
    if path.contains('\\') || path.contains('\0') {
        return Err("Invalid path: backslashes not allowed".to_string());
    }
    if path.is_empty() {
        return Err("Path cannot be empty".to_string());
    }
    if path.starts_with('/') || path.ends_with('/') || path.contains("//") {
        return Err("Invalid path: empty or trailing slashes not allowed".to_string());
    }
    let rel = Path::new(path);
    for component in rel.components() {
        match component {
            std::path::Component::ParentDir => {
                return Err("Path traversal not allowed".to_string());
            }
            std::path::Component::CurDir => {
                return Err("Invalid path: current directory references not allowed".to_string());
            }
            std::path::Component::RootDir | std::path::Component::Prefix(_) => {
                return Err("Invalid path: absolute paths not allowed".to_string());
            }
            std::path::Component::Normal(name) => {
                if let Some(name_str) = name.to_str() {
                    if RESERVED_FOLDER_NAMES
                        .iter()
                        .any(|r| r.eq_ignore_ascii_case(name_str))
                    {
                        return Err(format!("'{}' is a reserved folder name", name_str));
                    }
                }
            }
        }
    }
    Ok(())
}

#[tauri::command]
async fn list_folders(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let folder = {
        let app_config = state.app_config.read().expect("app_config read lock");
        app_config
            .notes_folder
            .clone()
            .ok_or("Notes folder not set")?
    };
    let folder_path = PathBuf::from(&folder);

    let ignored_dirs = {
        let settings = state.settings.read().expect("settings read lock");
        get_effective_ignored_dirs(&settings)
    };

    let fp = folder_path.clone();
    tokio::task::spawn_blocking(move || {
        let mut folders = Vec::new();
        use walkdir::WalkDir;
        for entry in WalkDir::new(&fp)
            .max_depth(10)
            .into_iter()
            .filter_entry(|e| is_visible_notes_entry(e, &ignored_dirs))
            .flatten()
        {
            if entry.file_type().is_dir() && entry.path() != fp {
                if let Ok(rel) = entry.path().strip_prefix(&fp) {
                    let rel_str = rel.to_string_lossy().replace('\\', "/");
                    if !rel_str.is_empty() {
                        folders.push(rel_str);
                    }
                }
            }
        }
        folders.sort();
        folders
    })
    .await
    .map_err(|e| format!("Failed to list folders: {}", e))
}

#[tauri::command]
async fn create_folder(path: String, state: State<'_, AppState>) -> Result<(), String> {
    let folder = {
        let app_config = state.app_config.read().expect("app_config read lock");
        app_config
            .notes_folder
            .clone()
            .ok_or("Notes folder not set")?
    };

    validate_folder_path(&path)?;

    let target = PathBuf::from(&folder).join(path.replace('/', std::path::MAIN_SEPARATOR_STR));

    if !target.starts_with(&folder) {
        return Err("Invalid path: escapes notes folder".to_string());
    }

    fs::create_dir_all(&target)
        .await
        .map_err(|e| e.to_string())?;

    Ok(())
}

#[tauri::command]
async fn delete_folder(path: String, state: State<'_, AppState>) -> Result<(), String> {
    let folder = {
        let app_config = state.app_config.read().expect("app_config read lock");
        app_config
            .notes_folder
            .clone()
            .ok_or("Notes folder not set")?
    };

    validate_folder_path(&path)?;

    let target = PathBuf::from(&folder).join(path.replace('/', std::path::MAIN_SEPARATOR_STR));

    if !target.starts_with(&folder) {
        return Err("Invalid path: escapes notes folder".to_string());
    }

    if !target.is_dir() {
        return Err("Path is not a directory".to_string());
    }

    // Remove notes from search index
    {
        let index = state.search_index.lock().expect("search index mutex");
        if let Some(ref search_index) = *index {
            let cache = state.notes_cache.read().expect("cache read lock");
            let prefix = format!("{}/", path);
            for note_id in cache.keys() {
                if note_id.starts_with(&prefix) {
                    let _ = search_index.delete_note(note_id);
                }
            }
        }
    }

    // Remove notes from cache
    {
        let mut cache = state.notes_cache.write().expect("cache write lock");
        let prefix = format!("{}/", path);
        cache.retain(|id, _| !id.starts_with(&prefix));
    }

    fs::remove_dir_all(&target)
        .await
        .map_err(|e| e.to_string())?;

    // Clean up pinned notes and pinned folders under the deleted folder
    {
        let mut settings = state.settings.write().expect("settings write lock");
        let prefix = format!("{}/", path);
        let mut changed = false;
        if let Some(ref mut pinned_notes) = settings.pinned_note_ids {
            let before = pinned_notes.len();
            pinned_notes.retain(|id| !id.starts_with(&prefix));
            if pinned_notes.len() != before {
                changed = true;
            }
        }
        if let Some(ref mut pinned_folders) = settings.pinned_folder_paths {
            let before = pinned_folders.len();
            pinned_folders.retain(|p| *p != path && !p.starts_with(&prefix));
            if pinned_folders.len() != before {
                changed = true;
            }
        }
        if let Some(ref mut note_order) = settings.note_order {
            let before = note_order.len();
            note_order.retain(|k, _| *k != path && !k.starts_with(&prefix));
            if note_order.len() != before {
                changed = true;
            }
        }
        if changed {
            let _ = save_settings(&folder, &settings);
        }
    }

    Ok(())
}

#[tauri::command]
async fn rename_folder(
    old_path: String,
    new_name: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let folder = {
        let app_config = state.app_config.read().expect("app_config read lock");
        app_config
            .notes_folder
            .clone()
            .ok_or("Notes folder not set")?
    };

    validate_folder_path(&old_path)?;

    // Sanitize new name (no slashes allowed in the name itself)
    let sanitized_name = new_name
        .replace(['/', '\\', ':', '*', '?', '"', '<', '>', '|'], "-")
        .trim()
        .to_string();
    if sanitized_name.is_empty() {
        return Err("Folder name cannot be empty".to_string());
    }

    let folder_root = PathBuf::from(&folder);
    let old_target = folder_root.join(old_path.replace('/', std::path::MAIN_SEPARATOR_STR));

    if !old_target.starts_with(&folder_root) {
        return Err("Invalid path: escapes notes folder".to_string());
    }
    if !old_target.is_dir() {
        return Err("Path is not a directory".to_string());
    }

    // Compute old and new path prefixes for updating IDs
    let old_prefix = format!("{}/", old_path);
    let new_path = if old_path.contains('/') {
        let parent = &old_path[..old_path.rfind('/').unwrap()];
        format!("{}/{}", parent, sanitized_name)
    } else {
        sanitized_name.clone()
    };

    // Validate the resulting path (rejects reserved names like assets/templates/.alderpad and '..')
    validate_folder_path(&new_path)?;

    // Build new path: same parent, new name
    let new_target = old_target
        .parent()
        .ok_or("Cannot determine parent directory")?
        .join(&sanitized_name);

    let is_same_entry =
        old_path.eq_ignore_ascii_case(&new_path) && old_path != new_path && is_same_filesystem_entry(&old_target, &new_target);
    if new_target.exists() && !is_same_entry {
        return Err("A folder with that name already exists".to_string());
    }

    let new_prefix = format!("{}/", new_path);

    // Rename on disk
    tokio::fs::rename(&old_target, &new_target)
        .await
        .map_err(|e| e.to_string())?;

    // Update pinned note IDs and pinned folder paths in settings
    {
        let mut settings = state.settings.write().expect("settings write lock");
        if let Some(ref mut pinned) = settings.pinned_note_ids {
            for id in pinned.iter_mut() {
                if id.starts_with(&old_prefix) {
                    *id = format!("{}{}", new_prefix, &id[old_prefix.len()..]);
                }
            }
        }
        if let Some(ref mut pinned_folders) = settings.pinned_folder_paths {
            for p in pinned_folders.iter_mut() {
                if *p == old_path {
                    *p = new_path.clone();
                } else if p.starts_with(&old_prefix) {
                    *p = format!("{}{}", new_prefix, &p[old_prefix.len()..]);
                }
            }
        }
        if let Some(ref mut note_order) = settings.note_order {
            let keys_to_update: Vec<String> = note_order
                .keys()
                .filter(|k| **k == old_path || k.starts_with(&old_prefix))
                .cloned()
                .collect();
            for old_key in keys_to_update {
                if let Some(mut ids) = note_order.remove(&old_key) {
                    for note_id in ids.iter_mut() {
                        if note_id.starts_with(&old_prefix) {
                            *note_id = format!("{}{}", new_prefix, &note_id[old_prefix.len()..]);
                        }
                    }
                    let new_key = if old_key == old_path {
                        new_path.clone()
                    } else {
                        format!("{}{}", new_prefix, &old_key[old_prefix.len()..])
                    };
                    note_order.insert(new_key, ids);
                }
            }
        }
        // Save settings
        let _ = save_settings(&folder, &settings);
    }

    // Update cache
    {
        let mut cache = state.notes_cache.write().expect("cache write lock");
        let updates: Vec<(String, String)> = cache
            .keys()
            .filter(|id| id.starts_with(&old_prefix))
            .map(|id| {
                let new_id = format!("{}{}", new_prefix, &id[old_prefix.len()..]);
                (id.clone(), new_id)
            })
            .collect();
        for (old_id, new_id) in updates {
            if let Some(mut meta) = cache.remove(&old_id) {
                meta.id = new_id.clone();
                cache.insert(new_id, meta);
            }
        }
    }

    // Rebuild search index for affected notes
    {
        let index = state.search_index.lock().expect("search index mutex");
        if let Some(ref search_index) = *index {
            let ignored_dirs = {
                let settings = state.settings.read().expect("settings read lock");
                get_effective_ignored_dirs(&settings)
            };
            let _ = search_index.rebuild_index(&folder_root, &ignored_dirs);
        }
    }

    Ok(())
}

#[tauri::command]
async fn move_note(
    id: String,
    target_folder: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let folder = {
        let app_config = state.app_config.read().expect("app_config read lock");
        app_config
            .notes_folder
            .clone()
            .ok_or("Notes folder not set")?
    };
    let folder_root = PathBuf::from(&folder);
    let source_path = abs_path_from_id(&folder_root, &id)?;

    if !source_path.exists() {
        return Err("Note not found".to_string());
    }

    // Extract the filename (leaf) from the note ID
    let leaf = id.rsplit('/').next().unwrap_or(&id);

    // Build new ID
    let new_id = if target_folder.is_empty() {
        leaf.to_string()
    } else {
        validate_folder_path(&target_folder)?;
        format!("{}/{}", target_folder, leaf)
    };

    if new_id == id {
        return Ok(id);
    }

    let dest_path = abs_path_from_id(&folder_root, &new_id)?;

    // Ensure target directory exists
    if let Some(parent) = dest_path.parent() {
        fs::create_dir_all(parent).await.map_err(|e| e.to_string())?;
    }

    // Handle collision
    if dest_path.exists() {
        return Err("A note with that name already exists in the target folder".to_string());
    }

    tokio::fs::rename(&source_path, &dest_path)
        .await
        .map_err(|e| e.to_string())?;

    // Update pinned note IDs and note order
    {
        let mut settings = state.settings.write().expect("settings write lock");
        if let Some(ref mut pinned) = settings.pinned_note_ids {
            for pin_id in pinned.iter_mut() {
                if *pin_id == id {
                    *pin_id = new_id.clone();
                }
            }
        }
        if let Some(ref mut note_order) = settings.note_order {
            let old_folder = id
                .rfind('/')
                .map(|idx| id[..idx].to_string())
                .unwrap_or_default();
            if let Some(list) = note_order.get_mut(&old_folder) {
                list.retain(|x| *x != id);
            }
            if let Some(dest_list) = note_order.get_mut(&target_folder) {
                dest_list.retain(|x| *x != new_id);
                dest_list.insert(0, new_id.clone());
            }
        }
        let _ = save_settings(&folder, &settings);
    }

    // Update cache
    {
        let mut cache = state.notes_cache.write().expect("cache write lock");
        if let Some(mut meta) = cache.remove(&id) {
            meta.id = new_id.clone();
            cache.insert(new_id.clone(), meta);
        }
    }

    // Rewrite folder-qualified [[wikilinks]] pointing to the moved note
    let ignored_dirs = {
        let settings = state.settings.read().expect("settings read lock");
        get_effective_ignored_dirs(&settings)
    };
    {
        let folder_clone = folder_root.clone();
        let old_clone = id.clone();
        let new_clone = new_id.clone();
        let ignored_clone = ignored_dirs.clone();
        let updated_files = tauri::async_runtime::spawn_blocking(move || {
            wikilinks::rewrite_wikilinks_across_folder(
                &folder_clone,
                &old_clone,
                &new_clone,
                &ignored_clone,
            )
        })
        .await
        .unwrap_or_default();

        if !updated_files.is_empty() {
            let total_replacements: usize = updated_files.iter().map(|f| f.replacements).sum();
            let updated_ids: Vec<String> = updated_files.iter().map(|f| f.id.clone()).collect();
            let _ = app.emit(
                "wikilinks-updated",
                WikilinksUpdatedPayload {
                    count: total_replacements,
                    files: updated_files.len(),
                    updated_ids,
                },
            );
        }
    }

    // Rebuild search index
    {
        let index = state.search_index.lock().expect("search index mutex");
        if let Some(ref search_index) = *index {
            let _ = search_index.rebuild_index(&folder_root, &ignored_dirs);
        }
    }

    Ok(new_id)
}

#[tauri::command]
async fn move_folder(
    path: String,
    target_parent: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let folder = {
        let app_config = state.app_config.read().expect("app_config read lock");
        app_config
            .notes_folder
            .clone()
            .ok_or("Notes folder not set")?
    };

    validate_folder_path(&path)?;
    if !target_parent.is_empty() {
        validate_folder_path(&target_parent)?;
    }

    let folder_root = PathBuf::from(&folder);
    let source = folder_root.join(path.replace('/', std::path::MAIN_SEPARATOR_STR));

    if !source.is_dir() {
        return Err("Source is not a directory".to_string());
    }

    // Get folder name
    let name = source
        .file_name()
        .ok_or("Cannot determine folder name")?
        .to_string_lossy()
        .to_string();

    let dest = if target_parent.is_empty() {
        folder_root.join(&name)
    } else {
        folder_root
            .join(target_parent.replace('/', std::path::MAIN_SEPARATOR_STR))
            .join(&name)
    };

    // Prevent moving into itself
    if dest.starts_with(&source) {
        return Err("Cannot move a folder into itself".to_string());
    }

    if dest.exists() {
        return Err("A folder with that name already exists in the target".to_string());
    }

    // Ensure target parent exists
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).await.map_err(|e| e.to_string())?;
    }

    // Compute old and new path prefixes for updating IDs
    let old_prefix = format!("{}/", path);
    let new_path = if target_parent.is_empty() {
        name.clone()
    } else {
        format!("{}/{}", target_parent, name)
    };
    let new_prefix = format!("{}/", new_path);

    tokio::fs::rename(&source, &dest)
        .await
        .map_err(|e| e.to_string())?;

    // Update pinned note IDs and pinned folder paths
    {
        let mut settings = state.settings.write().expect("settings write lock");
        if let Some(ref mut pinned) = settings.pinned_note_ids {
            for pin_id in pinned.iter_mut() {
                if pin_id.starts_with(&old_prefix) {
                    *pin_id = format!("{}{}", new_prefix, &pin_id[old_prefix.len()..]);
                }
            }
        }
        if let Some(ref mut pinned_folders) = settings.pinned_folder_paths {
            for p in pinned_folders.iter_mut() {
                if *p == path {
                    *p = new_path.clone();
                } else if p.starts_with(&old_prefix) {
                    *p = format!("{}{}", new_prefix, &p[old_prefix.len()..]);
                }
            }
        }
        if let Some(ref mut note_order) = settings.note_order {
            let keys_to_update: Vec<String> = note_order
                .keys()
                .filter(|k| **k == path || k.starts_with(&old_prefix))
                .cloned()
                .collect();
            for old_key in keys_to_update {
                if let Some(mut ids) = note_order.remove(&old_key) {
                    for note_id in ids.iter_mut() {
                        if note_id.starts_with(&old_prefix) {
                            *note_id = format!("{}{}", new_prefix, &note_id[old_prefix.len()..]);
                        }
                    }
                    let new_key = if old_key == path {
                        new_path.clone()
                    } else {
                        format!("{}{}", new_prefix, &old_key[old_prefix.len()..])
                    };
                    note_order.insert(new_key, ids);
                }
            }
        }
        let _ = save_settings(&folder, &settings);
    }

    // Update cache
    {
        let mut cache = state.notes_cache.write().expect("cache write lock");
        let updates: Vec<(String, String)> = cache
            .keys()
            .filter(|id| id.starts_with(&old_prefix))
            .map(|id| {
                let new_id = format!("{}{}", new_prefix, &id[old_prefix.len()..]);
                (id.clone(), new_id)
            })
            .collect();
        for (old_id, new_id) in updates {
            if let Some(mut meta) = cache.remove(&old_id) {
                meta.id = new_id.clone();
                cache.insert(new_id, meta);
            }
        }
    }

    // Rebuild search index
    {
        let index = state.search_index.lock().expect("search index mutex");
        if let Some(ref search_index) = *index {
            let ignored_dirs = {
                let settings = state.settings.read().expect("settings read lock");
                get_effective_ignored_dirs(&settings)
            };
            let _ = search_index.rebuild_index(&folder_root, &ignored_dirs);
        }
    }

    Ok(())
}

#[tauri::command]
fn get_settings(state: State<AppState>) -> Settings {
    state.settings.read().expect("settings read lock").clone()
}

#[tauri::command]
fn update_settings(
    new_settings: Settings,
    state: State<AppState>,
) -> Result<(), String> {
    let folder = {
        let app_config = state.app_config.read().expect("app_config read lock");
        app_config.notes_folder.clone().ok_or("Notes folder not set")?
    };

    {
        let mut settings = state.settings.write().expect("settings write lock");
        *settings = new_settings;
    }

    let settings = state.settings.read().expect("settings read lock");
    save_settings(&folder, &settings).map_err(|e| e.to_string())?;

    Ok(())
}

/// Open a native Save dialog inside Rust and write `contents` ONLY to the path
/// explicitly selected by the user (replaces arbitrary-path `write_file`).
#[tauri::command]
async fn export_file(
    app: AppHandle,
    default_name: String,
    filter_name: String,
    extensions: Vec<String>,
    contents: Vec<u8>,
) -> Result<bool, String> {
    use tauri_plugin_dialog::DialogExt;

    let clean_default = sanitize_filename(&default_name);
    let safe_exts: Vec<String> = extensions
        .into_iter()
        .map(|e| e.trim().trim_start_matches('.').to_ascii_lowercase())
        .filter(|e| matches!(e.as_str(), "md" | "markdown" | "html" | "htm" | "txt"))
        .collect();

    let selected = tauri::async_runtime::spawn_blocking(move || {
        let mut builder = app.dialog().file().set_file_name(&clean_default);
        if !safe_exts.is_empty() {
            let ext_refs: Vec<&str> = safe_exts.iter().map(|s| s.as_str()).collect();
            builder = builder.add_filter(&filter_name, &ext_refs);
        }
        builder.blocking_save_file()
    })
    .await
    .map_err(|e| format!("Save dialog task failed: {}", e))?;

    let Some(file_path) = selected else {
        return Ok(false);
    };
    let path = file_path
        .into_path()
        .map_err(|_| "Selected export path is not a local file path".to_string())?;
    wikilinks::write_file_atomic(path, contents)
        .await
        .map_err(|_| "Failed to write exported file".to_string())?;
    Ok(true)
}

#[tauri::command]
fn preview_note_name(template: String) -> Result<String, String> {
    let expanded = expand_note_name_template(&template);
    let sanitized = sanitize_filename(&expanded);

    // Show first note name (with counter as 1 if present)
    let preview = if template.contains("{counter}") {
        sanitized.replace("{counter}", "1")
    } else {
        sanitized
    };

    Ok(preview)
}

// Preview mode: file content returned by read_file_direct / save_file_direct
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileContent {
    pub path: String,
    pub content: String,
    pub title: String,
    pub modified: i64,
}

/// Validate a file path for preview mode direct file operations.
/// Ensures the path is a markdown file and resolves symlinks.
fn validate_preview_path(path: &str) -> Result<PathBuf, String> {
    let file_path = PathBuf::from(path);

    // Resolve symlinks BEFORE checking the extension to prevent symlink bypasses
    let canonical = file_path
        .canonicalize()
        .map_err(|e| format!("Cannot resolve file path: {}", e))?;

    match canonical.extension().and_then(|e| e.to_str()) {
        Some(ext) if ext.eq_ignore_ascii_case("md") || ext.eq_ignore_ascii_case("markdown") => {}
        _ => return Err("Only .md and .markdown files are allowed".to_string()),
    }

    Ok(canonical)
}

#[tauri::command]
async fn read_file_direct(path: String) -> Result<FileContent, String> {
    let canonical = validate_preview_path(&path)?;

    if !canonical.is_file() {
        return Err(format!("Not a file: {}", path));
    }

    let content = fs::read_to_string(&canonical)
        .await
        .map_err(|_| "Failed to read file".to_string())?;
    let metadata = fs::metadata(&canonical)
        .await
        .map_err(|_| "Failed to read metadata".to_string())?;

    let modified = metadata
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);

    let title = extract_title(&content);

    Ok(FileContent {
        path,
        content,
        title,
        modified,
    })
}

#[tauri::command]
async fn save_file_direct(path: String, content: String) -> Result<FileContent, String> {
    // For save, the file must already exist (we validate extension + path security)
    let canonical = validate_preview_path(&path)?;

    if !canonical.is_file() {
        return Err(format!("Not a file: {}", path));
    }

    wikilinks::write_file_atomic(canonical.clone(), content.as_bytes().to_vec())
        .await
        .map_err(|_| "Failed to write file".to_string())?;

    let metadata = fs::metadata(&canonical)
        .await
        .map_err(|_| "Failed to read metadata".to_string())?;
    let modified = metadata
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);

    let title = extract_title(&content);

    Ok(FileContent {
        path,
        content,
        title,
        modified,
    })
}

#[tauri::command]
async fn import_file_to_folder(
    app: AppHandle,
    path: String,
    state: State<'_, AppState>,
) -> Result<NoteMetadata, String> {
    let source = validate_preview_path(&path)?;
    if !source.is_file() {
        return Err(format!("Not a file: {}", path));
    }

    let folder = {
        let app_config = state.app_config.read().expect("app_config read lock");
        app_config
            .notes_folder
            .clone()
            .ok_or("Notes folder not set")?
    };
    let folder_path = PathBuf::from(&folder);

    // Read the source file content
    let content = fs::read_to_string(&source)
        .await
        .map_err(|_| "Failed to read source file".to_string())?;

    // Derive the note ID from the title (H1 heading), falling back to filename
    let extracted_title = extract_title(&content);
    let base_name = if extracted_title.trim().is_empty() {
        source
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("Untitled")
            .to_string()
    } else {
        extracted_title.trim().to_string()
    };
    let base_id = sanitize_filename(&base_name);

    // Atomically create the file and write content via the handle
    let mut final_id = base_id.clone();
    let mut counter = 1;
    loop {
        let candidate = abs_path_from_id(&folder_path, &final_id)?;
        match fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&candidate)
            .await
        {
            Ok(mut file) => {
                if file.write_all(content.as_bytes()).await.is_err() {
                    // Clean up the empty file on write failure
                    let _ = fs::remove_file(&candidate).await;
                    return Err("Failed to write file".to_string());
                }
                break;
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                final_id = format!("{}-{}", base_id, counter);
                counter += 1;
            }
            Err(_) => return Err("Failed to create file".to_string()),
        }
    };

    let modified = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);

    // Update search index
    {
        let index = state.search_index.lock().expect("search index mutex");
        if let Some(ref search_index) = *index {
            let _ = search_index.index_note(&final_id, &extracted_title, &content, modified);
        }
    }

    let preview = content
        .lines()
        .skip(1)
        .filter(|l| !l.trim().is_empty())
        .take(3)
        .collect::<Vec<_>>()
        .join(" ");

    let metadata = NoteMetadata {
        id: final_id,
        title: extracted_title,
        preview,
        modified,
        created: modified,
        tags: extract_tags(&content),
    };

    // Update notes cache so fallback search sees the imported note immediately
    {
        let mut cache = state.notes_cache.write().expect("cache write lock");
        cache.insert(metadata.id.clone(), metadata.clone());
    }

    // Tell the main window to select the imported note, show it if hidden, and focus it
    let _ = app.emit_to("main", "select-note", &metadata.id);
    if let Some(main_window) = app.get_webview_window("main") {
        let _ = main_window.show();
        let _ = main_window.unminimize();
        let _ = main_window.set_focus();
    }

    Ok(metadata)
}

#[tauri::command]
async fn search_notes(
    query: String,
    tag: Option<String>,
    state: State<'_, AppState>,
) -> Result<Vec<SearchResult>, String> {
    let trimmed_query = query.trim().to_string();
    if trimmed_query.is_empty() {
        return Ok(vec![]);
    }
    let normalized_tag = tag
        .map(|t| t.trim().trim_start_matches('#').to_lowercase())
        .filter(|t| !t.is_empty());

    // Check if search index is available and use it (scoped to drop lock before await)
    let indexed_result = {
        let index = state.search_index.lock().expect("search index mutex");
        (*index).as_ref().map(|search_index| {
            search_index
                .search_with_tag(&trimmed_query, normalized_tag.as_deref(), 30)
                .map_err(|e| e.to_string())
        })
    };

    match indexed_result {
        Some(Ok(results)) => Ok(results),
        Some(Err(e)) => {
            eprintln!("Search index error, falling back to scan: {}", e);
            fallback_search(&trimmed_query, &state).await
        }
        None => fallback_search(&trimmed_query, &state).await,
    }
}

// Fallback search when Tantivy index isn't available - searches title and full content
async fn fallback_search(query: &str, state: &State<'_, AppState>) -> Result<Vec<SearchResult>, String> {
    let folder = {
        let app_config = state.app_config.read().expect("app_config read lock");
        app_config.notes_folder.clone()
    };

    let folder = match folder {
        Some(f) => f,
        None => return Ok(vec![]),
    };

    // Collect cache data upfront to avoid holding lock during async operations
    let cache_data: Vec<(String, String, String, i64)> = {
        let cache = state.notes_cache.read().expect("cache read lock");
        cache
            .values()
            .map(|note| {
                (
                    note.id.clone(),
                    note.title.clone(),
                    note.preview.clone(),
                    note.modified,
                )
            })
            .collect()
    };

    let folder_path = PathBuf::from(&folder);
    let query_lower = query.to_lowercase();
    let mut results: Vec<SearchResult> = Vec::new();

    for (id, title, preview, modified) in cache_data {
        let title_lower = title.to_lowercase();

        let mut score = 0.0f32;
        if title_lower.contains(&query_lower) {
            score += 50.0;
        }

        // Read file content asynchronously and search in it
        let file_path = match abs_path_from_id(&folder_path, &id) {
            Ok(p) => p,
            Err(_) => continue,
        };
        if let Ok(content) = tokio::fs::read_to_string(&file_path).await {
            let content_lower = content.to_lowercase();
            if content_lower.contains(&query_lower) {
                // Higher score if in title, lower if only in content
                if score == 0.0 {
                    score += 10.0;
                } else {
                    score += 5.0;
                }
            }
        }

        if score > 0.0 {
            results.push(SearchResult {
                id,
                title,
                preview,
                modified,
                score,
            });
        }
    }

    results.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap_or(std::cmp::Ordering::Equal));
    results.truncate(20);

    Ok(results)
}

// File watcher event payload
#[derive(Clone, Serialize)]
struct FileChangeEvent {
    kind: String,
    path: String,
    changed_ids: Vec<String>,
}

fn setup_file_watcher(
    app: AppHandle,
    notes_folder: &str,
    debounce_map: Arc<Mutex<HashMap<PathBuf, Instant>>>,
) -> Result<FileWatcherState, String> {
    let folder_path = PathBuf::from(notes_folder);
    let notes_root = folder_path.clone();
    let app_handle = app.clone();

    let watcher = RecommendedWatcher::new(
        move |res: Result<notify::Event, notify::Error>| {
            if let Ok(event) = res {
                // Filter event kind BEFORE debouncing so Access(Open)/Metadata events
                // never consume the debounce window and drop subsequent Modify(Data) writes
                let kind = match event.kind {
                    notify::EventKind::Create(_) => "created",
                    notify::EventKind::Modify(notify::event::ModifyKind::Metadata(_)) => return,
                    notify::EventKind::Modify(_) => "modified",
                    notify::EventKind::Remove(_) => "deleted",
                    // Some backends emit Any for renames or unclassified changes
                    notify::EventKind::Any => "modified",
                    _ => return,
                };

                for path in event.paths.iter() {
                    // Read current ignored patterns from settings
                    let ignored_dirs = if let Some(state) = app_handle.try_state::<AppState>() {
                        let settings = state.settings.read().expect("settings read lock");
                        get_effective_ignored_dirs(&settings)
                    } else {
                        DEFAULT_IGNORED_DIRS.iter().map(|s| s.to_string()).collect()
                    };

                    let note_id = match id_from_abs_path(&notes_root, path, &ignored_dirs) {
                        Some(id) => id,
                        None => {
                            // If a non-ignored directory was created/renamed/deleted externally,
                            // notify frontend so the folder tree refreshes
                            if path != &notes_root
                                && path.starts_with(&notes_root)
                                && path.extension().is_none()
                            {
                                if let Ok(rel) = path.strip_prefix(&notes_root) {
                                    let is_ignored = rel.components().any(|c| {
                                        let name = c.as_os_str().to_string_lossy();
                                        name.starts_with('.') || ignored_dirs.iter().any(|d| d == name.as_ref())
                                    });
                                    if !is_ignored {
                                        let _ = app_handle.emit(
                                            "file-change",
                                            FileChangeEvent {
                                                kind: kind.to_string(),
                                                path: path.to_string_lossy().to_string(),
                                                changed_ids: vec![],
                                            },
                                        );
                                    }
                                }
                            }
                            continue;
                        }
                    };

                    // Short debounce (150ms) with cleanup so rapid multi-event writes coalesce
                    // without dropping real follow-up writes
                    {
                        let mut map = debounce_map.lock().expect("debounce map mutex");
                        let now = Instant::now();

                        if map.len() > 100 {
                            map.retain(|_, last| now.duration_since(*last) < Duration::from_secs(5));
                        }

                        if let Some(last) = map.get(path) {
                            if now.duration_since(*last) < Duration::from_millis(150) {
                                continue;
                            }
                        }
                        map.insert(path.clone(), now);
                    }

                    // Update search index for external file changes
                    if let Some(state) = app_handle.try_state::<AppState>() {
                        let index = state.search_index.lock().expect("search index mutex");
                        if let Some(ref search_index) = *index {
                            match kind {
                                "created" | "modified" => {
                                    match std::fs::read_to_string(path) {
                                        Ok(content) => {
                                            let title = extract_title(&content);
                                            let modified = std::fs::metadata(path)
                                                .ok()
                                                .and_then(|m| m.modified().ok())
                                                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                                                .map(|d| d.as_secs() as i64)
                                                .unwrap_or(0);
                                            let _ = search_index.index_note(&note_id, &title, &content, modified);
                                        }
                                        Err(_) => {
                                            // File gone between event and read — treat as deletion
                                            if !path.exists() {
                                                let _ = search_index.delete_note(&note_id);
                                            }
                                        }
                                    }
                                }
                                "deleted" => {
                                    let _ = search_index.delete_note(&note_id);
                                }
                                _ => {}
                            }
                        }
                    }

                    // Determine the actual kind for the frontend event
                    // (a "modified" event on a non-existent file is really a delete)
                    let effective_kind = if kind == "modified" && !path.exists() {
                        "deleted"
                    } else {
                        kind
                    };

                    let _ = app_handle.emit(
                        "file-change",
                        FileChangeEvent {
                            kind: effective_kind.to_string(),
                            path: path.to_string_lossy().into_owned(),
                            changed_ids: vec![note_id.clone()],
                        },
                    );
                }
            }
        },
        Config::default(),
    )
    .map_err(|e| e.to_string())?;

    let mut watcher = watcher;

    // Watch the notes folder recursively for .md files in subfolders
    watcher
        .watch(&folder_path, RecursiveMode::Recursive)
        .map_err(|e| e.to_string())?;

    Ok(FileWatcherState { watcher })
}

#[tauri::command]
fn start_file_watcher(app: AppHandle, state: State<AppState>) -> Result<(), String> {
    let folder = {
        let app_config = state.app_config.read().expect("app_config read lock");
        app_config
            .notes_folder
            .clone()
            .ok_or("Notes folder not set")?
    };

    // Clean up debounce map before starting
    cleanup_debounce_map(&state.debounce_map);

    match setup_file_watcher(app, &folder, Arc::clone(&state.debounce_map)) {
        Ok(watcher_state) => {
            let mut file_watcher = state.file_watcher.lock().expect("file watcher mutex");
            *file_watcher = Some(watcher_state);
        }
        Err(err) => {
            // Network/FUSE mounts may not support inotify; continue without live external watching
            eprintln!("File watcher unavailable for '{}': {}", folder, err);
        }
    }

    Ok(())
}

#[tauri::command]
fn copy_to_clipboard(app: AppHandle, text: String) -> Result<(), String> {
    app.clipboard().write_text(text).map_err(|e| e.to_string())
}

#[tauri::command]
async fn save_clipboard_image(
    base64_data: String,
    state: State<'_, AppState>,
) -> Result<String, String> {
    // Guard against empty clipboard payload
    if base64_data.trim().is_empty() {
        return Err("Clipboard data is empty".to_string());
    }

    let folder = {
        let app_config = state.app_config.read().expect("app_config read lock");
        app_config
            .notes_folder
            .clone()
            .ok_or("Notes folder not set")?
    };

    // Decode base64
    let image_data = base64::engine::general_purpose::STANDARD
        .decode(&base64_data)
        .map_err(|_| "Failed to decode base64 image data".to_string())?;

    // Guard against zero-byte files
    if image_data.is_empty() {
        return Err("Decoded image data is empty".to_string());
    }

    // Create assets folder path
    let assets_dir = PathBuf::from(&folder).join("assets");
    fs::create_dir_all(&assets_dir)
        .await
        .map_err(|e| e.to_string())?;

    // Generate unique filename with timestamp
    let timestamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);

    let mut target_name = format!("screenshot-{}.png", timestamp);
    let mut counter = 1;
    let mut target_path = assets_dir.join(&target_name);

    while target_path.exists() {
        target_name = format!("screenshot-{}-{}.png", timestamp, counter);
        target_path = assets_dir.join(&target_name);
        counter += 1;
    }

    // Write the file
    fs::write(&target_path, &image_data)
        .await
        .map_err(|_| "Failed to write image".to_string())?;

    // Return relative path
    Ok(format!("assets/{}", target_name))
}

const MAX_ASSET_SIZE_BYTES: u64 = 50 * 1024 * 1024; // 50 MB

/// Validate that a source file to copy into `assets/` is a regular (non-symlink,
/// non-device) file within the maximum allowed size.
fn validate_asset_source_file(source: &Path) -> Result<(), String> {
    let meta = std::fs::symlink_metadata(source)
        .map_err(|_| "Selected file does not exist".to_string())?;
    if meta.file_type().is_symlink() {
        return Err("Symlinks cannot be copied directly to assets".to_string());
    }
    if !meta.file_type().is_file() {
        return Err("Selected path is not a regular file".to_string());
    }
    if meta.len() > MAX_ASSET_SIZE_BYTES {
        return Err("File exceeds the 50 MB attachment size limit".to_string());
    }
    Ok(())
}

#[tauri::command]
async fn copy_image_to_assets(
    source_path: String,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let folder = {
        let app_config = state.app_config.read().expect("app_config read lock");
        app_config
            .notes_folder
            .clone()
            .ok_or("Notes folder not set")?
    };

    let source = PathBuf::from(&source_path);
    validate_asset_source_file(&source)?;

    // Get file extension
    let extension = source
        .extension()
        .and_then(|e| e.to_str())
        .ok_or("Invalid file extension")?;

    const ALLOWED_IMAGE_EXTENSIONS: &[&str] = &[
        "jpg", "jpeg", "png", "gif", "webp", "svg", "bmp", "tiff", "tif", "ico", "avif",
    ];
    let ext_lower = extension.to_lowercase();
    if !ALLOWED_IMAGE_EXTENSIONS.contains(&ext_lower.as_str()) {
        return Err("Only image files can be copied to assets".to_string());
    }

    // Get original filename (without extension)
    let original_name = source
        .file_stem()
        .and_then(|n| n.to_str())
        .unwrap_or("image");

    // Sanitize the filename
    let sanitized_name = sanitize_filename(original_name);

    // Create assets folder path
    let assets_dir = PathBuf::from(&folder).join("assets");
    fs::create_dir_all(&assets_dir)
        .await
        .map_err(|e| e.to_string())?;

    // Generate unique filename
    let mut target_name = format!("{}.{}", sanitized_name, extension);
    let mut counter = 1;
    let mut target_path = assets_dir.join(&target_name);

    while target_path.exists() {
        target_name = format!("{}-{}.{}", sanitized_name, counter, extension);
        target_path = assets_dir.join(&target_name);
        counter += 1;
    }

    // Copy the file
    fs::copy(&source, &target_path)
        .await
        .map_err(|_| "Failed to copy image".to_string())?;

    // Return both relative path and filename for frontend to construct the URL
    Ok(format!("assets/{}", target_name))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct AttachedFile {
    relative_path: String,
    display_name: String,
}

#[tauri::command]
async fn copy_file_to_assets(
    source_path: String,
    state: State<'_, AppState>,
) -> Result<AttachedFile, String> {
    let folder = {
        let app_config = state.app_config.read().expect("app_config read lock");
        app_config
            .notes_folder
            .clone()
            .ok_or("Notes folder not set")?
    };

    let source = PathBuf::from(&source_path);
    validate_asset_source_file(&source)?;

    let display_name = source
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("attachment")
        .to_string();

    let stem = source
        .file_stem()
        .and_then(|n| n.to_str())
        .unwrap_or("attachment");
    let extension = source
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.trim())
        .filter(|e| !e.is_empty());

    let sanitized_stem = sanitize_filename(stem);

    let assets_dir = PathBuf::from(&folder).join("assets");
    fs::create_dir_all(&assets_dir)
        .await
        .map_err(|e| e.to_string())?;

    let mut target_name = match extension {
        Some(ext) => format!("{}.{}", sanitized_stem, ext),
        None => sanitized_stem.clone(),
    };
    let mut counter = 1;
    let mut target_path = assets_dir.join(&target_name);

    while target_path.exists() {
        target_name = match extension {
            Some(ext) => format!("{}-{}.{}", sanitized_stem, counter, ext),
            None => format!("{}-{}", sanitized_stem, counter),
        };
        target_path = assets_dir.join(&target_name);
        counter += 1;
    }

    fs::copy(&source, &target_path)
        .await
        .map_err(|e| format!("Failed to copy file: {}", e))?;

    Ok(AttachedFile {
        relative_path: format!("assets/{}", target_name),
        display_name,
    })
}

#[tauri::command]
async fn open_asset_file(
    relative_path: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let folder = {
        let app_config = state.app_config.read().expect("app_config read lock");
        app_config
            .notes_folder
            .clone()
            .ok_or("Notes folder not set")?
    };

    let normalized = relative_path.trim().replace('\\', "/");
    if !normalized.starts_with("assets/")
        || normalized.contains('\0')
        || has_parent_dir_component(&normalized)
    {
        return Err("Invalid asset path".to_string());
    }

    let assets_dir = PathBuf::from(&folder).join("assets");
    let target_path = PathBuf::from(&folder).join(&normalized);

    let canonical_assets = std::fs::canonicalize(&assets_dir)
        .map_err(|_| "Assets folder not found".to_string())?;
    let canonical_target = std::fs::canonicalize(&target_path)
        .map_err(|_| "Attached file not found".to_string())?;

    if !canonical_target.starts_with(&canonical_assets) || !canonical_target.is_file() {
        return Err("Invalid asset file location".to_string());
    }

    if is_blocked_asset_extension(&canonical_target) {
        return Err("Opening executable attachments directly is blocked for safety".to_string());
    }

    #[cfg(target_os = "linux")]
    {
        let target_str = canonical_target.to_string_lossy();
        spawn_linux_desktop_opener(&target_str)?;
    }

    #[cfg(not(target_os = "linux"))]
    {
        // Use the validated non-verbatim target_path with the cross-platform `open` crate
        // (avoids Windows `\\?\` canonicalize issues and avoids flashing a cmd.exe window).
        open::that_detached(&target_path)
            .map_err(|e| format!("Failed to open attached file: {}", e))?;
    }

    Ok(())
}

#[tauri::command]
fn rebuild_search_index(state: State<AppState>) -> Result<(), String> {
    let folder = {
        let app_config = state.app_config.read().expect("app_config read lock");
        app_config
            .notes_folder
            .clone()
            .ok_or("Notes folder not set")?
    };

    let ignored_dirs = {
        let settings = state.settings.read().expect("settings read lock");
        get_effective_ignored_dirs(&settings)
    };

    let index = state.search_index.lock().expect("search index mutex");
    match index.as_ref() {
        Some(search_index) => search_index
            .rebuild_index(&PathBuf::from(&folder), &ignored_dirs)
            .map_err(|e| e.to_string()),
        None => Err("Search index not initialized".to_string()),
    }
}

#[tauri::command]
fn get_default_ignored_patterns() -> Vec<String> {
    DEFAULT_IGNORED_DIRS.iter().map(|s| s.to_string()).collect()
}

// UI helper commands - wrap Tauri plugins for consistent invoke-based API

#[tauri::command]
async fn open_folder_dialog(
    app: AppHandle,
    default_path: Option<String>,
) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;

    // Run blocking dialog on a separate thread to avoid blocking the async runtime
    let result = tauri::async_runtime::spawn_blocking(move || {
        let mut builder = app.dialog().file().set_can_create_directories(true);

        if let Some(path) = default_path {
            builder = builder.set_directory(path);
        }

        builder.blocking_pick_folder()
    })
    .await
    .map_err(|e| format!("Dialog task failed: {}", e))?;

    Ok(result.map(|p| p.to_string()))
}

#[cfg(target_os = "linux")]
fn spawn_linux_desktop_opener(target: &str) -> Result<(), String> {
    use std::process::{Command, Stdio};

    let in_appimage = std::env::var_os("APPIMAGE").is_some();
    let launchers: &[(&str, &[&str])] = &[
        ("xdg-open", &[]),
        ("gio", &["open"]),
        ("kde-open", &[]),
    ];

    let mut last_err: Option<std::io::Error> = None;
    for (bin, prefix_args) in launchers {
        let mut cmd = Command::new(bin);
        cmd.args(*prefix_args)
            .arg(target)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());

        // Strip AppImage runtime overrides so the host browser / file manager
        // does not inherit Ubuntu 22.04 libraries or WebKitGTK LD_PRELOAD.
        if in_appimage {
            for key in [
                "APPIMAGE",
                "APPDIR",
                "LD_LIBRARY_PATH",
                "LD_PRELOAD",
                "QT_PLUGIN_PATH",
                "QML2_IMPORT_PATH",
            ] {
                cmd.env_remove(key);
            }
        }

        match cmd.spawn() {
            Ok(mut child) => {
                // Reap the launcher process in the background so it never leaves a zombie
                // and never blocks the Tokio runtime.
                std::thread::spawn(move || {
                    let _ = child.wait();
                });
                return Ok(());
            }
            Err(err) => last_err = Some(err),
        }
    }

    Err(format!(
        "Failed to open target: {}",
        last_err
            .map(|e| e.to_string())
            .unwrap_or_else(|| "no desktop opener found".to_string())
    ))
}

#[tauri::command]
async fn open_in_file_manager(path: String, state: State<'_, AppState>) -> Result<(), String> {
    let notes_folder = {
        let app_config = state.app_config.read().expect("app_config read lock");
        app_config
            .notes_folder
            .clone()
            .ok_or("Notes folder not set")?
    };

    let canonical_notes = std::fs::canonicalize(&notes_folder)
        .map_err(|_| "Notes folder does not exist".to_string())?;
    let canonical_target = std::fs::canonicalize(&path)
        .map_err(|_| "Path does not exist".to_string())?;

    if !canonical_target.is_dir() || !canonical_target.starts_with(&canonical_notes) {
        return Err("Only folders inside the active notes folder can be opened".to_string());
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&canonical_target)
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    #[cfg(target_os = "windows")]
    {
        let raw = canonical_target.to_string_lossy();
        let stripped = raw.strip_prefix(r"\\?\").unwrap_or(&raw);
        let windows_path = stripped.replace("/", "\\");
        std::process::Command::new("explorer")
            .arg(&windows_path)
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    #[cfg(target_os = "linux")]
    {
        spawn_linux_desktop_opener(&canonical_target.to_string_lossy())?;
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    {
        return Err("Unsupported platform".to_string());
    }

    Ok(())
}

#[tauri::command]
async fn open_url_safe(url: String) -> Result<(), String> {
    // Validate URL scheme - only allow http, https, mailto
    let parsed = url::Url::parse(&url).map_err(|e| format!("Invalid URL: {}", e))?;

    match parsed.scheme() {
        "http" | "https" | "mailto" => {}
        scheme => {
            return Err(format!(
                "URL scheme '{}' is not allowed. Only http, https, and mailto are permitted.",
                scheme
            ))
        }
    }

    #[cfg(target_os = "linux")]
    {
        spawn_linux_desktop_opener(parsed.as_str())
    }

    #[cfg(not(target_os = "linux"))]
    {
        open::that_detached(parsed.as_str()).map_err(|e| format!("Failed to open URL: {}", e))
    }
}

/// Marker comment embedded in CLI wrapper scripts installed by AlderPad.
/// Used to identify and validate our own wrapper before modifying or removing it.
#[cfg(target_os = "macos")]
const ALDERPAD_CLI_MARKER: &str = "# ALDERPAD_CLI_WRAPPER";

/// Returns the path where the CLI script should be installed (macOS only).
/// Checks PATH for Homebrew bin first, then falls back to architecture detection.
/// Apple Silicon: /opt/homebrew/bin/alderpad
/// Intel: /usr/local/bin/alderpad
#[cfg(target_os = "macos")]
fn cli_target_path() -> PathBuf {
    // Check if the user's PATH contains /opt/homebrew/bin (Homebrew on Apple Silicon)
    if let Ok(path_var) = std::env::var("PATH") {
        if path_var.split(':').any(|p| p == "/opt/homebrew/bin") {
            return PathBuf::from("/opt/homebrew/bin/alderpad");
        }
    }
    // Fall back to architecture detection
    if std::env::consts::ARCH == "aarch64" {
        return PathBuf::from("/opt/homebrew/bin/alderpad");
    }
    PathBuf::from("/usr/local/bin/alderpad")
}

#[tauri::command]
fn get_cli_status() -> Result<CliStatus, String> {
    #[cfg(not(target_os = "macos"))]
    return Ok(CliStatus { supported: false, installed: false, path: None });

    #[cfg(target_os = "macos")]
    {
        let target = cli_target_path();
        if !target.exists() && target.symlink_metadata().is_err() {
            return Ok(CliStatus { supported: true, installed: false, path: None });
        }
        // Verify this is our wrapper (has marker) and points to the current binary
        let content = std::fs::read_to_string(&target).unwrap_or_default();
        if !content.contains(ALDERPAD_CLI_MARKER) {
            // Foreign binary at this path — don't claim it as ours
            return Ok(CliStatus { supported: true, installed: false, path: None });
        }
        let current_exe = std::env::current_exe()
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_default();
        if !current_exe.is_empty() && !content.contains(&current_exe) {
            // Our wrapper but points to a moved/deleted binary — needs reinstall
            return Ok(CliStatus { supported: true, installed: false, path: None });
        }
        Ok(CliStatus {
            supported: true,
            installed: true,
            path: Some(target.to_string_lossy().into_owned()),
        })
    }
}

#[tauri::command]
fn install_cli() -> Result<String, String> {
    #[cfg(not(target_os = "macos"))]
    return Err("CLI install is only supported on macOS".to_string());

    #[cfg(target_os = "macos")]
    {
        use std::os::unix::fs::PermissionsExt;

        let target = cli_target_path();

        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create directory {}: {}", parent.display(), e))?;
        }

        if target.exists() || target.symlink_metadata().is_ok() {
            // Only remove if it's our wrapper (contains marker)
            let content = std::fs::read_to_string(&target).unwrap_or_default();
            if !content.contains(ALDERPAD_CLI_MARKER) {
                return Err(format!(
                    "A different 'alderpad' command already exists at {}. Remove it manually to install the AlderPad CLI.",
                    target.display()
                ));
            }
            std::fs::remove_file(&target)
                .map_err(|e| format!("Failed to remove existing file: {}", e))?;
        }

        let exe_path = std::env::current_exe()
            .map_err(|e| format!("Cannot find exe path: {}", e))?;

        // Shell-escape the exe path using single quotes to prevent
        // interpretation of $, `, ", and other metacharacters.
        let exe_str = exe_path.to_string_lossy();
        let escaped_exe = format!("'{}'", exe_str.replace('\'', "'\\''"));

        // Write a wrapper script that launches the binary in the background so
        // the terminal is not blocked waiting for the GUI app to exit.
        let script = format!(
            "#!/bin/sh\n{}\nnohup {} \"$@\" >/dev/null 2>&1 &\n",
            ALDERPAD_CLI_MARKER,
            escaped_exe
        );
        std::fs::write(&target, script.as_bytes())
            .map_err(|e| format!("Failed to write CLI script: {}", e))?;

        let mut perms = std::fs::metadata(&target)
            .map_err(|e| format!("Failed to read permissions: {}", e))?
            .permissions();
        perms.set_mode(0o755);
        std::fs::set_permissions(&target, perms)
            .map_err(|e| format!("Failed to set permissions: {}", e))?;

        Ok(target.to_string_lossy().into_owned())
    }
}

#[tauri::command]
fn uninstall_cli() -> Result<(), String> {
    #[cfg(not(target_os = "macos"))]
    return Ok(());

    #[cfg(target_os = "macos")]
    {
        let target = cli_target_path();
        if target.exists() || target.symlink_metadata().is_ok() {
            let content = std::fs::read_to_string(&target).unwrap_or_default();
            if !content.contains(ALDERPAD_CLI_MARKER) {
                return Err(format!(
                    "File at {} was not installed by AlderPad. Refusing to remove.",
                    target.display()
                ));
            }
            std::fs::remove_file(&target)
                .map_err(|e| format!("Failed to remove CLI script: {}", e))?;
        }
        Ok(())
    }
}

/// Check if a markdown file is inside the configured notes folder.
/// If so, emit a "select-note" event to the main window and focus it, returning true.
/// Returns false on any failure so callers can fall back to create_preview_window.
fn try_select_in_notes_folder(app: &AppHandle, path: &Path) -> bool {
    let state = match app.try_state::<AppState>() {
        Some(s) => s,
        None => return false,
    };

    let notes_folder = state
        .app_config
        .read()
        .expect("app_config read lock")
        .notes_folder
        .clone();

    let folder = match notes_folder {
        Some(f) => f,
        None => return false,
    };

    let folder_path = PathBuf::from(&folder);
    let (canonical_file, canonical_folder) = match (path.canonicalize(), folder_path.canonicalize())
    {
        (Ok(f), Ok(d)) => (f, d),
        _ => return false,
    };

    if !canonical_file.starts_with(&canonical_folder) {
        return false;
    }

    let ignored_dirs = {
        let settings = state.settings.read().expect("settings read lock");
        get_effective_ignored_dirs(&settings)
    };

    let note_id = match id_from_abs_path(&canonical_folder, &canonical_file, &ignored_dirs) {
        Some(id) => id,
        None => return false,
    };

    let _ = app.emit_to("main", "select-note", note_id);
    if let Some(main_window) = app.get_webview_window("main") {
        let _ = main_window.show();
        let _ = main_window.set_focus();
    }
    true
}

/// Check if a file extension is a supported markdown extension.
fn is_markdown_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|s| {
            let lower = s.to_ascii_lowercase();
            lower == "md" || lower == "markdown"
        })
        .unwrap_or(false)
}

// Preview mode: create a lightweight window for editing a single file
fn create_preview_window(app: &AppHandle, file_path: &str) -> Result<(), String> {
    use std::collections::hash_map::DefaultHasher;
    use std::hash::{Hash, Hasher};

    let mut hasher = DefaultHasher::new();
    file_path.hash(&mut hasher);
    let label = format!("preview-{:x}", hasher.finish());

    // If window already exists for this file, focus it
    if let Some(window) = app.get_webview_window(&label) {
        window.set_focus().map_err(|e| e.to_string())?;
        return Ok(());
    }

    // Extract filename for the window title & allow its parent directory for relative images
    let file_path_buf = PathBuf::from(file_path);
    if let Some(parent_dir) = file_path_buf.parent() {
        let _ = app.asset_protocol_scope().allow_directory(parent_dir, true);
    }
    let filename = file_path_buf
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "Preview".to_string());

    let encoded_path = urlencoding::encode(file_path);
    let url = format!("index.html?mode=preview&file={}", encoded_path);

    let builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::App(url.into()))
        .title(format!("{} — AlderPad", filename))
        .inner_size(800.0, 600.0)
        .min_inner_size(400.0, 300.0)
        .resizable(true)
        .decorations(true);

    #[cfg(target_os = "macos")]
    let builder = builder
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true);

    let window = builder
        .build()
        .map_err(|e| format!("Failed to create preview window: {}", e))?;

    // Focus the preview window so it appears on top of the main window.
    // Use a short delay because during cold start the main window may steal
    // focus after its WebView finishes loading.
    let win = window.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(500));
        let _ = win.set_focus();
    });

    Ok(())
}

#[tauri::command]
fn open_file_preview(app: AppHandle, path: String) -> Result<(), String> {
    let canonical = validate_preview_path(&path)?;
    let canonical_str = canonical.to_string_lossy().into_owned();

    if !try_select_in_notes_folder(&app, &canonical) {
        create_preview_window(&app, &canonical_str)?;
    }
    Ok(())
}

// Handle CLI arguments: open .md files in preview mode.
// Returns true if a standalone preview window was created (file outside notes folder).
fn handle_cli_args(app: &AppHandle, args: &[String], cwd: &str) -> bool {
    let mut opened_file = false;
    let mut opened_preview = false;

    for arg in args.iter().skip(1) {
        // Skip flags
        if arg.starts_with('-') {
            continue;
        }

        let path = if PathBuf::from(arg).is_absolute() {
            PathBuf::from(arg)
        } else {
            PathBuf::from(cwd).join(arg)
        };

        if is_markdown_extension(&path) && path.is_file() {
            opened_file = true;
            if !try_select_in_notes_folder(app, &path)
                && create_preview_window(app, &path.to_string_lossy()).is_ok()
            {
                opened_preview = true;
            }
        } else if path.is_dir() {
            let canonical = path.canonicalize().unwrap_or(path.clone());
            let state = app.state::<AppState>();
            // Full initialization: directory creation, write-access check,
            // asset-scope update, config/settings persist, and search-index rebuild
            match initialize_notes_folder(app, &canonical, &state) {
                Ok(normalized_path) => {
                    // Emit event for when app is already running (single-instance)
                    let _ = app.emit("set-notes-folder", normalized_path);
                    opened_file = true;
                }
                Err(e) => {
                    eprintln!("Failed to initialize notes folder {:?}: {}", canonical, e);
                }
            }
            if let Some(main_window) = app.get_webview_window("main") {
                let _ = main_window.show();
                let _ = main_window.set_focus();
            }
        }
    }

    // If no files were opened, show and focus the main window
    if !opened_file {
        if let Some(main_window) = app.get_webview_window("main") {
            let _ = main_window.show();
            let _ = main_window.set_focus();
        }
    }

    opened_preview
}

// On macOS, WKWebView reads per-app preferences from NSUserDefaults to decide
// whether to show the spelling underline and apply auto-correct in contenteditable
// regions. These keys default to off for new bundle IDs, which is why a fresh
// Tauri app gets neither the red underline nor auto-replace even when the HTML
// `spellcheck`/`autocorrect` attributes are set. Seed missing WebKit preferences
// before the webview is constructed; existing user-toggled values still win.
#[cfg(target_os = "macos")]
fn enable_webview_spellcheck_defaults() {
    use objc2_foundation::{NSString, NSUserDefaults};

    let keys = [
        "WebContinuousSpellCheckingEnabled",
        "WebGrammarCheckingEnabled",
        "WebAutomaticSpellingCorrectionEnabled",
    ];

    let defaults = NSUserDefaults::standardUserDefaults();
    for key in keys {
        let key = NSString::from_str(key);
        if defaults.objectForKey(&key).is_none() {
            defaults.setBool_forKey(true, &key);
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "macos")]
    enable_webview_spellcheck_defaults();

    let app = tauri::Builder::default()
        // Single-instance: forward CLI args from subsequent launches to the running instance
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            handle_cli_args(app, &args, &cwd);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            // Load app config on startup (contains notes folder path)
            let mut app_config = load_app_config(app.handle());

            // Normalize legacy/invalid saved paths (e.g. file:// URI from older builds)
            if let Some(saved_path) = app_config.notes_folder.clone() {
                match normalize_notes_folder_path(&saved_path) {
                    Ok(normalized) if normalized.is_dir() => {
                        let normalized_str = normalized.to_string_lossy().into_owned();
                        if normalized_str != saved_path {
                            app_config.notes_folder = Some(normalized_str);
                            let _ = save_app_config(app.handle(), &app_config);
                        }
                    }
                    Ok(normalized) => {
                        // Path not currently mounted — on Linux, try auto-remounting via KIO-FUSE if we have a saved network URI
                        #[cfg(target_os = "linux")]
                        if let Some(ref uri) = app_config.notes_folder_uri.clone() {
                            if let Ok(remounted) = mount_network_uri_kio_fuse(uri) {
                                if remounted.is_dir() {
                                    app_config.notes_folder =
                                        Some(remounted.to_string_lossy().into_owned());
                                    let _ = save_app_config(app.handle(), &app_config);
                                }
                            }
                        } else {
                            eprintln!("Notes folder not found (may be temporarily unavailable): {:?}", normalized);
                        }
                        #[cfg(not(target_os = "linux"))]
                        eprintln!("Notes folder not found (may be temporarily unavailable): {:?}", normalized);
                    }
                    Err(_) => {
                        app_config.notes_folder = None;
                        let _ = save_app_config(app.handle(), &app_config);
                    }
                }
            }

            // Load per-folder settings if notes folder is set
            let settings = if let Some(ref folder) = app_config.notes_folder {
                load_settings(folder)
            } else {
                Settings::default()
            };

            // Initialize in-memory search index if notes folder is set
            let ignored_dirs = get_effective_ignored_dirs(&settings);
            let search_index = app_config.notes_folder.as_ref().map(|folder| {
                let idx = SearchIndex::new();
                let _ = idx.rebuild_index(&PathBuf::from(folder), &ignored_dirs);
                idx
            });

            let state = AppState {
                app_config: RwLock::new(app_config),
                settings: RwLock::new(settings),
                notes_cache: RwLock::new(HashMap::new()),
                file_watcher: Mutex::new(None),
                search_index: Mutex::new(search_index),
                debounce_map: Arc::new(Mutex::new(HashMap::new())),
                save_lock: tokio::sync::Mutex::new(()),
            };
            app.manage(state);

            // Add notes folder to asset protocol scope so images can be served
            if let Some(ref folder) = app.state::<AppState>().app_config.read().expect("app_config read lock").notes_folder.clone() {
                let _ = app.asset_protocol_scope().allow_directory(folder, true);
            }

            // Handle CLI args on first launch; determine whether to show the main window.
            // When a standalone preview is opened (file outside the notes folder) and the
            // notes folder is already configured, the main window is closed so users only
            // see the preview. When no notes folder is configured yet, the main window is
            // always shown so new users can complete onboarding via the FolderPicker.
            let args: Vec<String> = std::env::args().collect();
            let opened_preview = if args.len() > 1 {
                let cwd = std::env::current_dir()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .into_owned();
                handle_cli_args(app.handle(), &args, &cwd)
            } else {
                false
            };

            if let Some(main_window) = app.get_webview_window("main") {
                let has_notes_folder = app
                    .state::<AppState>()
                    .app_config
                    .read()
                    .expect("app_config read lock")
                    .notes_folder
                    .is_some();

                if opened_preview && has_notes_folder {
                    // Existing user: notes folder is configured and a standalone preview
                    // was opened. Close the hidden main window so only the preview is visible.
                    let _ = main_window.hide();
                } else {
                    // Show the main window when:
                    // - No standalone preview was opened (normal launch), OR
                    // - No notes folder is configured yet (new user needs FolderPicker
                    //   for onboarding, even if a preview is also showing).
                    let _ = main_window.show();
                }
            }

            Ok(())
        })
        .on_window_event(|window, event| {
            // Handle drag-and-drop of .md files onto any window
            if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
                let app = window.app_handle();
                for path in paths {
                    if is_markdown_extension(path)
                        && path.is_file()
                        && !try_select_in_notes_folder(app, path)
                    {
                        let _ = create_preview_window(app, &path.to_string_lossy());
                    }
                }
            }
            // If a standalone preview window closes and the main window is hidden (cold-start preview),
            // exit cleanly when no visible windows remain instead of leaving a ghost background process
            if let tauri::WindowEvent::Destroyed = event {
                if window.label().starts_with("preview-") {
                    let app = window.app_handle();
                    let any_visible = app
                        .webview_windows()
                        .values()
                        .any(|w| w.label() != window.label() && w.is_visible().unwrap_or(false));
                    if !any_visible {
                        app.exit(0);
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_default_notes_folder,
            get_notes_folder,
            set_notes_folder,
            list_notes,
            read_note,
            save_note,
            delete_note,
            create_note,
            list_folders,
            create_folder,
            delete_folder,
            rename_folder,
            move_note,
            move_folder,
            get_settings,
            update_settings,
            preview_note_name,
            export_file,
            search_notes,
            start_file_watcher,
            rebuild_search_index,
            get_default_ignored_patterns,
            copy_to_clipboard,
            copy_image_to_assets,
            copy_file_to_assets,
            open_asset_file,
            save_clipboard_image,
            open_folder_dialog,
            open_in_file_manager,
            open_url_safe,
            read_file_direct,
            save_file_direct,
            import_file_to_folder,
            open_file_preview,
            install_cli,
            uninstall_cli,
            get_cli_status,
            set_title_bar_theme,
            get_backlinks,
            list_unused_assets,
            cleanup_unused_assets,
            open_note_in_new_window,
            list_templates,
            read_template,
            save_template,
            delete_template,
            open_templates_folder,
            restore_trashed_note,
            list_trashed_notes,
            permanently_delete_trashed_note,
            empty_trash,
            open_or_create_daily_note,
            can_self_update,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    // Use .run() callback to handle macOS "Open With" file events
    // RunEvent::Opened is macOS-only in Tauri v2
    app.run(|_app_handle, _event| {
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Opened { urls } = _event {
            for url in urls {
                if let Ok(path) = url.to_file_path() {
                    if is_markdown_extension(&path)
                        && path.is_file()
                        && !try_select_in_notes_folder(_app_handle, &path)
                    {
                        let _ = create_preview_window(_app_handle, &path.to_string_lossy());
                    }
                }
            }
        }
    });
}

#[cfg(target_os = "windows")]
mod windows_title_bar {
    use tauri::WebviewWindow;

    #[allow(non_snake_case)]
    mod dwm {
        pub const DWMWA_USE_IMMERSIVE_DARK_MODE: u32 = 20;
        pub const DWMWA_CAPTION_COLOR: u32 = 35;
        pub const DWMWA_BORDER_COLOR: u32 = 34;

        #[link(name = "dwmapi")]
        extern "system" {
            pub fn DwmSetWindowAttribute(
                hwnd: isize,
                attr: u32,
                value: *const std::ffi::c_void,
                size: u32,
            ) -> i32;
        }
    }

    pub fn apply_title_bar_theme(window: &WebviewWindow, is_dark: bool, rgb: (u8, u8, u8)) {
        let Ok(hwnd) = window.hwnd() else {
            return;
        };
        let hwnd = hwnd.0 as isize;

        // Windows COLORREF is little-endian 0x00BBGGRR
        let (r, g, b) = rgb;
        let caption_color: u32 =
            ((b as u32) << 16) | ((g as u32) << 8) | (r as u32);

        unsafe {
            let set_attr = |attr: u32, value: *const std::ffi::c_void, size: u32| {
                let _ = dwm::DwmSetWindowAttribute(hwnd, attr, value, size);
            };

            let dark_mode: i32 = if is_dark { 1 } else { 0 };
            set_attr(
                dwm::DWMWA_USE_IMMERSIVE_DARK_MODE,
                &dark_mode as *const _ as *const std::ffi::c_void,
                std::mem::size_of::<i32>() as u32,
            );
            set_attr(
                dwm::DWMWA_CAPTION_COLOR,
                &caption_color as *const _ as *const std::ffi::c_void,
                std::mem::size_of::<u32>() as u32,
            );
            set_attr(
                dwm::DWMWA_BORDER_COLOR,
                &caption_color as *const _ as *const std::ffi::c_void,
                std::mem::size_of::<u32>() as u32,
            );
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BacklinkItem {
    pub id: String,
    pub title: String,
    pub snippet: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CustomTemplate {
    pub id: String,
    pub name: String,
    pub content: String,
}

#[tauri::command]
async fn get_backlinks(
    note_id: String,
    note_title: String,
    state: State<'_, AppState>,
) -> Result<Vec<BacklinkItem>, String> {
    let notes_folder = state
        .app_config
        .read()
        .expect("app_config read lock")
        .notes_folder
        .clone();
    let Some(folder) = notes_folder else {
        return Ok(Vec::new());
    };

    if note_id.trim().is_empty() && note_title.trim().is_empty() {
        return Ok(Vec::new());
    }

    let settings = state.settings.read().expect("settings read lock").clone();
    let ignored_dirs = get_effective_ignored_dirs(&settings);

    tauri::async_runtime::spawn_blocking(move || {
        let root = PathBuf::from(&folder);
        let mut results = Vec::new();

        for entry in walkdir::WalkDir::new(&root)
            .into_iter()
            .filter_entry(|e| {
                if e.depth() == 0 {
                    return true;
                }
                is_visible_notes_entry(e, &ignored_dirs)
            })
            .filter_map(|e| e.ok())
        {
            if !entry.file_type().is_file() {
                continue;
            }
            let path = entry.path();
            if path.extension().and_then(|s| s.to_str()) != Some("md") {
                continue;
            }
            let Ok(rel) = path.strip_prefix(&root) else {
                continue;
            };
            let id = rel
                .with_extension("")
                .to_string_lossy()
                .replace('\\', "/");
            if id == note_id {
                continue;
            }

            let Ok(content) = std::fs::read_to_string(path) else {
                continue;
            };
            let Some(snippet) =
                wikilinks::find_backlink_snippet_in_text(&content, &note_id, &note_title)
            else {
                continue;
            };

            let extracted = extract_title(&content);
            let title = if extracted == "Untitled" {
                id.rsplit('/').next().unwrap_or(&id).to_string()
            } else {
                extracted
            };
            results.push(BacklinkItem { id, title, snippet });
        }

        results.sort_by_key(|a| a.title.to_lowercase());
        results
    })
    .await
    .map_err(|e| format!("Failed to scan backlinks: {}", e))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct CleanupAssetsResult {
    deleted_count: usize,
    freed_bytes: u64,
}

#[tauri::command]
async fn list_unused_assets(
    state: State<'_, AppState>,
) -> Result<Vec<wikilinks::UnusedAsset>, String> {
    let folder = {
        let app_config = state.app_config.read().expect("app_config read lock");
        app_config
            .notes_folder
            .clone()
            .ok_or("Notes folder not set")?
    };

    tauri::async_runtime::spawn_blocking(move || {
        wikilinks::find_unused_assets(&PathBuf::from(folder))
    })
    .await
    .map_err(|e| format!("Failed to scan unused assets: {}", e))
}

#[tauri::command]
async fn cleanup_unused_assets(
    relative_paths: Vec<String>,
    state: State<'_, AppState>,
) -> Result<CleanupAssetsResult, String> {
    let folder = {
        let app_config = state.app_config.read().expect("app_config read lock");
        app_config
            .notes_folder
            .clone()
            .ok_or("Notes folder not set")?
    };

    tauri::async_runtime::spawn_blocking(move || {
        let root = PathBuf::from(&folder);
        let assets_dir = root.join("assets");
        let Ok(canonical_assets) = std::fs::canonicalize(&assets_dir) else {
            return Ok(CleanupAssetsResult {
                deleted_count: 0,
                freed_bytes: 0,
            });
        };

        let mut deleted_count = 0usize;
        let mut freed_bytes = 0u64;

        for rel in relative_paths {
            let normalized = rel.trim().replace('\\', "/");
            if !normalized.starts_with("assets/") || normalized.contains("..") {
                continue;
            }
            let target = root.join(&normalized);
            let Ok(canonical_target) = std::fs::canonicalize(&target) else {
                continue;
            };
            if !canonical_target.starts_with(&canonical_assets) || !canonical_target.is_file() {
                continue;
            }
            let size = std::fs::metadata(&canonical_target)
                .map(|m| m.len())
                .unwrap_or(0);
            if std::fs::remove_file(&canonical_target).is_ok() {
                deleted_count += 1;
                freed_bytes += size;
            }
        }

        Ok(CleanupAssetsResult {
            deleted_count,
            freed_bytes,
        })
    })
    .await
    .map_err(|e| format!("Failed to clean up assets: {}", e))?
}

#[tauri::command]
fn open_note_in_new_window(
    id: String,
    app: AppHandle,
    state: State<AppState>,
) -> Result<(), String> {
    let folder = {
        let app_config = state.app_config.read().expect("app_config read lock");
        app_config
            .notes_folder
            .clone()
            .ok_or("Notes folder not set")?
    };
    let file_path = abs_path_from_id(&PathBuf::from(&folder), &id)?;
    if !file_path.exists() {
        return Err("Note not found".to_string());
    }
    let path_str = file_path.to_string_lossy().into_owned();
    create_preview_window(&app, &path_str)
}

const STARTER_NOTES: &[(&str, &str)] = &[
    (
        "Welcome to AlderPad.md",
        r#"# Welcome to AlderPad

AlderPad is a fast, lightweight desktop notes app. Every note you write is saved as a standard `.md` file right inside your chosen folder — no lock-in, no accounts, and no proprietary database.

> [!TIP]
> Feel free to edit or delete these starter notes whenever you're ready. Deleted notes move to **Settings → Storage → Recently Deleted** with instant Undo.

## Try These First

- [ ] Type `/` on an empty line to insert headings, callouts, toggles, tables, or timestamps
- [ ] Highlight any text to format it with the floating toolbar or mark it ==like this==
- [ ] Click **Today** in the left sidebar to open today's daily note
- [ ] Open [[Getting Started/Editor & Formatting]] to see blocks, tables, and code in action
- [ ] Open [[Getting Started/Organization & Shortcuts]] to explore search, templates, and custom shortcuts

<details>
<summary>How are my notes stored?</summary>

Everything lives directly in your folder as standard Markdown files:

- Notes live as `.md` files (with subfolders matching your sidebar)
- Pasted images and attachments live in `assets/`
- Reusable templates live in `templates/`
- Workspace preferences live in `.alderpad/settings.json`

</details>
"#,
    ),
    (
        "Getting Started/Editor & Formatting.md",
        r#"# Editor & Formatting

Type Markdown syntax directly or use `/` slash commands for rich blocks. You can also toggle raw Markdown source view at any time from the top-right toolbar.

## Text & Highlights

Combine **bold**, *italic*, ~~strikethrough~~, `inline code`, and ==warm highlights==. Select any text to bring up the floating formatting menu.

## Callouts

> [!NOTE]
> Use callouts (`/callout`) to highlight context, decisions, or warnings cleanly without breaking the flow of your note.

## Collapsible Toggles

<details>
<summary>Click to expand a toggle section</summary>

Toggles are great for meeting transcripts, background research, or long reference checklists you want tucked neatly out of sight.

</details>

## Tables & Code

| Feature | How to Insert | Notes |
| --- | --- | --- |
| Checklist | `/todo` or `- [ ] ` | Interactive checkboxes |
| Wikilink | Type `[[` | Autocompletes across all folders |
| Image | Paste or `/image` | Click to resize or zoom |
| Timestamp | `/datetime` or `/log` | Quick journal entries |

```ts
// Syntax-highlighted code blocks with one-click copy
function greet(name: string) {
  return `Welcome to ${name}`;
}
```

## Backlinks

Notice the **Backlinks** panel at the bottom of this note — it automatically tracks every note that links here, including [[Welcome to AlderPad]].
"#,
    ),
    (
        "Getting Started/Organization & Shortcuts.md",
        r#"# Organization & Shortcuts

AlderPad organizes your sidebar into three clean sections: **Pinned**, **Folders**, and **Notes**.

## Folders, Pinning & Drag-and-Drop

- **Reorder anything:** Drag notes within a list, drag pinned notes, or drag folders into any order you prefer.
- **Move between folders:** Drag any note (including pinned notes) directly onto a folder or subfolder — hover briefly over a collapsed folder to auto-expand it.
- **Pin from anywhere:** Pinning a note inside a folder adds a quick shortcut at the top under **Pinned** with a quiet folder badge while keeping it visible inside its folder.
- **Rename notes:** Edit a note's top heading or pick **Rename** from its `...` / right-click menu.
- **Automatic wikilink updates:** Renaming or moving a note automatically updates `[[wikilinks]]` pointing to it across your entire folder.

## Reusable Templates

Click the `⌄` arrow next to **New note** to start from a template or choose **Manage Templates…**. Every template is a real `.md` file in `templates/` that you edit right inside AlderPad's rich editor — or right-click any note and pick **Save as Template**.

## Instant Search & Custom Shortcuts

- Click **Search** in the sidebar for instant full-text search across titles, folders, and body snippets without hiding your sidebar.
- Open **Settings → Shortcuts** to view or rebind any keyboard shortcut to your liking.
- Click the **Focus Mode** button in the top-right header (or press `Ctrl+Shift+Enter` / `⌘⇧↵`) for distraction-free writing, or open any note in a separate window from its `...` menu.

Back to [[Welcome to AlderPad]].
"#,
    ),
    (
        "Quick Notes.md",
        r#"# Quick Notes

A space for quick thoughts, daily tasks, or anything that doesn't need a folder yet.

- [ ] Drag this note onto **Getting Started** (or any new folder) to file it away
- [ ] Pin your most-used note so it stays at the top of the sidebar
"#,
    ),
];

fn seed_starter_notes_if_empty(folder_root: &Path, normalized_path: &str, settings: &mut Settings) {
    if settings.starter_notes_seeded == Some(true) {
        return;
    }

    let ignored_dirs = get_effective_ignored_dirs(settings);
    let has_existing_notes = walkdir::WalkDir::new(folder_root)
        .max_depth(10)
        .into_iter()
        .filter_entry(|e| is_visible_notes_entry(e, &ignored_dirs))
        .flatten()
        .any(|e| {
            let p = e.path();
            p.is_file() && id_from_abs_path(folder_root, p, &ignored_dirs).is_some()
        });

    if !has_existing_notes {
        for (rel_path, content) in STARTER_NOTES {
            let full_path = folder_root.join(rel_path);
            if let Some(parent) = full_path.parent() {
                let _ = std::fs::create_dir_all(parent);
            }
            if !full_path.exists() {
                let _ = wikilinks::write_file_atomic_sync(&full_path, content.as_bytes());
            }
        }
        if settings.pinned_note_ids.is_none() {
            settings.pinned_note_ids = Some(vec!["Welcome to AlderPad".to_string()]);
        }
    }

    settings.starter_notes_seeded = Some(true);
    let _ = save_settings(normalized_path, settings);
}

const STARTER_TEMPLATES: &[(&str, &str)] = &[
    (
        "Meeting Notes",
        "# Meeting Notes — {{date}}\n\n**Attendees:** \n\n## Agenda\n\n- \n\n## Notes\n\n- \n\n## Action Items\n\n- [ ] \n",
    ),
    (
        "1-1 Notes",
        "# 1:1 — {{date}}\n\n## Wins & Updates\n\n- \n\n## Topics to Discuss\n\n- \n\n## Blockers / Support Needed\n\n- \n\n## Follow-ups\n\n- [ ] \n",
    ),
    (
        "Project Brief",
        "# Project Brief\n\n> [!NOTE]\n> Short one-sentence summary of what we're building and why it matters.\n\n## Goals\n\n- \n\n## Milestones\n\n| Milestone | Owner | Target Date | Status |\n| --- | --- | --- | --- |\n| Kickoff | | {{date}} | Planned |\n| Delivery | | | Planned |\n\n## Open Questions\n\n- [ ] \n",
    ),
];

fn template_path_from_id(notes_folder: &Path, raw_name: &str) -> Result<(String, PathBuf), String> {
    let trimmed = raw_name.trim().trim_end_matches(".md").trim();
    if trimmed.is_empty() || trimmed == "." || trimmed == ".." {
        return Err("Template name cannot be empty".to_string());
    }
    if trimmed.contains('/') || trimmed.contains('\\') || trimmed.contains('\0') {
        return Err("Template name cannot contain path separators".to_string());
    }
    let clean = sanitize_filename(trimmed);
    if clean.is_empty() {
        return Err("Invalid template name".to_string());
    }
    let templates_dir = notes_folder.join("templates");
    let mut file_os = templates_dir.join(&clean).into_os_string();
    file_os.push(".md");
    let path = PathBuf::from(file_os);
    if !path.starts_with(&templates_dir) {
        return Err("Invalid template path".to_string());
    }
    Ok((clean, path))
}

fn seed_starter_templates_if_needed(notes_folder: &str, state: &State<AppState>) {
    let already_seeded = {
        let settings = state.settings.read().expect("settings read lock");
        settings.templates_seeded == Some(true)
    };
    if already_seeded {
        return;
    }

    let templates_dir = PathBuf::from(notes_folder).join("templates");
    let has_existing_md = templates_dir.is_dir()
        && std::fs::read_dir(&templates_dir)
            .ok()
            .map(|entries| {
                entries.flatten().any(|e| {
                    let p = e.path();
                    p.is_file() && p.extension().and_then(|s| s.to_str()) == Some("md")
                })
            })
            .unwrap_or(false);

    if !has_existing_md && std::fs::create_dir_all(&templates_dir).is_ok() {
        for (name, content) in STARTER_TEMPLATES {
            if let Ok((_, path)) = template_path_from_id(Path::new(notes_folder), name) {
                if !path.exists() {
                    let _ = wikilinks::write_file_atomic_sync(&path, content.as_bytes());
                }
            }
        }
    }

    // Persist templates_seeded = true so deleted starter templates never reappear
    let settings_to_save = {
        let mut settings = state.settings.write().expect("settings write lock");
        settings.templates_seeded = Some(true);
        settings.clone()
    };
    let _ = save_settings(notes_folder, &settings_to_save);
}

#[tauri::command]
fn list_templates(state: State<AppState>) -> Result<Vec<CustomTemplate>, String> {
    let notes_folder = state
        .app_config
        .read()
        .expect("app_config read lock")
        .notes_folder
        .clone();
    let Some(folder) = notes_folder else {
        return Ok(Vec::new());
    };

    seed_starter_templates_if_needed(&folder, &state);

    let templates_dir = PathBuf::from(&folder).join("templates");
    if !templates_dir.is_dir() {
        return Ok(Vec::new());
    }

    let mut templates = Vec::new();
    let Ok(entries) = std::fs::read_dir(&templates_dir) else {
        return Ok(Vec::new());
    };

    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() || path.extension().and_then(|s| s.to_str()) != Some("md") {
            continue;
        }
        let stem = path
            .file_stem()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_default();
        if stem.is_empty() {
            continue;
        }
        if let Ok(content) = std::fs::read_to_string(&path) {
            templates.push(CustomTemplate {
                id: stem.clone(),
                name: stem,
                content,
            });
        }
    }

    templates.sort_by_key(|a| a.name.to_lowercase());
    Ok(templates)
}

#[tauri::command]
async fn read_template(
    id: String,
    state: State<'_, AppState>,
) -> Result<CustomTemplate, String> {
    let notes_folder = state
        .app_config
        .read()
        .expect("app_config read lock")
        .notes_folder
        .clone()
        .ok_or("Notes folder not set")?;

    let (clean_id, path) = template_path_from_id(Path::new(&notes_folder), &id)?;
    let content = fs::read_to_string(&path)
        .await
        .map_err(|e| format!("Failed to read template: {}", e))?;

    Ok(CustomTemplate {
        id: clean_id.clone(),
        name: clean_id,
        content,
    })
}

#[tauri::command]
async fn save_template(
    name: String,
    content: String,
    previous_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<CustomTemplate, String> {
    let notes_folder = state
        .app_config
        .read()
        .expect("app_config read lock")
        .notes_folder
        .clone()
        .ok_or("Notes folder not set")?;

    let folder_root = PathBuf::from(&notes_folder);
    let templates_dir = folder_root.join("templates");
    fs::create_dir_all(&templates_dir)
        .await
        .map_err(|e| format!("Failed to create templates folder: {}", e))?;

    let (clean_id, target_path) = template_path_from_id(&folder_root, &name)?;

    // If renaming an existing template, prevent overwriting a different existing template
    if let Some(ref prev) = previous_id {
        if let Ok((prev_clean, prev_path)) = template_path_from_id(&folder_root, prev) {
            if prev_clean != clean_id {
                if target_path.exists() {
                    return Err(format!("A template named \"{}\" already exists", clean_id));
                }
                wikilinks::write_file_atomic(target_path, content.as_bytes().to_vec()).await?;
                if prev_path.exists() {
                    let _ = fs::remove_file(&prev_path).await;
                }
                return Ok(CustomTemplate {
                    id: clean_id.clone(),
                    name: clean_id,
                    content,
                });
            }
        }
    }

    wikilinks::write_file_atomic(target_path, content.as_bytes().to_vec()).await?;

    Ok(CustomTemplate {
        id: clean_id.clone(),
        name: clean_id,
        content,
    })
}

#[tauri::command]
async fn delete_template(id: String, state: State<'_, AppState>) -> Result<(), String> {
    let notes_folder = state
        .app_config
        .read()
        .expect("app_config read lock")
        .notes_folder
        .clone()
        .ok_or("Notes folder not set")?;

    let (_, path) = template_path_from_id(Path::new(&notes_folder), &id)?;
    if path.exists() {
        fs::remove_file(&path)
            .await
            .map_err(|e| format!("Failed to delete template: {}", e))?;
    }
    Ok(())
}

#[tauri::command]
async fn open_templates_folder(state: State<'_, AppState>) -> Result<(), String> {
    let notes_folder = state
        .app_config
        .read()
        .expect("app_config read lock")
        .notes_folder
        .clone()
        .ok_or("Notes folder not set")?;

    let templates_dir = PathBuf::from(&notes_folder).join("templates");
    fs::create_dir_all(&templates_dir)
        .await
        .map_err(|e| format!("Failed to create templates folder: {}", e))?;

    open_in_file_manager(templates_dir.to_string_lossy().into_owned(), state).await
}

#[tauri::command]
fn can_self_update() -> bool {
    #[cfg(target_os = "linux")]
    {
        // Only self-update on Linux when running from an actual packaged install
        // (AppImage, .deb, or .rpm). Prevents locally-compiled source binaries like
        // ~/.local/bin/alderpad from being overwritten with an Ubuntu AppImage.
        if std::env::var_os("APPIMAGE").is_some() {
            return true;
        }
        matches!(
            tauri::utils::platform::bundle_type(),
            Some(
                tauri::utils::config::BundleType::AppImage
                    | tauri::utils::config::BundleType::Deb
                    | tauri::utils::config::BundleType::Rpm
            )
        )
    }
    #[cfg(not(target_os = "linux"))]
    {
        true
    }
}

#[tauri::command]
fn set_title_bar_theme(
    app: AppHandle,
    is_dark: bool,
    r: u8,
    g: u8,
    b: u8,
) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        for (label, window) in app.webview_windows() {
            if label == "main" || label.starts_with("preview-") {
                windows_title_bar::apply_title_bar_theme(&window, is_dark, (r, g, b));
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, is_dark, r, g, b);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_filename_strips_illegal_chars_and_handles_empty() {
        assert_eq!(sanitize_filename("Q1: Budget / Plan?"), "Q1- Budget - Plan-");
        assert_eq!(sanitize_filename("   "), "Untitled");
        assert_eq!(sanitize_filename("\u{00A0}\u{FEFF}"), "Untitled");
        assert_eq!(sanitize_filename("Meeting Notes — 2026"), "Meeting Notes — 2026");
    }

    #[test]
    fn extract_title_reads_h1_and_skips_frontmatter() {
        let md = "---\ntags: [work]\n---\n\n# Project Roadmap\n\nBody text.";
        assert_eq!(extract_title(md), "Project Roadmap");

        let plain = "First line without heading\nSecond line";
        assert_eq!(extract_title(plain), "First line without heading");

        assert_eq!(extract_title("   \n\n"), "Untitled");
    }

    #[test]
    fn abs_path_from_id_blocks_path_traversal() {
        let root = PathBuf::from("/tmp/alderpad_root");
        assert_eq!(
            abs_path_from_id(&root, "Work/Plan").unwrap(),
            root.join("Work").join("Plan.md")
        );
        assert!(abs_path_from_id(&root, "../etc/passwd").is_err());
        assert!(abs_path_from_id(&root, "Work/../../secret").is_err());
        assert!(abs_path_from_id(&root, "/absolute/path").is_err());
        assert!(abs_path_from_id(&root, "").is_err());
    }

    #[test]
    fn validate_folder_path_rejects_reserved_and_unsafe_paths() {
        assert!(validate_folder_path("Work/Q1").is_ok());
        assert!(validate_folder_path("Daily").is_ok());
        assert!(validate_folder_path("..").is_err());
        assert!(validate_folder_path("Work/../Secret").is_err());
        assert!(validate_folder_path(".trash").is_err());
        assert!(validate_folder_path(".alderpad").is_err());
        assert!(validate_folder_path("assets").is_err());
        assert!(validate_folder_path("templates").is_err());
    }

    #[test]
    fn trash_index_and_resilient_move_roundtrip() {
        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            let dir = std::env::temp_dir().join(format!(
                "alderpad_trash_test_{}",
                std::process::id()
            ));
            let _ = std::fs::remove_dir_all(&dir);
            let trash_dir = dir.join(".trash");
            std::fs::create_dir_all(&dir).unwrap();

            let src = dir.join("Note.md");
            let dst = trash_dir.join("123_Note.md");
            std::fs::write(&src, "# Note\n\nHello").unwrap();

            move_file_resilient(&src, &dst).await.unwrap();
            assert!(!src.exists());
            assert_eq!(std::fs::read_to_string(&dst).unwrap(), "# Note\n\nHello");

            let entries = vec![TrashedNote {
                trash_id: "123_Note".to_string(),
                original_id: "Note".to_string(),
                title: "Note".to_string(),
                deleted_at: 1700000000,
            }];
            write_trash_index(&trash_dir, &entries).await.unwrap();
            let loaded = read_trash_index(&trash_dir).await;
            assert_eq!(loaded.len(), 1);
            assert_eq!(loaded[0].original_id, "Note");

            let _ = std::fs::remove_dir_all(&dir);
        });
    }

    #[test]
    fn template_path_validation_blocks_traversal_and_sanitizes() {
        let root = PathBuf::from("/tmp/alderpad_vault");
        let (clean, path) = template_path_from_id(&root, "Weekly Review.md").unwrap();
        assert_eq!(clean, "Weekly Review");
        assert_eq!(path, root.join("templates/Weekly Review.md"));

        assert!(template_path_from_id(&root, "").is_err());
        assert!(template_path_from_id(&root, "../evil").is_err());
        assert!(template_path_from_id(&root, "sub/dir").is_err());
        assert!(template_path_from_id(&root, "..").is_err());
    }

    #[test]
    fn starter_notes_seed_once_only_into_empty_folders() {
        let base = std::env::temp_dir().join(format!(
            "alderpad_starter_test_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));

        // 1. Empty folder receives starter notes once
        let empty_dir = base.join("empty");
        std::fs::create_dir_all(&empty_dir).unwrap();
        let mut settings = Settings::default();
        seed_starter_notes_if_empty(&empty_dir, empty_dir.to_str().unwrap(), &mut settings);
        assert_eq!(settings.starter_notes_seeded, Some(true));
        assert!(empty_dir.join("Welcome to AlderPad.md").exists());
        assert!(empty_dir.join("Getting Started/Editor & Formatting.md").exists());
        assert!(empty_dir.join("Quick Notes.md").exists());
        assert_eq!(
            settings.pinned_note_ids,
            Some(vec!["Welcome to AlderPad".to_string()])
        );

        // Deleting a starter note does NOT recreate it on subsequent runs
        std::fs::remove_file(empty_dir.join("Welcome to AlderPad.md")).unwrap();
        seed_starter_notes_if_empty(&empty_dir, empty_dir.to_str().unwrap(), &mut settings);
        assert!(!empty_dir.join("Welcome to AlderPad.md").exists());

        // 2. Non-empty folder is never modified with starter notes
        let existing_dir = base.join("existing");
        std::fs::create_dir_all(&existing_dir).unwrap();
        std::fs::write(existing_dir.join("My Note.md"), "# My Note\n").unwrap();
        let mut existing_settings = Settings::default();
        seed_starter_notes_if_empty(
            &existing_dir,
            existing_dir.to_str().unwrap(),
            &mut existing_settings,
        );
        assert_eq!(existing_settings.starter_notes_seeded, Some(true));
        assert!(!existing_dir.join("Welcome to AlderPad.md").exists());

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn extract_tags_handles_frontmatter_inline_and_exclusions() {
        let doc = "\
---
title: Plan
tags: [Work, q1-launch]
---

# Heading #NotATag

Check #Roadmap, #work/backend, and #Work (duplicate).
Skip colors like #ff8800, numbers like #123, and URLs like https://example.com/#section.
Also skip `#inline-code` and fenced blocks:

```rust
let s = \"#fenced-tag\";
```

And indented/trailing (#alpha_1).
";
        let tags = extract_tags(doc);
        assert_eq!(
            tags,
            vec!["alpha_1", "q1-launch", "roadmap", "work", "work/backend"]
        );

        let multiline_fm = "\
---
tags:
  - Personal
  - \"Reading List\"
  - #ideas
---
Plain body.
";
        assert_eq!(
            extract_tags(multiline_fm),
            vec!["ideas", "personal", "reading list"]
        );
    }

    #[test]
    fn audit_validate_preview_path_blocks_symlink_to_non_markdown() {
        #[cfg(unix)]
        {
            let base = std::env::temp_dir().join(format!(
                "alderpad_audit_preview_{}",
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
            std::fs::create_dir_all(&base).unwrap();
            let secret = base.join("secret.txt");
            std::fs::write(&secret, "top-secret").unwrap();
            let link = base.join("decoy.md");
            std::os::unix::fs::symlink(&secret, &link).unwrap();

            assert!(
                validate_preview_path(link.to_str().unwrap()).is_err(),
                "symlink to non-markdown file must be rejected"
            );
            let _ = std::fs::remove_dir_all(&base);
        }
    }

    #[test]
    fn audit_abs_path_from_id_blocks_reserved_dirs_and_symlink_escapes() {
        let base = std::env::temp_dir().join(format!(
            "alderpad_audit_abs_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let vault = base.join("vault");
        std::fs::create_dir_all(&vault).unwrap();

        assert!(abs_path_from_id(&vault, ".alderpad/settings").is_err());
        assert!(abs_path_from_id(&vault, "templates/Meeting").is_err());
        assert!(abs_path_from_id(&vault, "ASSETS/img").is_err());

        #[cfg(unix)]
        {
            let outside = base.join("outside.md");
            std::fs::write(&outside, "# Secret").unwrap();
            let link = vault.join("leak.md");
            std::os::unix::fs::symlink(&outside, &link).unwrap();
            assert!(
                abs_path_from_id(&vault, "leak").is_err(),
                "symlink escaping notes root must be rejected"
            );
        }

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn audit_validate_folder_path_case_insensitive_and_no_trailing_slash() {
        assert!(validate_folder_path("ASSETS").is_err());
        assert!(validate_folder_path("Templates").is_err());
        assert!(validate_folder_path(".AlderPad").is_err());
        assert!(validate_folder_path("Work/").is_err());
        assert!(validate_folder_path("Work//Sub").is_err());
    }

    #[test]
    fn audit_is_visible_notes_entry_allows_root_named_excluded() {
        let base = std::env::temp_dir().join(format!(
            "alderpad_audit_root_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let vault = base.join("assets");
        std::fs::create_dir_all(&vault).unwrap();
        std::fs::write(vault.join("Hello.md"), "# Hello").unwrap();

        let found: Vec<_> = walkdir::WalkDir::new(&vault)
            .into_iter()
            .filter_entry(|e| is_visible_notes_entry(e, &[]))
            .flatten()
            .filter(|e| e.file_type().is_file())
            .collect();
        assert_eq!(found.len(), 1);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn audit_extract_tags_and_frontmatter_edge_cases() {
        // TOC / markdown anchor links must not become tags
        assert_eq!(
            extract_tags("- [Overview](#overview)\n- [#link](https://example.com)\n[[#heading]]"),
            Vec::<String>::new()
        );
        // Double backticks & single-line triple-backtick spans
        assert_eq!(
            extract_tags("Use ``#not-a-tag`` here.\n```inline```\nReal #kept"),
            vec!["kept"]
        );
        // Blockquoted headings & fenced code inside callouts
        assert_eq!(
            extract_tags("> # Heading #nope\n> ```\n> #code\n> ```\n#real"),
            vec!["real"]
        );
        // Empty frontmatter followed by HR + YAML comments
        assert_eq!(
            extract_tags("---\n---\n#bodytag\n\n---\n"),
            vec!["bodytag"]
        );
        assert_eq!(
            extract_tags("---\ntags: [work, dev] # yaml comment\n---\n"),
            vec!["dev", "work"]
        );
        // 3-digit hex, trailing hyphen/underscore, double slashes
        assert_eq!(
            extract_tags("Color #a1b and #tag- and #tag_ and #a//b and #valid/sub"),
            vec!["tag", "valid/sub"]
        );
        // strip_frontmatter must not eat ---- HR or empty frontmatter body
        assert_eq!(strip_frontmatter("----\n# Title\n---"), "----\n# Title\n---");
        assert_eq!(strip_frontmatter("---\n---\n# Title\n---"), "# Title\n---");
    }

    #[test]
    fn audit_sanitize_filename_and_extract_title_and_ellipsis_templates() {
        assert_eq!(sanitize_filename(".."), "Untitled");
        assert_eq!(sanitize_filename("."), "Untitled");
        assert_ne!(sanitize_filename("CON").to_ascii_uppercase(), "CON");
        assert_eq!(sanitize_filename("Hello\tWorld\x07"), "HelloWorld");
        assert!(sanitize_filename(&"a".repeat(300)).len() <= 200);

        assert_eq!(extract_title("#   \n# Real Title"), "Real Title");

        let root = PathBuf::from("/tmp/alderpad_vault");
        assert!(template_path_from_id(&root, "Notes...").is_ok());
    }

    #[test]
    fn audit_get_settings_path_does_not_create_missing_vault_dir() {
        let missing = std::env::temp_dir().join(format!(
            "alderpad_audit_unmounted_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let _ = get_settings_path(missing.to_str().unwrap());
        assert!(!missing.exists(), "get_settings_path must not mkdir unmounted vaults");
    }

    #[test]
    fn audit_is_blocked_asset_extension_and_same_fs_entry() {
        assert!(is_blocked_asset_extension(Path::new("payload.bat")));
        assert!(is_blocked_asset_extension(Path::new("run.COMMAND")));
        assert!(is_blocked_asset_extension(Path::new("evil.desktop")));
        assert!(!is_blocked_asset_extension(Path::new("diagram.png")));
        assert!(!is_blocked_asset_extension(Path::new("report.pdf")));

        let base = std::env::temp_dir().join(format!(
            "alderpad_audit_same_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&base).unwrap();
        let a = base.join("notes.md");
        let b = base.join("other.md");
        std::fs::write(&a, "a").unwrap();
        std::fs::write(&b, "b").unwrap();
        assert!(is_same_filesystem_entry(&a, &a));
        assert!(!is_same_filesystem_entry(&a, &b));
        assert!(validate_asset_source_file(&a).is_ok());

        #[cfg(unix)]
        {
            let link = base.join("sym.png");
            std::os::unix::fs::symlink(&a, &link).unwrap();
            assert!(
                validate_asset_source_file(&link).is_err(),
                "symlinks must not be copied to assets"
            );
        }
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn audit_iso_daily_note_keeps_date_filename_on_heading_edit() {
        assert!(is_iso_daily_note_id("Daily/2026-12-18"));
        assert!(is_iso_daily_note_id("daily/2026-01-05"));
        assert!(is_iso_daily_note_id("2026-12-18"));
        assert!(!is_iso_daily_note_id("Daily/Standup"));
        assert!(!is_iso_daily_note_id("Work/2026-12-18"));
        assert!(!is_iso_daily_note_id("Daily/2026-13-01"));
        assert!(!is_iso_daily_note_id("Daily/2026-12-18-extra"));

        let root = PathBuf::from("/tmp/alderpad_daily_pin_test");
        // Editing the H1 heading of an ISO daily note must keep its date ID (no duplicate on Today)
        let (final_id, _, old_id) = resolve_save_target_id(
            &root,
            Some("Daily/2026-12-18".to_string()),
            "Friday, Dec 18 — Sprint Review",
        )
        .unwrap();
        assert_eq!(final_id, "Daily/2026-12-18");
        assert!(old_id.is_none());

        // Normal notes still rename when their H1 heading changes
        let (normal_id, _, normal_old) = resolve_save_target_id(
            &root,
            Some("Work/Draft".to_string()),
            "Final Spec",
        )
        .unwrap();
        assert_eq!(normal_id, "Work/Final Spec");
        assert_eq!(normal_old.map(|(id, _)| id), Some("Work/Draft".to_string()));
    }
}
