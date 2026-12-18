import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

const tagHighlightPluginKey = new PluginKey("tagHighlight");

const INLINE_TAG_RE = /(^|[\s([,;])(#[a-zA-Z][a-zA-Z0-9_/-]*)/g;
const HEX_COLOR_RE = /^(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

export interface InlineTagMatch {
  start: number;
  end: number;
  tag: string;
}

/**
 * Pure scanner matching Rust's `extract_tags` inline rules on a textblock string.
 * `blockedMask` marks characters belonging to `code` or `link` marks so they are skipped.
 */
export function findInlineTagsInText(
  text: string,
  blockedMask?: Uint8Array,
): InlineTagMatch[] {
  const results: InlineTagMatch[] = [];
  INLINE_TAG_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = INLINE_TAG_RE.exec(text)) !== null) {
    const prefix = match[1];
    const start = match.index + prefix.length;
    const rawBody = match[2].slice(1).replace(/[/_-]+$/, "");
    if (!rawBody) continue;
    if (rawBody.includes("//")) continue;
    const tagName = rawBody.toLowerCase();
    if (HEX_COLOR_RE.test(tagName) && /\d/.test(tagName)) continue;
    const end = start + 1 + rawBody.length;
    if (blockedMask) {
      let blocked = false;
      for (let i = start; i < end; i++) {
        if (blockedMask[i]) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;
    }
    results.push({ start, end, tag: tagName });
  }
  return results;
}

/**
 * Decorates inline `#tag` tokens as clickable pills without turning them into
 * atom nodes (so typing, backspacing, and plain `.md` round-tripping stay seamless).
 * Scans per textblock (not per text node) so styled runs like `foo**#bar**` are
 * not falsely matched as starting at a word boundary.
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
              if (!node.isTextblock) return true;

              let text = "";
              const charPos: number[] = [];
              const blocked: number[] = [];

              node.forEach((child, offset) => {
                if (!child.isText || !child.text) {
                  // Insert a non-word sentinel so adjacent text across inline atoms doesn't fuse
                  text += "\uFFFC";
                  charPos.push(-1);
                  blocked.push(1);
                  return;
                }
                const isBlocked = child.marks.some(
                  (m) => m.type.name === "code" || m.type.name === "link",
                )
                  ? 1
                  : 0;
                const basePos = pos + 1 + offset;
                for (let i = 0; i < child.text.length; i++) {
                  text += child.text[i];
                  charPos.push(basePos + i);
                  blocked.push(isBlocked);
                }
              });

              if (!text.includes("#")) return false;

              const matches = findInlineTagsInText(
                text,
                Uint8Array.from(blocked),
              );
              for (const m of matches) {
                const from = charPos[m.start];
                const lastPos = charPos[m.end - 1];
                if (from < 0 || lastPos < 0) continue;
                decorations.push(
                  Decoration.inline(from, lastPos + 1, {
                    class: "alderpad-tag",
                    "data-tag": m.tag,
                    title: `Filter notes by #${m.tag}`,
                  }),
                );
              }
              return false;
            });
            return DecorationSet.create(state.doc, decorations);
          },
        },
      }),
    ];
  },
});
