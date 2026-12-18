import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

const tagHighlightPluginKey = new PluginKey("tagHighlight");

const INLINE_TAG_RE = /(^|[\s([,;])(#[a-zA-Z][a-zA-Z0-9_/-]*)/g;
const HEX_COLOR_RE = /^(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

/**
 * Decorates inline `#tag` tokens as clickable pills without turning them into
 * atom nodes (so typing, backspacing, and plain `.md` round-tripping stay seamless).
 */
export const TagHighlight = Extension.create({
  name: "tagHighlight",

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: tagHighlightPluginKey,
        props: {
          decorations(state) {
            const decorations: Decoration[] = [];
            state.doc.descendants((node, pos) => {
              if (
                node.type.name === "codeBlock" ||
                node.type.name === "frontmatter" ||
                node.type.name === "heading"
              ) {
                return false;
              }
              if (!node.isText || !node.text) return true;
              // Skip text inside inline code or hyperlinks
              if (
                node.marks.some(
                  (m) => m.type.name === "code" || m.type.name === "link",
                )
              ) {
                return true;
              }

              INLINE_TAG_RE.lastIndex = 0;
              let match: RegExpExecArray | null;
              while ((match = INLINE_TAG_RE.exec(node.text)) !== null) {
                const prefix = match[1];
                const fullTag = match[2].replace(/\/+$/, "");
                if (fullTag.length <= 1) continue;
                const from = pos + match.index + prefix.length;
                const to = from + fullTag.length;
                const tagName = fullTag.slice(1).toLowerCase();
                if (HEX_COLOR_RE.test(tagName) && /\d/.test(tagName)) continue;
                decorations.push(
                  Decoration.inline(from, to, {
                    class: "alderpad-tag",
                    "data-tag": tagName,
                    title: `Filter notes by #${tagName}`,
                  }),
                );
              }
              return true;
            });
            return DecorationSet.create(state.doc, decorations);
          },
        },
      }),
    ];
  },
});
