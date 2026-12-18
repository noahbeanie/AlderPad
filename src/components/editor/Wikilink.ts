import {
  Node,
  InputRule,
  type JSONContent,
  type MarkdownToken,
} from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { NoteMetadata } from "../../types/note";
import { parseWikilink, resolveWikilink } from "../../lib/wikilinks";

export interface WikilinkStorage {
  notes: NoteMetadata[];
}

const wikilinkStatusPluginKey = new PluginKey("wikilinkStatus");

export const Wikilink = Node.create<object, WikilinkStorage>({
  name: "wikilink",
  group: "inline",
  inline: true,
  atom: true,

  addAttributes() {
    return {
      noteTitle: {
        default: null,
        parseHTML: (element) => element.getAttribute("data-note-title"),
        renderHTML: (attributes) => ({
          "data-note-title": attributes.noteTitle,
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "span[data-wikilink]" }];
  },

  renderHTML({ node }) {
    const raw = String(node.attrs.noteTitle ?? "");
    const { display } = parseWikilink(raw);
    return [
      "span",
      {
        "data-wikilink": "",
        "data-note-title": raw,
      },
      display,
    ];
  },

  addStorage() {
    return {
      notes: [],
    };
  },

  // Automatically convert manually typed [[Note Name]] into a wikilink node
  addInputRules() {
    return [
      new InputRule({
        find: /\[\[([^\]]+?)\]\]$/,
        handler: ({ state, range, match }) => {
          const title = match[1]?.trim();
          if (!title) return;
          const node = this.type.create({ noteTitle: title });
          state.tr.replaceWith(range.from, range.to, node);
        },
      }),
    ];
  },

  // Decorate wikilink nodes to visually distinguish unresolved targets
  addProseMirrorPlugins() {
    const getNotes = () => this.storage.notes;

    return [
      new Plugin({
        key: wikilinkStatusPluginKey,
        props: {
          decorations(state) {
            const notes = getNotes();

            const decorations: Decoration[] = [];
            state.doc.descendants((node, pos) => {
              if (node.type.name === "wikilink") {
                const rawTitle = String(node.attrs.noteTitle || "").trim();
                const { parsed, note } = resolveWikilink(rawTitle, notes);
                const exists = note !== null;
                decorations.push(
                  Decoration.node(pos, pos + node.nodeSize, {
                    "data-wikilink-unresolved": exists ? "false" : "true",
                    title: exists
                      ? note.id.includes("/")
                        ? `Open "${parsed.display}" (${note.id})`
                        : `Open "${parsed.display}"`
                      : `"${parsed.display}" doesn't exist yet — click to create`,
                  }),
                );
              }
            });
            return DecorationSet.create(state.doc, decorations);
          },
        },
      }),
    ];
  },

  markdownTokenName: "wikilink",

  markdownTokenizer: {
    name: "wikilink",
    level: "inline" as const,
    start: "[[",
    tokenize(src: string, _tokens: MarkdownToken[]) {
      // Note: titles containing ']' are not supported (e.g. [[Note [v2]]])
      const match = src.match(/^\[\[([^\]]+?)\]\]/);
      if (!match) return undefined;
      return {
        type: "wikilink",
        raw: match[0],
        text: match[1],
      };
    },
  },

  parseMarkdown(token: MarkdownToken, helpers) {
    return helpers.createNode("wikilink", { noteTitle: token.text });
  },

  renderMarkdown(node: JSONContent) {
    return `[[${node.attrs?.noteTitle ?? ""}]]`;
  },
});
