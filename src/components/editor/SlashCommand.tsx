import { Extension, type JSONContent } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import { ReactRenderer } from "@tiptap/react";
import Suggestion, { exitSuggestion } from "@tiptap/suggestion";
import tippy, { type Instance as TippyInstance } from "tippy.js";
import type { Editor as TiptapEditor } from "@tiptap/core";
import type { ReactNode } from "react";
import { toast } from "sonner";
import {
  PilcrowIcon,
  Heading1Icon,
  Heading2Icon,
  Heading3Icon,
  ListIcon,
  ListOrderedIcon,
  CheckSquareIcon,
  QuoteIcon,
  CodeIcon,
  SeparatorIcon,
  ImageIcon,
  TableIcon,
  BracketsIcon,
  ChevronRightIcon,
  LinkIcon,
  PencilIcon,
  PaperclipIcon,
  CalendarIcon,
  ClockIcon,
  SmileIcon,
} from "../icons";
import { SlashCommandList, type SlashCommandListRef } from "./SlashCommandList";
import {
  formatToday,
  formatTomorrow,
  formatYesterday,
  formatNow,
  formatDateTimeStamp,
} from "../../lib/templates";
import { slugifyHeading } from "../../lib/utils";

export interface SlashCommandItem {
  title: string;
  description: string;
  category: string;
  icon: ReactNode;
  aliases: string[];
  command: (editor: TiptapEditor) => void;
}

function insertStatusBadge(editor: TiptapEditor, dot: string, label: string) {
  editor
    .chain()
    .focus()
    .insertContent([
      { type: "text", text: `${dot} ` },
      { type: "text", text: label, marks: [{ type: "bold" }] },
      { type: "text", text: " " },
    ])
    .unsetBold()
    .run();
}

function insertTableOfContents(editor: TiptapEditor) {
  const rawHeadings: Array<{ level: number; text: string }> = [];
  editor.state.doc.descendants((node) => {
    if (node.type.name === "heading") {
      const text = node.textContent.trim();
      if (text) {
        rawHeadings.push({
          level: Number(node.attrs.level) || 2,
          text,
        });
      }
    }
  });

  // Skip the leading H1 note title when subheadings exist
  const hasSubheadings = rawHeadings.some((h) => h.level >= 2);
  const headings =
    hasSubheadings && rawHeadings[0]?.level === 1
      ? rawHeadings.slice(1)
      : rawHeadings;

  if (headings.length === 0) {
    toast.info("Add headings to this note first to generate a Table of Contents");
    return;
  }

  const minLevel = Math.min(...headings.map((h) => h.level));

  type TocItem = {
    level: number;
    node: JSONContent;
    children: TocItem[];
  };

  const rootItems: TocItem[] = [];
  const stack: TocItem[] = [];

  for (const h of headings) {
    const slug = slugifyHeading(h.text);
    const listItem: JSONContent = {
      type: "listItem",
      content: [
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: h.text,
              marks: slug
                ? [{ type: "link", attrs: { href: `#${slug}` } }]
                : [],
            },
          ],
        },
      ],
    };

    const entry: TocItem = {
      level: Math.max(minLevel, h.level),
      node: listItem,
      children: [],
    };

    while (stack.length > 0 && stack[stack.length - 1].level >= entry.level) {
      stack.pop();
    }

    if (stack.length === 0) {
      rootItems.push(entry);
    } else {
      stack[stack.length - 1].children.push(entry);
    }
    stack.push(entry);
  }

  const buildBulletList = (items: TocItem[]): JSONContent => ({
    type: "bulletList",
    content: items.map((item) => {
      if (item.children.length === 0) return item.node;
      return {
        ...item.node,
        content: [
          ...(item.node.content || []),
          buildBulletList(item.children),
        ],
      };
    }),
  });

  editor.chain().focus().insertContent(buildBulletList(rootItems)).run();
}

function insertFootnote(editor: TiptapEditor) {
  const fullText = editor.state.doc.textContent;
  let maxNum = 0;
  const regex = /\[\^(\d+)\]/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(fullText)) !== null) {
    const num = Number.parseInt(match[1], 10);
    if (num > maxNum) maxNum = num;
  }
  const nextNum = maxNum + 1;

  // Insert reference marker at cursor
  editor.chain().focus().insertContent(`[^${nextNum}]`).run();

  // Append footnote definition at the bottom of the document and move cursor there
  const endPos = editor.state.doc.content.size;
  editor
    .chain()
    .focus()
    .insertContentAt(endPos, {
      type: "paragraph",
      content: [{ type: "text", text: `[^${nextNum}]: ` }],
    })
    .setTextSelection(editor.state.doc.content.size)
    .run();

  // Place cursor precisely at the end of the newly appended footnote line
  const finalEnd = editor.state.doc.content.size;
  editor.chain().focus().setTextSelection(Math.max(1, finalEnd - 1)).scrollIntoView().run();
  toast.success(`Added footnote [^${nextNum}] at bottom of note`);
}

const SLASH_COMMANDS: SlashCommandItem[] = [
  // Basic Blocks
  {
    title: "Text",
    description: "Plain body paragraph",
    category: "Basic",
    icon: <PilcrowIcon className="w-4 h-4" />,
    aliases: ["paragraph", "body", "plain", "normal"],
    command: (editor) => {
      editor.chain().focus().setParagraph().run();
    },
  },
  {
    title: "Heading 1",
    description: "Large section heading",
    category: "Basic",
    icon: <Heading1Icon className="w-4 h-4" />,
    aliases: ["h1", "heading", "title"],
    command: (editor) => {
      editor.chain().focus().toggleHeading({ level: 1 }).run();
    },
  },
  {
    title: "Heading 2",
    description: "Medium section heading",
    category: "Basic",
    icon: <Heading2Icon className="w-4 h-4" />,
    aliases: ["h2", "heading", "subtitle"],
    command: (editor) => {
      editor.chain().focus().toggleHeading({ level: 2 }).run();
    },
  },
  {
    title: "Heading 3",
    description: "Small section heading",
    category: "Basic",
    icon: <Heading3Icon className="w-4 h-4" />,
    aliases: ["h3", "heading"],
    command: (editor) => {
      editor.chain().focus().toggleHeading({ level: 3 }).run();
    },
  },
  {
    title: "To-do List",
    description: "Track tasks with checkboxes",
    category: "Basic",
    icon: <CheckSquareIcon className="w-4 h-4" />,
    aliases: ["todo", "task", "checklist", "checkbox"],
    command: (editor) => {
      editor.chain().focus().toggleTaskList().run();
    },
  },
  {
    title: "Bulleted List",
    description: "Simple bulleted list",
    category: "Basic",
    icon: <ListIcon className="w-4 h-4" />,
    aliases: ["ul", "unordered", "bullet", "list"],
    command: (editor) => {
      editor.chain().focus().toggleBulletList().run();
    },
  },
  {
    title: "Numbered List",
    description: "Ordered list with numbers",
    category: "Basic",
    icon: <ListOrderedIcon className="w-4 h-4" />,
    aliases: ["ol", "ordered", "list", "numbered"],
    command: (editor) => {
      editor.chain().focus().toggleOrderedList().run();
    },
  },
  {
    title: "Toggle List",
    description: "Collapsible section for details",
    category: "Basic",
    icon: <ChevronRightIcon className="w-4 h-4" />,
    aliases: ["toggle", "collapse", "details", "dropdown", "accordion"],
    command: (editor) => {
      editor.chain().focus().insertToggleBlock("Toggle section").run();
    },
  },
  {
    title: "Callout",
    description: "Highlighted note box (Note / Tip / Warning / Info)",
    category: "Basic",
    icon: (
      <span className="w-4 h-4 inline-flex items-center justify-center text-xs font-bold">
        !
      </span>
    ),
    aliases: ["callout", "note", "admonition", "box", "banner"],
    command: (editor) => {
      editor.chain().focus().insertCallout("note").run();
    },
  },
  {
    title: "Tip Callout",
    description: "Green callout for helpful tips",
    category: "Basic",
    icon: (
      <span className="w-4 h-4 inline-flex items-center justify-center text-xs font-bold">
        ✦
      </span>
    ),
    aliases: ["tip", "callout", "hint"],
    command: (editor) => {
      editor.chain().focus().insertCallout("tip").run();
    },
  },
  {
    title: "Warning Callout",
    description: "Amber callout for warnings or risks",
    category: "Basic",
    icon: (
      <span className="w-4 h-4 inline-flex items-center justify-center text-xs font-bold">
        ▲
      </span>
    ),
    aliases: ["warning", "alert", "caution", "callout"],
    command: (editor) => {
      editor.chain().focus().insertCallout("warning").run();
    },
  },
  {
    title: "Quote",
    description: "Capture a quotation",
    category: "Basic",
    icon: <QuoteIcon className="w-4 h-4" />,
    aliases: ["blockquote", "quote"],
    command: (editor) => {
      editor.chain().focus().toggleBlockquote().run();
    },
  },
  {
    title: "Highlight",
    description: "Toggle warm amber ==highlight== text",
    category: "Basic",
    icon: <PencilIcon className="w-4 h-4" />,
    aliases: ["highlight", "mark", "amber", "yellow", "emphasize"],
    command: (editor) => {
      editor.chain().focus().toggleHighlight().run();
    },
  },
  {
    title: "Divider",
    description: "Visually divide blocks",
    category: "Basic",
    icon: <SeparatorIcon />,
    aliases: ["divider", "separator", "hr", "line", "rule"],
    command: (editor) => {
      editor.chain().focus().setHorizontalRule().run();
    },
  },

  // Media, Links & Structure
  {
    title: "Web Link",
    description: "Insert a clickable web URL",
    category: "Media",
    icon: <LinkIcon className="w-4 h-4" />,
    aliases: ["url", "weblink", "link", "href", "http", "website"],
    command: (editor) => {
      editor.chain().focus().run();
      window.dispatchEvent(new CustomEvent("slash-command-link"));
    },
  },
  {
    title: "Link to Note",
    description: "Insert a [[wikilink]] to another note",
    category: "Media",
    icon: <BracketsIcon className="w-4 h-4" />,
    aliases: ["link", "note", "wikilink", "[["],
    command: (editor) => {
      editor.chain().focus().insertContent("[[").run();
    },
  },
  {
    title: "Table",
    description: "Insert a 3×3 table with header",
    category: "Media",
    icon: <TableIcon className="w-4 h-4" />,
    aliases: ["table", "grid", "spreadsheet"],
    command: (editor) => {
      editor
        .chain()
        .focus()
        .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
        .run();
    },
  },
  {
    title: "Image",
    description: "Insert an image from disk",
    category: "Media",
    icon: <ImageIcon className="w-4 h-4" />,
    aliases: ["picture", "photo", "img", "screenshot"],
    command: (editor) => {
      editor.chain().focus().run();
      window.dispatchEvent(new CustomEvent("slash-command-image"));
    },
  },
  {
    title: "File Attachment",
    description: "Copy a PDF or file into assets/ and link it",
    category: "Media",
    icon: <PaperclipIcon className="w-4 h-4" />,
    aliases: ["file", "attach", "attachment", "pdf", "document", "paperclip"],
    command: (editor) => {
      editor.chain().focus().run();
      window.dispatchEvent(new CustomEvent("slash-command-file"));
    },
  },
  {
    title: "Code Block",
    description: "Syntax-highlighted snippet or log",
    category: "Media",
    icon: <CodeIcon className="w-4 h-4" />,
    aliases: ["code", "fenced", "pre", "snippet"],
    command: (editor) => {
      editor.chain().focus().toggleCodeBlock().run();
    },
  },
  {
    title: "Table of Contents",
    description: "Insert a clickable outline of note headings",
    category: "Media",
    icon: <ListIcon className="w-4 h-4" />,
    aliases: ["toc", "contents", "outline", "index", "headings"],
    command: (editor) => {
      insertTableOfContents(editor);
    },
  },
  {
    title: "Footnote",
    description: "Insert [^1] reference and bottom footnote",
    category: "Media",
    icon: (
      <span className="w-4 h-4 inline-flex items-center justify-center text-[10px] font-mono font-semibold">
        [^1]
      </span>
    ),
    aliases: ["footnote", "fn", "citation", "ref", "reference"],
    command: (editor) => {
      insertFootnote(editor);
    },
  },
  {
    title: "Emoji",
    description: "Search and insert an emoji",
    category: "Quick",
    icon: <SmileIcon className="w-4 h-4" />,
    aliases: ["emoji", "smiley", "reaction", "icon", "symbol"],
    command: (editor) => {
      editor.chain().focus().run();
      window.dispatchEvent(new CustomEvent("slash-command-emoji"));
    },
  },

  // Status Badges
  {
    title: "Status: Todo",
    description: "Insert ⚪ Todo badge",
    category: "Status",
    icon: <span className="text-sm leading-none">⚪</span>,
    aliases: ["status", "badge", "todo", "open"],
    command: (editor) => insertStatusBadge(editor, "⚪", "Todo"),
  },
  {
    title: "Status: In Progress",
    description: "Insert 🟡 In Progress badge",
    category: "Status",
    icon: <span className="text-sm leading-none">🟡</span>,
    aliases: ["status", "badge", "inprogress", "progress", "wip", "active"],
    command: (editor) => insertStatusBadge(editor, "🟡", "In Progress"),
  },
  {
    title: "Status: Blocked",
    description: "Insert 🔴 Blocked badge",
    category: "Status",
    icon: <span className="text-sm leading-none">🔴</span>,
    aliases: ["status", "badge", "blocked", "blocker", "stuck"],
    command: (editor) => insertStatusBadge(editor, "🔴", "Blocked"),
  },
  {
    title: "Status: Done",
    description: "Insert 🟢 Done badge",
    category: "Status",
    icon: <span className="text-sm leading-none">🟢</span>,
    aliases: ["status", "badge", "done", "complete", "finished"],
    command: (editor) => insertStatusBadge(editor, "🟢", "Done"),
  },
];

function buildDynamicSlashCommands(): SlashCommandItem[] {
  const now = formatNow();
  const today = formatToday();
  const tomorrow = formatTomorrow();
  const yesterday = formatYesterday();
  const dateTime = formatDateTimeStamp();

  return [
    ...SLASH_COMMANDS,
    {
      title: "Log Entry",
      description: `Insert ${now} — timestamped line`,
      category: "Quick",
      icon: <ClockIcon className="w-4 h-4" />,
      aliases: ["log", "entry", "timeline", "journal", "call"],
      command: (editor) => {
        editor
          .chain()
          .focus()
          .insertContent([
            { type: "text", text: now, marks: [{ type: "bold" }] },
            { type: "text", text: " — " },
          ])
          .unsetBold()
          .run();
      },
    },
    {
      title: "Today's Date",
      description: `Insert ${today}`,
      category: "Quick",
      icon: <CalendarIcon className="w-4 h-4" />,
      aliases: ["today", "date", "calendar"],
      command: (editor) => {
        editor.chain().focus().insertContent(today).run();
      },
    },
    {
      title: "Tomorrow's Date",
      description: `Insert ${tomorrow}`,
      category: "Quick",
      icon: <CalendarIcon className="w-4 h-4" />,
      aliases: ["tomorrow", "date", "due", "next"],
      command: (editor) => {
        editor.chain().focus().insertContent(tomorrow).run();
      },
    },
    {
      title: "Yesterday's Date",
      description: `Insert ${yesterday}`,
      category: "Quick",
      icon: <CalendarIcon className="w-4 h-4" />,
      aliases: ["yesterday", "date", "prev"],
      command: (editor) => {
        editor.chain().focus().insertContent(yesterday).run();
      },
    },
    {
      title: "Current Time",
      description: `Insert ${now}`,
      category: "Quick",
      icon: <ClockIcon className="w-4 h-4" />,
      aliases: ["now", "time", "timestamp"],
      command: (editor) => {
        editor.chain().focus().insertContent(now).run();
      },
    },
    {
      title: "Date & Time",
      description: `Insert ${dateTime}`,
      category: "Quick",
      icon: <ClockIcon className="w-4 h-4" />,
      aliases: ["datetime", "stamp", "timestamp", "date", "time"],
      command: (editor) => {
        editor.chain().focus().insertContent(dateTime).run();
      },
    },
  ];
}

export function scoreSlashCommand(item: SlashCommandItem, q: string): number {
  const title = item.title.toLowerCase();
  const aliases = item.aliases.map((a) => a.toLowerCase());

  // 0: Exact match on title or alias (e.g. /ai, /h1, /toc, /log, /url, /fn)
  if (title === q || aliases.some((a) => a === q)) return 0;

  // 1: Title starts with query (e.g. /ai -> "AI Edit", /tab -> "Table")
  if (title.startsWith(q)) return 1;

  // 2: Alias starts with query (e.g. /hi -> "highlight", /att -> "attach")
  if (aliases.some((a) => a.startsWith(q))) return 2;

  // 3: Any word in title starts with query (e.g. /link -> "Web Link")
  if (title.split(/[\s:-]+/).some((word) => word.startsWith(q))) return 3;

  // 4: Substring match in title or alias
  if (title.includes(q) || aliases.some((a) => a.includes(q))) return 4;

  // 5: Description or category fallback (only for 3+ char queries so short codes like /ai don't match "plAIn"/"detAIls")
  if (
    q.length >= 3 &&
    (item.description.toLowerCase().includes(q) ||
      item.category.toLowerCase().includes(q))
  ) {
    return 5;
  }

  return -1;
}

const slashCommandPluginKey = new PluginKey("slashCommand");

export const SlashCommand = Extension.create({
  name: "slashCommand",

  addProseMirrorPlugins() {
    return [
      Suggestion<SlashCommandItem>({
        editor: this.editor,
        char: "/",
        pluginKey: slashCommandPluginKey,
        allowSpaces: false,
        startOfLine: false,

        allow: ({ editor, state, range }) => {
          if (
            editor.isActive("codeBlock") ||
            editor.isActive("frontmatter") ||
            editor.isActive("code")
          ) {
            return false;
          }
          // Allow at start of line or after whitespace (so URLs like https:// don't trigger)
          const before = state.doc.textBetween(
            Math.max(0, range.from - 1),
            range.from,
            "\n",
          );
          return before === "" || before === " " || before === "\n";
        },

        items: ({ query }) => {
          const allCommands = buildDynamicSlashCommands();
          const q = query.trim().toLowerCase();
          if (!q) return allCommands;
          return allCommands
            .map((item, idx) => ({
              item,
              idx,
              score: scoreSlashCommand(item, q),
            }))
            .filter((entry) => entry.score >= 0)
            .sort((a, b) => a.score - b.score || a.idx - b.idx)
            .map((entry) => entry.item);
        },

        command: ({ editor, range, props: item }) => {
          editor.chain().focus().deleteRange(range).run();
          item.command(editor);
        },

        render: () => {
          let component: ReactRenderer<SlashCommandListRef> | null = null;
          let popup: TippyInstance | null = null;

          return {
            onStart: (props) => {
              component = new ReactRenderer(SlashCommandList, {
                props: {
                  items: props.items,
                  command: props.command,
                },
                editor: props.editor,
              });

              popup = tippy(document.body, {
                getReferenceClientRect: () =>
                  props.clientRect?.() ?? new DOMRect(),
                appendTo: () => document.body,
                content: component.element,
                showOnCreate: true,
                interactive: true,
                trigger: "manual",
                placement: "bottom-start",
                offset: [0, 4],
                popperOptions: {
                  modifiers: [
                    {
                      name: "flip",
                      options: { fallbackPlacements: ["top-start"] },
                    },
                  ],
                },
              });
            },

            onUpdate: (props) => {
              component?.updateProps({
                items: props.items,
                command: props.command,
              });

              popup?.setProps({
                getReferenceClientRect: () =>
                  props.clientRect?.() ?? new DOMRect(),
              });
            },

            onKeyDown: (props) => {
              if (props.event.key === "Escape") {
                props.event.preventDefault();
                props.event.stopPropagation();
                exitSuggestion(props.view, slashCommandPluginKey);
                return true;
              }
              return component?.ref?.onKeyDown(props) ?? false;
            },

            onExit: () => {
              popup?.destroy();
              component?.destroy();
              popup = null;
              component = null;
            },
          };
        },
      }),
    ];
  },
});
