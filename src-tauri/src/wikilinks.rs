use std::path::{Path, PathBuf};
use walkdir::WalkDir;

/// Result of rewriting wikilinks in a single markdown file.
pub struct UpdatedBacklinkFile {
    pub id: String,
    pub content: String,
    pub modified: i64,
    pub replacements: usize,
}

/// Rewrite `[[...]]` wikilinks in a markdown string when a note moves/renames from `old_id` to `new_id`.
///
/// - Skips fenced code blocks (``` / ~~~) and inline code spans (`...`).
/// - Preserves `#heading` anchors and `|Display Alias` suffixes verbatim.
/// - Rewrites explicit path links (`[[Work/Old]]` -> `[[Archive/New]]`) and bare leaf links
///   (`[[Old]]` -> `[[New]]`) when the note's leaf name changed.
pub fn rewrite_wikilinks_in_text(text: &str, old_id: &str, new_id: &str) -> (String, usize) {
    if old_id == new_id || old_id.trim().is_empty() || new_id.trim().is_empty() {
        return (text.to_string(), 0);
    }

    let old_leaf = old_id.rsplit('/').next().unwrap_or(old_id);
    let new_leaf = new_id.rsplit('/').next().unwrap_or(new_id);
    let leaf_changed = !old_leaf.eq_ignore_ascii_case(new_leaf) || old_leaf != new_leaf;

    let mut out = String::with_capacity(text.len());
    let mut total_replacements = 0usize;
    let mut in_fence = false;
    let mut fence_char: char = '`';
    let mut fence_len: usize = 0;

    for segment in text.split_inclusive('\n') {
        let trimmed_start = segment.trim_start();
        if !in_fence {
            if let Some((ch, len)) = parse_fence_opener(trimmed_start) {
                in_fence = true;
                fence_char = ch;
                fence_len = len;
                out.push_str(segment);
                continue;
            }
        } else {
            if is_fence_closer(trimmed_start, fence_char, fence_len) {
                in_fence = false;
            }
            out.push_str(segment);
            continue;
        }

        let (rewritten, count) =
            rewrite_line_wikilinks(segment, old_id, new_id, old_leaf, new_leaf, leaf_changed);
        out.push_str(&rewritten);
        total_replacements += count;
    }

    (out, total_replacements)
}

fn parse_fence_opener(trimmed: &str) -> Option<(char, usize)> {
    let first = trimmed.chars().next()?;
    if first != '`' && first != '~' {
        return None;
    }
    let count = trimmed.chars().take_while(|&c| c == first).count();
    if count >= 3 {
        Some((first, count))
    } else {
        None
    }
}

fn is_fence_closer(trimmed: &str, fence_char: char, min_len: usize) -> bool {
    let count = trimmed.chars().take_while(|&c| c == fence_char).count();
    if count < min_len {
        return false;
    }
    trimmed[count..].trim().is_empty()
}

fn rewrite_line_wikilinks(
    line: &str,
    old_id: &str,
    new_id: &str,
    old_leaf: &str,
    new_leaf: &str,
    leaf_changed: bool,
) -> (String, usize) {
    let bytes = line.as_bytes();
    let len = bytes.len();
    let mut i = 0usize;
    let mut out = String::with_capacity(len);
    let mut replacements = 0usize;

    while i < len {
        // Skip inline code spans (`...` or ``...``)
        if bytes[i] == b'`' {
            let start = i;
            let mut ticks = 0usize;
            while i < len && bytes[i] == b'`' {
                ticks += 1;
                i += 1;
            }
            // Find matching closing tick run
            let mut found_end = None;
            let mut j = i;
            while j < len {
                if bytes[j] == b'`' {
                    let run_start = j;
                    while j < len && bytes[j] == b'`' {
                        j += 1;
                    }
                    if j - run_start == ticks {
                        found_end = Some(j);
                        break;
                    }
                } else {
                    j += 1;
                }
            }
            if let Some(end) = found_end {
                out.push_str(&line[start..end]);
                i = end;
            } else {
                out.push_str(&line[start..i]);
            }
            continue;
        }

        // Check for [[...]]
        if i + 1 < len && bytes[i] == b'[' && bytes[i + 1] == b'[' {
            // Find closing ]] on the same line (not crossing another [[)
            if let Some(rel_close) = line[i + 2..].find("]]") {
                let inner_start = i + 2;
                let inner_end = inner_start + rel_close;
                let inner = &line[inner_start..inner_end];

                if !inner.contains('[') && !inner.contains('\n') && !inner.trim().is_empty() {
                    // Split target from optional #anchor or |alias
                    let split_pos = inner
                        .find(['#', '|'])
                        .unwrap_or(inner.len());
                    let raw_target = &inner[..split_pos];
                    let suffix = &inner[split_pos..];

                    let trimmed_target = raw_target.trim();
                    let had_md_ext = trimmed_target.to_lowercase().ends_with(".md");
                    let normalized = trimmed_target
                        .strip_suffix(".md")
                        .or_else(|| trimmed_target.strip_suffix(".MD"))
                        .unwrap_or(trimmed_target)
                        .replace('\\', "/");

                    let new_target: Option<String> = if normalized.eq_ignore_ascii_case(old_id)
                        && (normalized.contains('/') || !new_id.contains('/'))
                    {
                        Some(new_id.to_string())
                    } else if normalized.eq_ignore_ascii_case(old_id) && new_id.contains('/') {
                        // Root note moved into a folder while referenced by its bare ID
                        if leaf_changed {
                            Some(new_leaf.to_string())
                        } else {
                            None
                        }
                    } else if !normalized.contains('/')
                        && leaf_changed
                        && normalized.eq_ignore_ascii_case(old_leaf)
                    {
                        Some(new_leaf.to_string())
                    } else {
                        None
                    };

                    if let Some(mut replacement_target) = new_target {
                        if had_md_ext {
                            replacement_target.push_str(".md");
                        }
                        out.push_str("[[");
                        out.push_str(&replacement_target);
                        out.push_str(suffix);
                        out.push_str("]]");
                        replacements += 1;
                        i = inner_end + 2;
                        continue;
                    }
                }
            }
        }

        // Advance one UTF-8 char
        let ch = line[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }

    (out, replacements)
}

/// Scan all markdown notes in `notes_root` (excluding `new_id`, ignored dirs, and reserved dirs)
/// and rewrite any matching `[[wikilinks]]` from `old_id` to `new_id`.
pub fn rewrite_wikilinks_across_folder(
    notes_root: &Path,
    old_id: &str,
    new_id: &str,
    ignored_dirs: &[String],
) -> Vec<UpdatedBacklinkFile> {
    if old_id == new_id {
        return Vec::new();
    }

    let mut updated = Vec::new();

    for entry in WalkDir::new(notes_root)
        .follow_links(false)
        .into_iter()
        .filter_entry(|e| {
            if e.depth() == 0 {
                return true;
            }
            if e.file_type().is_dir() {
                let name = e.file_name().to_string_lossy();
                if name.starts_with('.')
                    || name.eq_ignore_ascii_case("assets")
                    || name.eq_ignore_ascii_case("templates")
                    || ignored_dirs.iter().any(|d| d == name.as_ref())
                {
                    return false;
                }
            }
            true
        })
        .flatten()
    {
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("md") {
            continue;
        }
        let Ok(rel) = path.strip_prefix(notes_root) else {
            continue;
        };
        let note_id = rel
            .with_extension("")
            .to_string_lossy()
            .replace('\\', "/");

        // Skip the renamed/moved note itself so we never trigger an external-edit conflict on it
        if note_id == new_id || note_id == old_id {
            continue;
        }

        let Ok(original) = std::fs::read_to_string(path) else {
            continue;
        };

        let (rewritten, count) = rewrite_wikilinks_in_text(&original, old_id, new_id);
        if count == 0 || rewritten == original {
            continue;
        }

        if std::fs::write(path, rewritten.as_bytes()).is_ok() {
            let modified = std::fs::metadata(path)
                .ok()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs() as i64)
                .unwrap_or(0);
            updated.push(UpdatedBacklinkFile {
                id: note_id,
                content: rewritten,
                modified,
                replacements: count,
            });
        }
    }

    updated
}

/// Format a collision-safe conflict backup path next to `original_path` when an external edit
/// is detected on disk.
pub fn build_conflict_backup_path(notes_root: &Path, existing_id: &str, timestamp: &str) -> (String, PathBuf) {
    let (prefix, leaf) = match existing_id.rfind('/') {
        Some(pos) => (Some(&existing_id[..pos]), &existing_id[pos + 1..]),
        None => (None, existing_id),
    };

    let base_leaf = format!("{} (Conflict {})", leaf, timestamp);
    let mut candidate_id = match prefix {
        Some(p) => format!("{}/{}", p, base_leaf),
        None => base_leaf.clone(),
    };
    let mut candidate_path = notes_root.join(format!("{}.md", candidate_id));
    let mut counter = 1usize;

    while candidate_path.exists() {
        candidate_id = match prefix {
            Some(p) => format!("{}/{}-{}", p, base_leaf, counter),
            None => format!("{}-{}", base_leaf, counter),
        };
        candidate_path = notes_root.join(format!("{}.md", candidate_id));
        counter += 1;
    }

    (candidate_id, candidate_path)
}

/// Atomically write bytes to `target` using a sibling temp file + rename.
/// Falls back to direct write only if rename fails on exotic network/SMB mounts.
pub fn write_file_atomic_sync(target: &Path, data: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};

    static TMP_COUNTER: AtomicU64 = AtomicU64::new(0);

    if let Some(parent) = target.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)?;
        }
    }

    let parent = match target.parent() {
        Some(p) if !p.as_os_str().is_empty() => p,
        _ => Path::new("."),
    };
    let file_name = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("note");
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);

    let (tmp_path, mut file) = loop {
        let seq = TMP_COUNTER.fetch_add(1, Ordering::Relaxed);
        let candidate = parent.join(format!(
            ".{}.alderpad-tmp-{}-{}-{}",
            file_name,
            std::process::id(),
            nanos,
            seq
        ));
        match std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&candidate)
        {
            Ok(f) => break (candidate, f),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        }
    };

    let write_res = (|| -> std::io::Result<()> {
        file.write_all(data)?;
        file.flush()?;
        // Best-effort fsync (some network mounts return EINVAL/EOPNOTSUPP)
        let _ = file.sync_all();
        Ok(())
    })();

    if let Err(e) = write_res {
        let _ = std::fs::remove_file(&tmp_path);
        return Err(e);
    }

    match std::fs::rename(&tmp_path, target) {
        Ok(()) => Ok(()),
        Err(_) => {
            // Fallback for filesystems where rename-over-existing fails (e.g. some SMB/kio-fuse mounts)
            let _ = std::fs::remove_file(&tmp_path);
            std::fs::write(target, data)
        }
    }
}

/// Async wrapper for `write_file_atomic_sync` on a blocking worker thread.
pub async fn write_file_atomic(target: PathBuf, data: Vec<u8>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || write_file_atomic_sync(&target, &data))
        .await
        .map_err(|e| format!("Atomic write task failed: {}", e))?
        .map_err(|e| e.to_string())
}

/// Check if `text` contains any wikilink pointing to `target_id` or `target_title`
/// (supporting `[[Title]]`, `[[Title|Alias]]`, `[[Title#Heading]]`, `[[Folder/Title]]`),
/// ignoring fenced code blocks and inline code spans. Returns the first matching line snippet.
pub fn find_backlink_snippet_in_text(
    text: &str,
    target_id: &str,
    target_title: &str,
) -> Option<String> {
    let target_leaf = target_id.rsplit('/').next().unwrap_or(target_id).trim();
    let target_title = target_title.trim();
    let target_id = target_id.trim();

    if target_id.is_empty() && target_title.is_empty() {
        return None;
    }

    let mut in_fence = false;
    let mut fence_char = '`';
    let mut fence_len = 0usize;

    for raw_line in text.lines() {
        let trimmed_start = raw_line.trim_start();
        if !in_fence {
            if let Some((ch, len)) = parse_fence_opener(trimmed_start) {
                in_fence = true;
                fence_char = ch;
                fence_len = len;
                continue;
            }
        } else {
            if is_fence_closer(trimmed_start, fence_char, fence_len) {
                in_fence = false;
            }
            continue;
        }

        if line_links_to_target(raw_line, target_id, target_leaf, target_title) {
            return Some(raw_line.trim().chars().take(140).collect());
        }
    }

    None
}

fn line_links_to_target(
    line: &str,
    target_id: &str,
    target_leaf: &str,
    target_title: &str,
) -> bool {
    let bytes = line.as_bytes();
    let len = bytes.len();
    let mut i = 0usize;

    while i < len {
        // Skip inline code spans
        if bytes[i] == b'`' {
            let mut ticks = 0usize;
            while i < len && bytes[i] == b'`' {
                ticks += 1;
                i += 1;
            }
            let mut j = i;
            let mut found = None;
            while j < len {
                if bytes[j] == b'`' {
                    let run_start = j;
                    while j < len && bytes[j] == b'`' {
                        j += 1;
                    }
                    if j - run_start == ticks {
                        found = Some(j);
                        break;
                    }
                } else {
                    j += 1;
                }
            }
            if let Some(end) = found {
                i = end;
            }
            continue;
        }

        if i + 1 < len && bytes[i] == b'[' && bytes[i + 1] == b'[' {
            if let Some(rel_close) = line[i + 2..].find("]]") {
                let inner_start = i + 2;
                let inner_end = inner_start + rel_close;
                let inner = &line[inner_start..inner_end];
                if !inner.contains('[') && !inner.trim().is_empty() {
                    let split_pos = inner.find(['#', '|']).unwrap_or(inner.len());
                    let raw_target = inner[..split_pos].trim();
                    let normalized = raw_target
                        .strip_suffix(".md")
                        .or_else(|| raw_target.strip_suffix(".MD"))
                        .unwrap_or(raw_target)
                        .replace('\\', "/");

                    let matches = (!target_id.is_empty() && normalized.eq_ignore_ascii_case(target_id))
                        || (!normalized.contains('/')
                            && ((!target_leaf.is_empty()
                                && normalized.eq_ignore_ascii_case(target_leaf))
                                || (!target_title.is_empty()
                                    && normalized.eq_ignore_ascii_case(target_title))));
                    if matches {
                        return true;
                    }
                    i = inner_end + 2;
                    continue;
                }
                if inner.contains('[') {
                    i += 2;
                    continue;
                }
                i = inner_end + 2;
                continue;
            }
        }

        let ch = line[i..].chars().next().unwrap();
        i += ch.len_utf8();
    }

    false
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnusedAsset {
    pub relative_path: String,
    pub name: String,
    pub size_bytes: u64,
}

/// Find files inside `{notes_root}/assets/` that are not referenced in any markdown file
/// (including `templates/` and `.trash/`, so restorable notes and templates never lose images).
pub fn find_unused_assets(notes_root: &Path) -> Vec<UnusedAsset> {
    let assets_dir = notes_root.join("assets");
    if !assets_dir.is_dir() {
        return Vec::new();
    }

    // 1. Collect all files inside assets/
    let mut candidates: Vec<(String, String, u64)> = Vec::new();
    for entry in WalkDir::new(&assets_dir)
        .follow_links(false)
        .into_iter()
        .flatten()
    {
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        let Ok(rel) = path.strip_prefix(notes_root) else {
            continue;
        };
        let rel_str = rel.to_string_lossy().replace('\\', "/");
        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or(&rel_str)
            .to_string();
        let size_bytes = entry.metadata().map(|m| m.len()).unwrap_or(0);
        candidates.push((rel_str, name, size_bytes));
    }

    if candidates.is_empty() {
        return Vec::new();
    }

    // 2. Scan all markdown files (including templates/ and .trash/ for safety) to see which assets are referenced
    let mut remaining: Vec<(String, String, u64, String, String)> = candidates
        .into_iter()
        .map(|(rel, name, size)| {
            let encoded = rel
                .split('/')
                .map(|seg| urlencoding::encode(seg).into_owned())
                .collect::<Vec<_>>()
                .join("/");
            let backslash = rel.replace('/', "\\");
            (rel, name, size, encoded, backslash)
        })
        .collect();

    for entry in WalkDir::new(notes_root)
        .follow_links(false)
        .into_iter()
        .filter_entry(|e| {
            if e.depth() == 0 {
                return true;
            }
            if e.file_type().is_dir() {
                let name = e.file_name().to_string_lossy();
                // Skip .git, node_modules, .alderpad, assets — keep .trash and templates for safety!
                if name == ".git" || name == "node_modules" || name == ".alderpad" || name == "assets" {
                    return false;
                }
            }
            true
        })
        .flatten()
    {
        if remaining.is_empty() {
            break;
        }
        if !entry.file_type().is_file() {
            continue;
        }
        let ext = entry
            .path()
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("");
        if !ext.eq_ignore_ascii_case("md") && !ext.eq_ignore_ascii_case("markdown") {
            continue;
        }
        let Ok(content) = std::fs::read_to_string(entry.path()) else {
            continue;
        };
        remaining.retain(|(rel, _name, _size, encoded, backslash)| {
            !content.contains(rel.as_str())
                && !content.contains(encoded.as_str())
                && !content.contains(backslash.as_str())
        });
    }

    let mut unused: Vec<UnusedAsset> = remaining
        .into_iter()
        .map(|(relative_path, name, size_bytes, _, _)| UnusedAsset {
            relative_path,
            name,
            size_bytes,
        })
        .collect();

    // Largest unused files first
    unused.sort_by(|a, b| b.size_bytes.cmp(&a.size_bytes).then_with(|| a.name.cmp(&b.name)));
    unused
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rewrites_bare_alias_and_heading_wikilinks_on_rename() {
        let input = "See [[Old Note]], [[Old Note|my alias]], and [[Old Note#Goals|goals]].";
        let (out, count) = rewrite_wikilinks_in_text(input, "Old Note", "New Note");
        assert_eq!(count, 3);
        assert_eq!(
            out,
            "See [[New Note]], [[New Note|my alias]], and [[New Note#Goals|goals]]."
        );
    }

    #[test]
    fn rewrites_folder_qualified_links_on_move_and_preserves_bare_links() {
        let input = "Full: [[Work/Plan]] and bare: [[Plan]].";
        let (out, count) = rewrite_wikilinks_in_text(input, "Work/Plan", "Archive/Plan");
        assert_eq!(count, 1);
        assert_eq!(out, "Full: [[Archive/Plan]] and bare: [[Plan]].");
    }

    #[test]
    fn rewrites_both_folder_and_bare_links_when_subfolder_note_renames() {
        let input = "Full: [[Work/Draft]] and bare: [[Draft|spec]].";
        let (out, count) = rewrite_wikilinks_in_text(input, "Work/Draft", "Work/Final Spec");
        assert_eq!(count, 2);
        assert_eq!(out, "Full: [[Work/Final Spec]] and bare: [[Final Spec|spec]].");
    }

    #[test]
    fn skips_fenced_and_inline_code_blocks() {
        let input = "Real [[Old]]\nInline `[[Old]]` here.\n```md\n[[Old]]\n```\nAfter [[Old]]\n";
        let (out, count) = rewrite_wikilinks_in_text(input, "Old", "New");
        assert_eq!(count, 2);
        assert_eq!(
            out,
            "Real [[New]]\nInline `[[Old]]` here.\n```md\n[[Old]]\n```\nAfter [[New]]\n"
        );
    }

    #[test]
    fn rewrites_across_real_folder_and_ignores_reserved_dirs() {
        let dir = std::env::temp_dir().join(format!(
            "alderpad_wikilinks_test_{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("Work")).unwrap();
        std::fs::create_dir_all(dir.join(".trash")).unwrap();
        std::fs::create_dir_all(dir.join("templates")).unwrap();

        std::fs::write(dir.join("Index.md"), "# Index\n\nLink to [[Old Plan]]\n").unwrap();
        std::fs::write(dir.join("Work/Sub.md"), "# Sub\n\nSee [[Old Plan#Scope]]\n").unwrap();
        std::fs::write(dir.join(".trash/Deleted.md"), "[[Old Plan]]").unwrap();
        std::fs::write(dir.join("templates/Daily.md"), "[[Old Plan]]").unwrap();
        std::fs::write(dir.join("New Plan.md"), "# New Plan\n\nSelf [[Old Plan]]").unwrap();

        let updated = rewrite_wikilinks_across_folder(
            &dir,
            "Old Plan",
            "New Plan",
            &[],
        );
        assert_eq!(updated.len(), 2);
        assert!(std::fs::read_to_string(dir.join("Index.md"))
            .unwrap()
            .contains("[[New Plan]]"));
        assert!(std::fs::read_to_string(dir.join("Work/Sub.md"))
            .unwrap()
            .contains("[[New Plan#Scope]]"));
        // Reserved dirs untouched
        assert_eq!(
            std::fs::read_to_string(dir.join(".trash/Deleted.md")).unwrap(),
            "[[Old Plan]]"
        );
        assert_eq!(
            std::fs::read_to_string(dir.join("templates/Daily.md")).unwrap(),
            "[[Old Plan]]"
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn builds_unique_conflict_backup_paths() {
        let dir = std::env::temp_dir().join(format!(
            "alderpad_conflict_test_{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("Work")).unwrap();

        let (id1, p1) = build_conflict_backup_path(&dir, "Work/Spec", "2026-12-12 17-00-00");
        assert_eq!(id1, "Work/Spec (Conflict 2026-12-12 17-00-00)");
        std::fs::write(&p1, "first").unwrap();

        let (id2, _p2) = build_conflict_backup_path(&dir, "Work/Spec", "2026-12-12 17-00-00");
        assert_eq!(id2, "Work/Spec (Conflict 2026-12-12 17-00-00)-1");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn write_file_atomic_replaces_content_without_leaving_temp_files() {
        let dir = std::env::temp_dir().join(format!(
            "alderpad_atomic_test_{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        let target = dir.join("Important.md");
        write_file_atomic_sync(&target, b"# Version 1").unwrap();
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "# Version 1");

        write_file_atomic_sync(&target, b"# Version 2\nUpdated body").unwrap();
        assert_eq!(
            std::fs::read_to_string(&target).unwrap(),
            "# Version 2\nUpdated body"
        );

        let entries: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(entries, vec!["Important.md"]);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn backlinks_match_aliases_headings_and_folder_paths_while_skipping_code() {
        let text = "In code `[[Target]]`\n```\n[[Target]]\n```\nReal link [[Target|my alias]] here.";
        let snippet = find_backlink_snippet_in_text(text, "Work/Target", "Target");
        assert_eq!(snippet.as_deref(), Some("Real link [[Target|my alias]] here."));

        let heading_text = "Jump to [[Target#Budget]] for numbers.";
        assert!(find_backlink_snippet_in_text(heading_text, "Work/Target", "Target").is_some());

        let folder_text = "See [[Work/Target]] for details.";
        assert!(find_backlink_snippet_in_text(folder_text, "Work/Target", "Target").is_some());

        let only_code = "Inline `[[Target]]` only";
        assert!(find_backlink_snippet_in_text(only_code, "Work/Target", "Target").is_none());
    }

    #[test]
    fn finds_unused_assets_while_preserving_trash_and_template_refs() {
        let dir = std::env::temp_dir().join(format!(
            "alderpad_assets_test_{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("assets")).unwrap();
        std::fs::create_dir_all(dir.join(".trash")).unwrap();
        std::fs::create_dir_all(dir.join("templates")).unwrap();

        std::fs::write(dir.join("assets/used.png"), b"1234").unwrap();
        std::fs::write(dir.join("assets/trashed-ref.png"), b"1234").unwrap();
        std::fs::write(dir.join("assets/template-ref.png"), b"1234").unwrap();
        std::fs::write(dir.join("assets/orphan.png"), b"1234567890").unwrap();

        std::fs::write(dir.join("Note.md"), "![img](assets/used.png)").unwrap();
        std::fs::write(dir.join(".trash/Old.md"), "![img](assets/trashed-ref.png)").unwrap();
        std::fs::write(dir.join("templates/Brief.md"), "![img](assets/template-ref.png)").unwrap();

        let unused = find_unused_assets(&dir);
        assert_eq!(unused.len(), 1);
        assert_eq!(unused[0].relative_path, "assets/orphan.png");
        assert_eq!(unused[0].size_bytes, 10);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn audit_find_unused_assets_recognizes_percent_encoded_and_backslash_refs() {
        let base = std::env::temp_dir().join(format!(
            "alderpad_audit_assets_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(base.join("assets")).unwrap();
        std::fs::write(base.join("assets/café.png"), b"123").unwrap();
        std::fs::write(base.join("assets/fig(1).png"), b"123").unwrap();
        std::fs::write(base.join("assets/win.png"), b"123").unwrap();
        std::fs::write(
            base.join("Note.md"),
            "![a](assets/caf%C3%A9.png)\n![b](assets/fig%281%29.png)\n![c](assets\\win.png)\n",
        )
        .unwrap();

        let unused = find_unused_assets(&base);
        assert!(
            unused.is_empty(),
            "referenced encoded/backslash assets must not be marked unused: {:?}",
            unused
        );
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn audit_backlink_snippet_handles_unmatched_double_bracket_prefix() {
        let hit = find_backlink_snippet_in_text("See [[outer [[Target]] here", "Target", "Target");
        assert!(
            hit.is_some(),
            "valid wikilink after unmatched [[ must still match backlinks"
        );
    }
}
