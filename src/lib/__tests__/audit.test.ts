import { describe, it, expect, vi } from "vitest";
import {
  cleanTitle,
  formatCompactAge,
  getSafeExternalUrl,
  isAllowedUrlScheme,
  isSafeRelativeAssetPath,
  joinNotePath,
  normalizeUrl,
} from "../utils";
import { findInlineTagsInText } from "../../components/editor/TagHighlight";
import { matchCalloutBlock } from "../../components/editor/Callout";
import {
  buildFolderTree,
  getVisibleItems,
  sortNotesByOrder,
} from "../folderTree";
import { parseWikilink, replaceNoteHeading } from "../wikilinks";
import {
  findShortcutConflict,
  matchesShortcut,
  recordShortcutFromEvent,
} from "../shortcuts";
import { plainTextFromMarkdown } from "../plainText";
import { getTemplatePreview } from "../templates";
import { parseChangelog } from "../changelog";
import { createSaveQueue } from "../saveQueue";
import type { NoteMetadata } from "../../types/note";

describe("Audit RED/GREEN regression tests", () => {
  it("A1: getVisibleItems tags pinned entries distinctly from expanded folder entries", () => {
    const notes: NoteMetadata[] = [
      { id: "Work/Spec", title: "Spec", preview: "", modified: 2 },
      { id: "Work/Other", title: "Other", preview: "", modified: 1 },
    ];
    const pinnedIds = new Set(["Work/Spec"]);
    const tree = buildFolderTree(notes, pinnedIds);
    const items = getVisibleItems(tree, [notes[0]], pinnedIds, new Set());
    const pinnedItem = items[0];
    const folderCopy = items[2];
    expect(pinnedItem).toMatchObject({ type: "note", id: "Work/Spec", pinned: true });
    expect(folderCopy).toMatchObject({ type: "note", id: "Work/Spec" });
    expect("pinned" in folderCopy && folderCopy.pinned).toBeFalsy();
  });

  it("A2/A15: replaceNoteHeading handles empty YAML frontmatter and indented ATX H1", () => {
    expect(replaceNoteHeading("---\n---\n# Old", "New")).toBe("---\n---\n# New");
    expect(replaceNoteHeading("---\n---\n# Old\n\n---\n\nBody", "New")).toBe(
      "---\n---\n# New\n\n---\n\nBody",
    );
    expect(replaceNoteHeading("  # Old\nBody", "New")).toBe("# New\nBody");
  });

  it("A4: cleanTitle preserves snake_case and inline code underscores", () => {
    expect(cleanTitle("api_v2_spec")).toBe("api_v2_spec");
    expect(cleanTitle("2026_12_18_standup")).toBe("2026_12_18_standup");
    expect(cleanTitle("`my_var_name`")).toBe("my_var_name");
    expect(cleanTitle("`__init__`")).toBe("__init__");
  });

  it("A5: formatCompactAge never returns 0y for 360-364 days", () => {
    const nowMs = 1_700_000_000_000;
    const nowSec = Math.floor(nowMs / 1000);
    for (const days of [360, 361, 364]) {
      const label = formatCompactAge(nowSec - days * 86400, nowMs);
      expect(label).not.toBe("0y");
      expect(label).toBe("11mo");
    }
    expect(formatCompactAge(nowSec - 365 * 86400, nowMs)).toBe("1y");
  });

  it("A6: joinNotePath normalizes forward slashes in Windows drive paths", () => {
    expect(joinNotePath("C:/Users/sam/Notes", "Work/Spec")).toBe(
      "C:\\Users\\sam\\Notes\\Work\\Spec.md",
    );
  });

  it("A7: parseWikilink strips backslash escape before pipe in markdown tables", () => {
    const a = parseWikilink("Note\\|Alias");
    expect(a.target).toBe("Note");
    expect(a.alias).toBe("Alias");

    const b = parseWikilink("Note#Sec\\|Alias");
    expect(b.target).toBe("Note");
    expect(b.heading).toBe("Sec");
    expect(b.alias).toBe("Alias");
  });

  it("A8/A9/A17: shortcuts respect explicit Shift on =/-, normalize conflicts, and ignore AltGraph/Process", () => {
    const ctrlEq = {
      key: "=",
      code: "Equal",
      ctrlKey: true,
      metaKey: false,
      altKey: false,
      shiftKey: false,
    } as KeyboardEvent;
    expect(matchesShortcut(ctrlEq, "Mod+Shift+=", false)).toBe(false);

    expect(findShortcutConflict("newNote", "Shift+Mod+F")).toBe("searchNotes");
    expect(findShortcutConflict("searchNotes", " Mod+N ")).toBe("newNote");

    const altGr = {
      key: "AltGraph",
      code: "AltRight",
      ctrlKey: true,
      metaKey: false,
      altKey: true,
      shiftKey: false,
    } as KeyboardEvent;
    expect(recordShortcutFromEvent(altGr, false)).toBeNull();

    const imeProcess = {
      key: "Process",
      code: "KeyA",
      ctrlKey: true,
      metaKey: false,
      altKey: false,
      shiftKey: false,
    } as KeyboardEvent;
    expect(recordShortcutFromEvent(imeProcess, false)).toBeNull();
  });

  it("A10: plainTextFromMarkdown tracks fence char/len, preserves inline code chars, and strips ___ HR", () => {
    expect(plainTextFromMarkdown("```md\n~~~\n```\n\n# **After**")).toBe(
      "~~~\n\nAfter",
    );
    expect(plainTextFromMarkdown("Use `int *a, *b;` and `**x**`")).toBe(
      "Use int *a, *b; and **x**",
    );
    expect(plainTextFromMarkdown("___")).toBe("");
  });

  it("A11: getTemplatePreview skips leading frontmatter and horizontal rules", () => {
    expect(
      getTemplatePreview("---\ntags: [daily]\n---\n\n# Daily\nAgenda"),
    ).toBe("Agenda");
    expect(getTemplatePreview("# Title\n\n---\n\nBody")).toBe("Body");
  });

  it("A13/A16: sortNotesByOrder falls back when created === 0 and buildFolderTree skips empty folder segments", () => {
    const sorted = sortNotesByOrder(
      [
        { id: "old", title: "Old", preview: "", modified: 100, created: 100 },
        { id: "nas", title: "NAS", preview: "", modified: 500, created: 0 },
      ],
      undefined,
      "created",
    );
    expect(sorted.map((n) => n.id)).toEqual(["nas", "old"]);

    const tree = buildFolderTree([], new Set(), ["", "Work/"]);
    expect(tree.folders.map((f) => f.path)).toEqual(["Work"]);
    expect(tree.folders[0].children).toEqual([]);
  });

  it("A14: parseChangelog supports linked versions, YANKED tags, and ignores EOF link defs", () => {
    const linked = parseChangelog(
      "## [0.2.0](https://example.com) - 2026-12-18\n- Good",
    );
    expect(linked).toHaveLength(1);
    expect(linked[0].version).toBe("0.2.0");

    const yanked = parseChangelog(
      "## [0.2.0] - 2026-12-18 [YANKED]\n- Bad\n\n## [0.1.0] - 2026-12-17\n- Good\n\n[0.1.0]: https://example.com",
    );
    expect(yanked).toHaveLength(2);
    expect(yanked[1].body).toBe("- Good");
  });

  it("A3/A19: normalizeUrl, getSafeExternalUrl, and isSafeRelativeAssetPath protect anchors, assets, and schemes", () => {
    expect(normalizeUrl("#overview")).toBe("#overview");
    expect(normalizeUrl("assets/report.pdf")).toBe("assets/report.pdf");
    expect(normalizeUrl("//example.com/path")).toBe("https://example.com/path");
    expect(normalizeUrl("example.com")).toBe("https://example.com");

    expect(getSafeExternalUrl("https://example.com\nfoo")).toBeNull();
    expect(getSafeExternalUrl("java\tscript:alert(1)")).toBeNull();
    expect(isAllowedUrlScheme("javascript:alert(1)")).toBe(false);
    expect(isAllowedUrlScheme("https://example.com")).toBe(true);
    expect(isAllowedUrlScheme("mailto:hi@example.com")).toBe(true);

    expect(isSafeRelativeAssetPath("assets/pic.png")).toBe(true);
    expect(isSafeRelativeAssetPath("../../secret.png")).toBe(false);
    expect(isSafeRelativeAssetPath("assets/..%2Fsecret.png")).toBe(false);
    expect(isSafeRelativeAssetPath("\\\\server\\share\\a.png")).toBe(false);
  });

  it("TagHighlight parity: findInlineTagsInText skips mid-word runs, blocked masks, hex colors, and //", () => {
    expect(findInlineTagsInText("foo#bar").map((m) => m.tag)).toEqual([]);
    expect(
      findInlineTagsInText("Color #a1b #ff8800 and #tag- and #a//b and #work/q1").map(
        (m) => m.tag,
      ),
    ).toEqual(["tag", "work/q1"]);

    const text = "See #code and #live";
    const mask = new Uint8Array(text.length);
    for (let i = 4; i < 9; i++) mask[i] = 1;
    expect(findInlineTagsInText(text, mask).map((m) => m.tag)).toEqual(["live"]);
  });

  it("Callout: matchCalloutBlock handles lowercase and Windows CRLF", () => {
    const res = matchCalloutBlock("> [!note]\r\n> Line 1\r\n> Line 2\r\n");
    expect(res).toEqual({
      raw: "> [!note]\r\n> Line 1\r\n> Line 2\r\n",
      variant: "note",
      body: "Line 1\nLine 2",
    });
  });

  it("B1: patchSettings serializes concurrent read-modify-write updates", async () => {
    let store: Record<string, unknown> = { noteSortOrder: "title" };
    vi.doMock("@tauri-apps/api/core", () => ({
      invoke: async (cmd: string, args?: { newSettings?: Record<string, unknown> }) => {
        if (cmd === "get_settings") {
          await new Promise((r) => setTimeout(r, 10));
          return { ...store };
        }
        if (cmd === "update_settings" && args?.newSettings) {
          await new Promise((r) => setTimeout(r, 10));
          store = { ...args.newSettings };
        }
        return undefined;
      },
    }));
    const { patchSettings } = await import("../../services/notes");
    await Promise.all([
      patchSettings((s) => ({ ...s, noteSortOrder: "custom" })),
      patchSettings((s) => ({ ...s, spellCheck: false })),
    ]);
    expect(store).toEqual({ noteSortOrder: "custom", spellCheck: false });
    vi.doUnmock("@tauri-apps/api/core");
  });

  it("A12: duplicateNote does not rewrite # comments inside frontmatter or fenced code blocks", async () => {
    let savedContent = "";
    const originalContent =
      "---\n# yaml comment\ntags: [a]\n---\n\n```bash\n# install step\necho hi\n```\n";
    vi.resetModules();
    vi.doMock("@tauri-apps/api/core", () => ({
      invoke: async (cmd: string, args?: Record<string, unknown>) => {
        if (cmd === "read_note") {
          return {
            id: "script",
            title: "script",
            content: originalContent,
            path: "/vault/script.md",
            modified: 100,
          };
        }
        if (cmd === "create_note") {
          return {
            id: "Untitled",
            title: "Untitled",
            content: "# Untitled\n\n",
            path: "/vault/Untitled.md",
            modified: 101,
          };
        }
        if (cmd === "save_note") {
          savedContent = String(args?.content ?? "");
          return {
            id: "script-copy",
            title: "script",
            content: savedContent,
            path: "/vault/script-copy.md",
            modified: 102,
          };
        }
        return undefined;
      },
    }));
    const { duplicateNote } = await import("../../services/notes");
    await duplicateNote("script");
    expect(savedContent).not.toContain("# yaml comment (Copy)");
    expect(savedContent).not.toContain("# install step (Copy)");
    vi.doUnmock("@tauri-apps/api/core");
  });

  it("saveQueue serializes overlapping saves and follows renames with fresh mtime", async () => {
    const queue = createSaveQueue();
    const events: string[] = [];
    let currentMtime = 1000;

    const save1 = queue.enqueue("Work/Draft", async (resolvedId) => {
      events.push(`start1:${resolvedId}@${currentMtime}`);
      await new Promise((r) => setTimeout(r, 25));
      currentMtime = 1002;
      events.push(`end1:Work/Final@${currentMtime}`);
      return { result: "Work/Final", nextId: "Work/Final" };
    });

    const save2 = queue.enqueue("Work/Draft", async (resolvedId) => {
      events.push(`start2:${resolvedId}@${currentMtime}`);
      await new Promise((r) => setTimeout(r, 5));
      currentMtime = 1003;
      events.push(`end2:${resolvedId}@${currentMtime}`);
      return { result: resolvedId, nextId: resolvedId };
    });

    const [r1, r2] = await Promise.all([save1, save2]);
    expect(r1).toBe("Work/Final");
    expect(r2).toBe("Work/Final");
    expect(events).toEqual([
      "start1:Work/Draft@1000",
      "end1:Work/Final@1002",
      "start2:Work/Final@1002",
      "end2:Work/Final@1003",
    ]);
  });
});
