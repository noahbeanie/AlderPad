import { describe, it, expect } from "vitest";
import { cleanTitle, slugifyHeading, formatCompactAge } from "../utils";
import { plainTextFromMarkdown } from "../plainText";
import {
  formatToday,
  formatTomorrow,
  formatYesterday,
  formatDateTimeStamp,
  renderTemplateContent,
} from "../templates";
import {
  scoreSlashCommand,
  type SlashCommandItem,
} from "../../components/editor/SlashCommand";
import {
  formatShortcutLabel,
  formatShortcutParts,
  matchesShortcut,
  recordShortcutFromEvent,
  findShortcutConflict,
  resolveShortcut,
} from "../shortcuts";
import {
  computeCheckedMoveTargetIndex,
  computeTaskReorderTransaction,
} from "../../components/editor/SortableTaskItem";
import { parseChangelog } from "../changelog";
import {
  parseWikilink,
  resolveWikilink,
  replaceNoteHeading,
} from "../wikilinks";
import { sortNotesByOrder } from "../folderTree";
import type { NoteMetadata } from "../../types/note";

describe("cleanTitle", () => {
  it("strips markdown syntax and invisible whitespace", () => {
    expect(cleanTitle("# **Project** *Alpha*")).toBe("Project Alpha");
    expect(cleanTitle("See [Docs](https://example.com) and `code`")).toBe(
      "See Docs and code",
    );
    expect(cleanTitle("![alt](assets/img.png) Photo")).toBe("alt Photo");
    expect(cleanTitle("  \u00A0\u200B  ")).toBe("Untitled");
    expect(cleanTitle(undefined)).toBe("Untitled");
  });
});

describe("slugifyHeading", () => {
  it("generates GitHub-style heading anchors", () => {
    expect(slugifyHeading("Project Goals & Scope!")).toBe("project-goals-scope");
    expect(slugifyHeading("  2026-12-12  —  Standup  ")).toBe(
      "2026-12-12-standup",
    );
    expect(slugifyHeading("Café Notes")).toBe("café-notes");
  });
});

describe("plainTextFromMarkdown", () => {
  it("converts rich markdown to readable plain text", () => {
    const md = [
      "# Heading",
      "",
      "- **Bold** and *italic* with [link](https://example.com)",
      "> Quoted text",
      "```ts",
      "const x = 1;",
      "```",
    ].join("\n");

    const plain = plainTextFromMarkdown(md);
    expect(plain).toContain("Heading");
    expect(plain).toContain("Bold and italic with link");
    expect(plain).toContain("Quoted text");
    expect(plain).toContain("const x = 1;");
    expect(plain).not.toContain("**");
    expect(plain).not.toContain("```");
  });
});

describe("date helpers & template rendering", () => {
  it("formats ISO dates and expands template tokens", () => {
    expect(formatToday()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(formatTomorrow()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(formatYesterday()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(formatTomorrow()).not.toBe(formatToday());
    expect(formatYesterday()).not.toBe(formatToday());
    expect(formatDateTimeStamp()).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);

    const rendered = renderTemplateContent("# Log {{date}} at {{time}}");
    expect(rendered).toContain(formatToday());
    expect(rendered).not.toContain("{{date}}");
    expect(rendered).not.toContain("{{time}}");
  });
});

describe("scoreSlashCommand", () => {
  const makeItem = (
    title: string,
    description: string,
    aliases: string[],
  ): SlashCommandItem => ({
    title,
    description,
    category: "Basic",
    icon: null,
    aliases,
    command: () => {},
  });

  it("ranks exact alias/title matches ahead of description substrings", () => {
    const textItem = makeItem("Text", "Plain body paragraph", ["paragraph"]);
    const toggleItem = makeItem("Toggle List", "Collapsible section for details", [
      "toggle",
    ]);
    const h1Item = makeItem("Heading 1", "Large section heading", ["h1"]);
    const tocItem = makeItem("Table of Contents", "Insert outline", ["toc"]);

    // Short 2-char code shouldn't match unrelated descriptions like "plAIn" or "detAIls"
    expect(scoreSlashCommand(textItem, "ai")).toBe(-1);
    expect(scoreSlashCommand(toggleItem, "ai")).toBe(-1);

    // Exact alias matches score 0 (highest)
    expect(scoreSlashCommand(h1Item, "h1")).toBe(0);
    expect(scoreSlashCommand(tocItem, "toc")).toBe(0);

    // Title starts-with beats alias starts-with beats description fallback
    expect(scoreSlashCommand(tocItem, "table")).toBe(1);
    expect(scoreSlashCommand(toggleItem, "tog")).toBe(1);
    expect(scoreSlashCommand(toggleItem, "details")).toBe(5);
  });
});

describe("customizable cross-platform shortcuts", () => {
  it("formats Mod as ⌘ on macOS and Ctrl on Windows/Linux", () => {
    expect(formatShortcutLabel("Mod+Shift+F", false)).toBe("Ctrl+Shift+F");
    expect(formatShortcutLabel("Mod+Shift+F", true)).toBe("⌘⇧F");
    expect(formatShortcutParts("Mod+Space", false)).toEqual(["Ctrl", "Space"]);
    expect(formatShortcutParts("Mod+Space", true)).toEqual(["⌘", "Space"]);
    expect(formatShortcutLabel("Mod+Space", true)).toBe("⌘ Space");
  });

  it("matches KeyboardEvents on both macOS and Windows/Linux", () => {
    const ctrlSpace = {
      key: " ",
      code: "Space",
      ctrlKey: true,
      metaKey: false,
      altKey: false,
      shiftKey: false,
    } as KeyboardEvent;

    const cmdSpace = {
      key: " ",
      code: "Space",
      ctrlKey: false,
      metaKey: true,
      altKey: false,
      shiftKey: false,
    } as KeyboardEvent;

    expect(matchesShortcut(ctrlSpace, "Mod+Space", false)).toBe(true);
    expect(matchesShortcut(ctrlSpace, "Mod+Space", true)).toBe(false);
    expect(matchesShortcut(cmdSpace, "Mod+Space", true)).toBe(true);
    expect(recordShortcutFromEvent(ctrlSpace, false)).toBe("Mod+Space");
    expect(recordShortcutFromEvent(cmdSpace, true)).toBe("Mod+Space");
  });

  it("resolves custom overrides and detects shortcut conflicts", () => {
    const custom = { searchNotes: "Mod+Space" };
    expect(resolveShortcut("searchNotes", custom)).toBe("Mod+Space");
    expect(resolveShortcut("newNote", custom)).toBe("Mod+N");
    expect(findShortcutConflict("commandPalette", "Mod+Space", custom)).toBe(
      "searchNotes",
    );
    expect(findShortcutConflict("searchNotes", "Mod+Space", custom)).toBeNull();
  });
});

describe("formatCompactAge", () => {
  it("formats relative timestamps concisely", () => {
    const nowMs = 1_700_000_000_000;
    const nowSec = Math.floor(nowMs / 1000);
    expect(formatCompactAge(nowSec - 15, nowMs)).toBe("now");
    expect(formatCompactAge(nowSec - 120, nowMs)).toBe("2m");
    expect(formatCompactAge(nowSec - 3 * 3600, nowMs)).toBe("3h");
    expect(formatCompactAge(nowSec - 6 * 86400, nowMs)).toBe("6d");
    expect(formatCompactAge(nowSec - 65 * 86400, nowMs)).toBe("2mo");
    expect(formatCompactAge(nowSec - 400 * 86400, nowMs)).toBe("1y");
  });
});

describe("sortable task list logic", () => {
  it("moves checked items to the bottom and restores unchecked items above checked ones", () => {
    // Checking index 0 in [false, false, false] -> move to index 3 (bottom)
    expect(computeCheckedMoveTargetIndex([false, false, false], 0, true)).toBe(3);
    // Checking the last item is already at the bottom -> no-op
    expect(computeCheckedMoveTargetIndex([false, false, false], 2, true)).toBeNull();
    // Unchecking last item in [false, true, true] -> move before first checked (index 1)
    expect(computeCheckedMoveTargetIndex([false, true, true], 2, false)).toBe(1);
    // Unchecking the first checked item [false, true, true] -> already before remaining checked -> no-op
    expect(computeCheckedMoveTargetIndex([false, true, true], 1, false)).toBeNull();
    // Newly typed unchecked item at bottom below checked items -> promote above first checked
    expect(
      computeCheckedMoveTargetIndex([false, true, true, false], 3, false),
    ).toBe(1);
    // All previous items checked -> promote newly typed item to top (index 0)
    expect(computeCheckedMoveTargetIndex([true, true, false], 2, false)).toBe(0);
    // Newly typed unchecked item already above checked items -> no-op
    expect(
      computeCheckedMoveTargetIndex([false, false, true, true], 1, false),
    ).toBeNull();
  });

  it("computes exact ProseMirror reorder offsets when dragging up or down", () => {
    // 3 siblings of size 10 starting at 10, 20, 30 (listEnd = 40)
    // Move index 0 to bottom (insertBeforeIndex = 3)
    expect(computeTaskReorderTransaction([10, 20, 30], 40, 0, 10, 3)).toEqual({
      from: 10,
      to: 20,
      insertPos: 30,
    });
    // Move index 2 to top (insertBeforeIndex = 0)
    expect(computeTaskReorderTransaction([10, 20, 30], 40, 2, 10, 0)).toEqual({
      from: 30,
      to: 40,
      insertPos: 10,
    });
    // Dropping in place (sourceIndex or sourceIndex + 1) -> no-op
    expect(computeTaskReorderTransaction([10, 20, 30], 40, 1, 10, 1)).toBeNull();
    expect(computeTaskReorderTransaction([10, 20, 30], 40, 1, 10, 2)).toBeNull();
  });
});

describe("parseChangelog", () => {
  it("parses version headings, dates, and bodies while skipping Unreleased", () => {
    const sample = [
      "# Changelog",
      "",
      "Intro text.",
      "",
      "## [Unreleased]",
      "",
      "- Draft item",
      "",
      "## [0.1.7] - 2026-12-17",
      "",
      "- Added patch notes modal.",
      "",
      "## v0.1.6",
      "- Added remove buttons.",
    ].join("\n");

    expect(parseChangelog(sample)).toEqual([
      {
        version: "0.1.7",
        date: "2026-12-17",
        body: "- Added patch notes modal.",
      },
      {
        version: "0.1.6",
        date: undefined,
        body: "- Added remove buttons.",
      },
    ]);
  });
});

describe("wikilink parsing & resolution", () => {
  const sampleNotes: NoteMetadata[] = [
    {
      id: "Welcome to AlderPad",
      title: "Welcome to AlderPad",
      preview: "",
      modified: 1,
    },
    {
      id: "Getting Started/Editor & Formatting",
      title: "Editor & Formatting",
      preview: "",
      modified: 2,
    },
    {
      id: "Meetings/1-1 with Maya",
      title: "1-1 with Maya",
      preview: "",
      modified: 3,
    },
  ];

  it("parses folder paths, aliases, and headings into clean display labels", () => {
    expect(parseWikilink("Getting Started/Editor & Formatting")).toMatchObject({
      target: "Getting Started/Editor & Formatting",
      display: "Editor & Formatting",
    });
    expect(parseWikilink("Meetings/1-1 with Maya|Maya")).toMatchObject({
      target: "Meetings/1-1 with Maya",
      alias: "Maya",
      display: "Maya",
    });
    expect(parseWikilink("Welcome to AlderPad#Try These First")).toMatchObject({
      target: "Welcome to AlderPad",
      heading: "Try These First",
      display: "Welcome to AlderPad › Try These First",
    });
  });

  it("resolves folder-qualified, aliased, and bare wikilinks", () => {
    expect(
      resolveWikilink("Getting Started/Editor & Formatting", sampleNotes).note
        ?.id,
    ).toBe("Getting Started/Editor & Formatting");
    expect(
      resolveWikilink("Meetings/1-1 with Maya|Maya", sampleNotes).note?.id,
    ).toBe("Meetings/1-1 with Maya");
    expect(resolveWikilink("1-1 with Maya", sampleNotes).note?.id).toBe(
      "Meetings/1-1 with Maya",
    );
    expect(resolveWikilink("Other/1-1 with Maya", sampleNotes).note).toBeNull();
  });

  it("replaces or prepends the first H1 heading while preserving frontmatter", () => {
    expect(replaceNoteHeading("# Old Title\n\nBody", "New Title")).toBe(
      "# New Title\n\nBody",
    );
    expect(
      replaceNoteHeading("---\ntags: [work]\n---\n\n# Old\nText", "Renamed"),
    ).toBe("---\ntags: [work]\n---\n\n# Renamed\nText");
    expect(replaceNoteHeading("Just a paragraph", "Added Title")).toBe(
      "# Added Title\n\nJust a paragraph",
    );
  });
});

describe("sortNotesByOrder", () => {
  const mk = (
    id: string,
    title: string,
    modified: number,
    created: number,
  ): NoteMetadata => ({ id, title, preview: "", modified, created });

  const notes = [
    mk("b", "Beta", 200, 100),
    mk("a", "alpha", 100, 300),
    mk("c", "Gamma", 300, 200),
  ];

  it("sorts by custom order (unlisted notes first), modified, title, and created", () => {
    expect(sortNotesByOrder(notes, ["c", "a"], "custom").map((n) => n.id)).toEqual([
      "b",
      "c",
      "a",
    ]);
    expect(sortNotesByOrder(notes, ["c", "a"], "modified").map((n) => n.id)).toEqual([
      "c",
      "b",
      "a",
    ]);
    expect(sortNotesByOrder(notes, ["c", "a"], "title").map((n) => n.id)).toEqual([
      "a",
      "b",
      "c",
    ]);
    expect(sortNotesByOrder(notes, ["c", "a"], "created").map((n) => n.id)).toEqual([
      "a",
      "c",
      "b",
    ]);
  });
});
