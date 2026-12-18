use anyhow::Result;
use std::collections::HashMap;
use std::path::Path;
use std::sync::RwLock;
use walkdir::WalkDir;

use crate::{
    extract_tags, extract_title, generate_preview, id_from_abs_path, is_visible_notes_entry,
    strip_frontmatter, strip_markdown, SearchResult,
};

struct IndexedDoc {
    id: String,
    id_lower: String,
    title: String,
    title_lower: String,
    content: String,
    content_lower: String,
    tags: Vec<String>,
    modified: i64,
}

impl IndexedDoc {
    fn new(id: &str, title: &str, content: &str, modified: i64) -> Self {
        Self {
            id: id.to_string(),
            id_lower: id.to_lowercase(),
            title: title.to_string(),
            title_lower: title.to_lowercase(),
            content: content.to_string(),
            content_lower: content.to_lowercase(),
            tags: extract_tags(content),
            modified,
        }
    }
}

/// Lightweight, zero-dependency in-memory search index for personal note vaults.
/// Replaces Tantivy (which reserved a 50MB writer buffer + on-disk index cache)
/// while adding true substring/partial-word matching and contextual snippets.
pub struct SearchIndex {
    docs: RwLock<HashMap<String, IndexedDoc>>,
}

impl SearchIndex {
    pub fn new() -> Self {
        Self {
            docs: RwLock::new(HashMap::new()),
        }
    }

    pub fn index_note(&self, id: &str, title: &str, content: &str, modified: i64) -> Result<()> {
        let mut docs = self.docs.write().expect("search index write lock");
        docs.insert(
            id.to_string(),
            IndexedDoc::new(id, title, content, modified),
        );
        Ok(())
    }

    pub fn delete_note(&self, id: &str) -> Result<()> {
        let mut docs = self.docs.write().expect("search index write lock");
        docs.remove(id);
        Ok(())
    }

    #[allow(dead_code)]
    pub fn search(&self, query_str: &str, limit: usize) -> Result<Vec<SearchResult>> {
        self.search_with_tag(query_str, None, limit)
    }

    pub fn search_with_tag(
        &self,
        query_str: &str,
        tag_filter: Option<&str>,
        limit: usize,
    ) -> Result<Vec<SearchResult>> {
        let trimmed = query_str.trim();
        if trimmed.is_empty() || limit == 0 {
            return Ok(Vec::new());
        }

        let query_lower = trimmed.to_lowercase();
        let terms: Vec<&str> = query_lower.split_whitespace().collect();
        if terms.is_empty() {
            return Ok(Vec::new());
        }

        let docs = self.docs.read().expect("search index read lock");
        let mut scored: Vec<(&IndexedDoc, f32)> = Vec::new();

        for doc in docs.values() {
            if let Some(tag) = tag_filter {
                if !doc.tags.iter().any(|t| t == tag) {
                    continue;
                }
            }
            if let Some(score) = score_doc(doc, &query_lower, &terms) {
                scored.push((doc, score));
            }
        }

        scored.sort_by(|a, b| {
            b.1.partial_cmp(&a.1)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| b.0.modified.cmp(&a.0.modified))
        });
        scored.truncate(limit);

        let results = scored
            .into_iter()
            .map(|(doc, score)| SearchResult {
                id: doc.id.clone(),
                title: doc.title.clone(),
                preview: build_snippet(&doc.content, &terms),
                modified: doc.modified,
                score,
            })
            .collect();

        Ok(results)
    }

    pub fn rebuild_index(&self, notes_folder: &Path, ignored_dirs: &[String]) -> Result<()> {
        let mut rebuilt = HashMap::new();

        if notes_folder.exists() {
            for entry in WalkDir::new(notes_folder)
                .max_depth(10)
                .into_iter()
                .filter_entry(|e| is_visible_notes_entry(e, ignored_dirs))
                .flatten()
            {
                let file_path = entry.path();
                if !entry.file_type().is_file() {
                    continue;
                }
                if let Some(id) = id_from_abs_path(notes_folder, file_path, ignored_dirs) {
                    if let Ok(content) = std::fs::read_to_string(file_path) {
                        let modified = entry
                            .metadata()
                            .ok()
                            .and_then(|m| m.modified().ok())
                            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                            .map(|d| d.as_secs() as i64)
                            .unwrap_or(0);

                        let title = extract_title(&content);
                        rebuilt.insert(id.clone(), IndexedDoc::new(&id, &title, &content, modified));
                    }
                }
            }
        }

        let mut docs = self.docs.write().expect("search index write lock");
        *docs = rebuilt;
        Ok(())
    }
}

fn has_word_prefix(haystack: &str, needle: &str) -> bool {
    if haystack.starts_with(needle) {
        return true;
    }
    haystack
        .split(|c: char| !c.is_alphanumeric())
        .any(|word| word.starts_with(needle))
}

fn score_doc(doc: &IndexedDoc, query_lower: &str, terms: &[&str]) -> Option<f32> {
    // Every term must match somewhere in title, path/id, or body (AND semantics).
    for term in terms {
        if !doc.title_lower.contains(term)
            && !doc.id_lower.contains(term)
            && !doc.content_lower.contains(term)
        {
            return None;
        }
    }

    let mut score: f32 = 0.0;

    // Whole-query phrase boosts
    if doc.title_lower == query_lower {
        score += 120.0;
    } else if doc.title_lower.starts_with(query_lower) {
        score += 80.0;
    } else if doc.title_lower.contains(query_lower) {
        score += 55.0;
    }

    if doc.id_lower.contains(query_lower) {
        score += 25.0;
    }

    if terms.len() > 1 && doc.content_lower.contains(query_lower) {
        score += 25.0;
    }

    // Per-term scoring
    for term in terms {
        if doc.title_lower.contains(term) {
            score += 20.0;
            if has_word_prefix(&doc.title_lower, term) {
                score += 8.0;
            }
        }
        if doc.id_lower.contains(term) {
            score += 10.0;
        }
        if doc.content_lower.contains(term) {
            let count = doc.content_lower.matches(term).take(6).count() as f32;
            score += 6.0 + count * 1.5;
        }
    }

    Some(score)
}

fn build_snippet(content: &str, terms: &[&str]) -> String {
    let body = strip_frontmatter(content);
    let mut skipped_title = false;
    for line in body.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if !skipped_title {
            skipped_title = true;
            if trimmed.starts_with("# ") {
                continue;
            }
        }
        let lower = trimmed.to_lowercase();
        if terms.iter().any(|t| lower.contains(t)) {
            let stripped = strip_markdown(trimmed);
            if !stripped.is_empty() {
                let chars: Vec<char> = stripped.chars().collect();
                const WINDOW: usize = 100;
                if chars.len() <= WINDOW {
                    return stripped;
                }
                // Center the snippet around the first matching term (char-indexed)
                let stripped_lower = stripped.to_lowercase();
                let match_byte = terms
                    .iter()
                    .filter_map(|t| stripped_lower.find(t))
                    .min()
                    .unwrap_or(0);
                let match_char = stripped_lower[..match_byte].chars().count();
                let start = match_char.saturating_sub(30);
                let end = (start + WINDOW).min(chars.len());
                let slice: String = chars[start..end].iter().collect();
                if start > 0 {
                    return format!("…{}", slice.trim_start());
                }
                return slice;
            }
        }
    }
    generate_preview(content)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_substrings_and_ranks_title_above_body() {
        let idx = SearchIndex::new();
        idx.index_note(
            "body-hit",
            "Weekly Sync",
            "# Weekly Sync\n\nDiscussed the alderpad release plan today.",
            100,
        )
        .unwrap();
        idx.index_note(
            "title-hit",
            "AlderPad Architecture",
            "# AlderPad Architecture\n\nNotes on lightweight storage.",
            90,
        )
        .unwrap();

        let results = idx.search("alder", 10).unwrap();
        assert_eq!(results.len(), 2);
        assert_eq!(results[0].id, "title-hit");
        assert_eq!(results[1].id, "body-hit");
        assert!(results[1].preview.contains("alderpad release plan"));
    }

    #[test]
    fn enforces_multi_term_and_across_title_path_and_body() {
        let idx = SearchIndex::new();
        idx.index_note(
            "work/q4-roadmap",
            "Q4 Roadmap",
            "# Q4 Roadmap\n\nShip offline search and daily notes.",
            200,
        )
        .unwrap();
        idx.index_note(
            "personal/groceries",
            "Groceries",
            "# Groceries\n\nMilk and apples.",
            210,
        )
        .unwrap();

        let hits = idx.search("work daily", 10).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].id, "work/q4-roadmap");

        let misses = idx.search("work groceries", 10).unwrap();
        assert!(misses.is_empty());
    }

    #[test]
    fn supports_update_and_delete() {
        let idx = SearchIndex::new();
        idx.index_note("note-1", "Draft", "# Draft\n\nAlpha content", 10)
            .unwrap();
        assert_eq!(idx.search("alpha", 10).unwrap().len(), 1);

        idx.index_note("note-1", "Final", "# Final\n\nBeta content", 20)
            .unwrap();
        assert!(idx.search("alpha", 10).unwrap().is_empty());
        assert_eq!(idx.search("beta", 10).unwrap().len(), 1);

        idx.delete_note("note-1").unwrap();
        assert!(idx.search("beta", 10).unwrap().is_empty());
    }

    #[test]
    fn rebuild_index_skips_excluded_and_ignored_dirs() {
        let tmp = std::env::temp_dir().join(format!(
            "alderpad_search_test_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(tmp.join("work")).unwrap();
        std::fs::create_dir_all(tmp.join(".trash")).unwrap();
        std::fs::create_dir_all(tmp.join("templates")).unwrap();
        std::fs::create_dir_all(tmp.join("node_modules")).unwrap();

        std::fs::write(tmp.join("work/plan.md"), "# Plan\n\nUniqueNeedle").unwrap();
        std::fs::write(tmp.join(".trash/old.md"), "# Old\n\nUniqueNeedle").unwrap();
        std::fs::write(tmp.join("templates/t.md"), "# Tpl\n\nUniqueNeedle").unwrap();
        std::fs::write(tmp.join("node_modules/pkg.md"), "# Pkg\n\nUniqueNeedle").unwrap();

        let idx = SearchIndex::new();
        let ignored = vec!["node_modules".to_string()];
        idx.rebuild_index(&tmp, &ignored).unwrap();

        let results = idx.search("uniqueneedle", 10).unwrap();
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].id, "work/plan");

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn handles_empty_query_and_zero_limit() {
        let idx = SearchIndex::new();
        idx.index_note("a", "A", "# A\n\nHello", 1).unwrap();
        assert!(idx.search("   ", 10).unwrap().is_empty());
        assert!(idx.search("hello", 0).unwrap().is_empty());
    }

    #[test]
    fn audit_build_snippet_includes_late_match_in_long_paragraph() {
        let padding = "lorem ipsum ".repeat(20); // > 200 chars
        let content = format!("# Note\n\n{}targetneedle at end", padding);
        let snippet = build_snippet(&content, &["targetneedle"]);
        assert!(
            snippet.contains("targetneedle"),
            "snippet must center around late match, got: {:?}",
            snippet
        );
    }

    #[test]
    fn audit_rebuild_index_skips_symlinked_files() {
        #[cfg(unix)]
        {
            let tmp = std::env::temp_dir().join(format!(
                "alderpad_search_sym_{}",
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
            let vault = tmp.join("vault");
            std::fs::create_dir_all(&vault).unwrap();
            let outside = tmp.join("outside.md");
            std::fs::write(&outside, "# Secret\n\nSymlinkLeakToken").unwrap();
            std::os::unix::fs::symlink(&outside, vault.join("leak.md")).unwrap();

            let idx = SearchIndex::new();
            idx.rebuild_index(&vault, &[]).unwrap();
            assert!(
                idx.search("symlinkleaktoken", 10).unwrap().is_empty(),
                "symlinked file must not be indexed"
            );
            let _ = std::fs::remove_dir_all(&tmp);
        }
    }

    #[test]
    fn audit_search_with_tag_finds_tagged_note_beyond_top_20_global_hits() {
        let idx = SearchIndex::new();
        for i in 0..25 {
            idx.index_note(
                &format!("untagged-{}", i),
                "Roadmap",
                "# Roadmap\n\nRoadmap details",
                1000 + i,
            )
            .unwrap();
        }
        idx.index_note(
            "tagged-deep",
            "Side Note",
            "# Side Note\n\nMentions roadmap once #work",
            1,
        )
        .unwrap();

        let hits = idx.search_with_tag("roadmap", Some("work"), 20).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].id, "tagged-deep");
    }
}
