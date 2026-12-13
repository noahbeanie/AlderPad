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
