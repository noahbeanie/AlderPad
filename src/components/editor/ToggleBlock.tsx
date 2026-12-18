import {
  Node,
  mergeAttributes,
  type JSONContent,
  type MarkdownToken,
} from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type ReactNodeViewProps,
} from "@tiptap/react";
import { useEffect, useRef, useState } from "react";
import { ChevronRightIcon, TrashIcon } from "../icons";

function ToggleBlockView({
  node,
  updateAttributes,
  deleteNode,
  editor,
  getPos,
}: ReactNodeViewProps) {
  const isOpen = node.attrs.open !== false;
  const attrSummary: string = node.attrs.summary ?? "";
  const [draftSummary, setDraftSummary] = useState(attrSummary);
  const draftRef = useRef(attrSummary);
  const attrRef = useRef(attrSummary);
  attrRef.current = attrSummary;
  const commitTimerRef = useRef<number | null>(null);
  const deletedRef = useRef(false);

  useEffect(() => {
    setDraftSummary(attrSummary);
    draftRef.current = attrSummary;
  }, [attrSummary]);

  const commitSummary = (value = draftRef.current) => {
    if (commitTimerRef.current !== null) {
      clearTimeout(commitTimerRef.current);
      commitTimerRef.current = null;
    }
    if (!deletedRef.current && value !== attrRef.current) {
      attrRef.current = value;
      updateAttributes({ summary: value });
    }
  };

  // Flush any buffered summary edit on unmount (e.g., switching to Source Mode or another note via shortcut)
  useEffect(() => {
    return () => {
      if (commitTimerRef.current !== null) {
        clearTimeout(commitTimerRef.current);
        commitTimerRef.current = null;
      }
      if (!deletedRef.current && draftRef.current !== attrRef.current) {
        updateAttributes({ summary: draftRef.current });
      }
    };
  }, [updateAttributes]);

  const handleSummaryChange = (value: string) => {
    setDraftSummary(value);
    draftRef.current = value;
    if (commitTimerRef.current !== null) {
      clearTimeout(commitTimerRef.current);
    }
    commitTimerRef.current = window.setTimeout(() => {
      commitTimerRef.current = null;
      if (draftRef.current !== attrRef.current) {
        updateAttributes({ summary: draftRef.current });
      }
    }, 150);
  };

  const toggleOpen = () => {
    updateAttributes({ open: !isOpen });
  };

  const focusBody = () => {
    const pos = typeof getPos === "function" ? getPos() : undefined;
    if (typeof pos === "number") {
      editor.chain().focus(pos + 1).run();
    } else {
      editor.commands.focus();
    }
  };

  const handleSummaryKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      commitSummary();
      if (!isOpen) {
        updateAttributes({ open: true });
        requestAnimationFrame(() => focusBody());
      } else {
        focusBody();
      }
    } else if (e.key === "ArrowDown" && isOpen) {
      e.preventDefault();
      commitSummary();
      focusBody();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      commitSummary();
      if (isOpen) {
        focusBody();
      } else {
        e.currentTarget.blur();
      }
    }
  };

  const handleDelete = () => {
    deletedRef.current = true;
    if (commitTimerRef.current !== null) {
      clearTimeout(commitTimerRef.current);
      commitTimerRef.current = null;
    }
    deleteNode();
    editor.commands.focus();
  };

  return (
    <NodeViewWrapper
      className="alderpad-toggle group/toggle"
      data-toggle-block=""
    >
      <div
        contentEditable={false}
        className="flex items-center gap-1.5 select-none"
      >
        <button
          type="button"
          onClick={toggleOpen}
          aria-expanded={isOpen}
          className="p-0.5 rounded hover:bg-bg-emphasis text-text-muted hover:text-text transition-colors cursor-pointer shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
          aria-label={isOpen ? "Collapse toggle" : "Expand toggle"}
        >
          <ChevronRightIcon
            className={`w-4 h-4 stroke-[1.8] transition-transform duration-150 ${isOpen ? "rotate-90" : ""}`}
          />
        </button>
        <input
          type="text"
          value={draftSummary}
          disabled={!editor.isEditable}
          onChange={(e) => handleSummaryChange(e.target.value)}
          onBlur={() => commitSummary()}
          onKeyDown={handleSummaryKeyDown}
          placeholder="Toggle heading..."
          className="flex-1 min-w-0 bg-transparent text-text font-medium outline-none placeholder:text-text-muted/70 text-[inherit] disabled:cursor-default"
        />
        {editor.isEditable && (
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleDelete}
            title="Remove toggle list"
            aria-label="Remove toggle list"
            className="alderpad-block-remove inline-flex items-center justify-center w-6 h-6 -mr-0.5 rounded text-text-muted opacity-0 group-hover/toggle:opacity-100 focus-visible:opacity-100 hover:text-red-500 hover:bg-red-500/10 transition-all cursor-pointer shrink-0 outline-none focus-visible:ring-1 focus-visible:ring-red-500/40"
          >
            <TrashIcon className="w-3.5 h-3.5 stroke-[1.7]" />
          </button>
        )}
      </div>
      <div
        className={`alderpad-toggle-body pl-6 ${isOpen ? "block" : "hidden"}`}
      >
        <NodeViewContent />
      </div>
    </NodeViewWrapper>
  );
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    toggleBlock: {
      insertToggleBlock: (summary?: string) => ReturnType;
    };
  }
}

export const ToggleBlock = Node.create({
  name: "toggleBlock",
  group: "block",
  content: "block+",
  defining: true,

  addAttributes() {
    return {
      summary: {
        default: "Toggle",
        parseHTML: (el) => {
          const sum = el.querySelector(":scope > summary");
          return sum?.textContent?.trim() || el.getAttribute("data-summary") || "Toggle";
        },
        renderHTML: (attrs) => ({ "data-summary": attrs.summary || "Toggle" }),
      },
      open: {
        default: true,
        parseHTML: (el) => el.hasAttribute("open"),
        renderHTML: (attrs) => (attrs.open ? { open: "" } : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: "details", contentElement: ".alderpad-toggle-body" }];
  },

  renderHTML({ HTMLAttributes, node }) {
    return [
      "details",
      mergeAttributes(HTMLAttributes, { class: "alderpad-toggle" }),
      ["summary", {}, node.attrs.summary || "Toggle"],
      ["div", { class: "alderpad-toggle-body" }, 0],
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(ToggleBlockView);
  },

  addCommands() {
    return {
      insertToggleBlock:
        (summary = "Toggle section") =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            attrs: { summary, open: true },
            content: [{ type: "paragraph" }],
          }),
    };
  },

  addKeyboardShortcuts() {
    return {
      "Mod-Enter": () => {
        const { $from } = this.editor.state.selection;
        for (let d = $from.depth; d > 0; d--) {
          if ($from.node(d).type.name === this.name) {
            const afterPos = $from.after(d);
            return this.editor
              .chain()
              .insertContentAt(afterPos, { type: "paragraph" })
              .setTextSelection(afterPos + 1)
              .focus()
              .run();
          }
        }
        return false;
      },
      Enter: () => {
        const { state } = this.editor;
        const { selection } = state;
        if (!selection.empty) return false;
        const { $from } = selection;
        if (
          $from.parent.type.name !== "paragraph" ||
          $from.parent.content.size > 0
        ) {
          return false;
        }
        const containerDepth = $from.depth - 1;
        if (
          containerDepth < 1 ||
          $from.node(containerDepth).type.name !== this.name
        ) {
          return false;
        }
        const containerNode = $from.node(containerDepth);
        const isLastChild =
          $from.index(containerDepth) === containerNode.childCount - 1;
        if (!isLastChild || containerNode.childCount <= 1) return false;

        return this.editor.commands.command(({ tr, dispatch }) => {
          const emptyStart = $from.before($from.depth);
          const emptyEnd = $from.after($from.depth);
          tr.delete(emptyStart, emptyEnd);
          const afterPos = tr.mapping.map($from.after(containerDepth));
          const paragraph = state.schema.nodes.paragraph.create();
          tr.insert(afterPos, paragraph);
          tr.setSelection(TextSelection.near(tr.doc.resolve(afterPos + 1)));
          if (dispatch) dispatch(tr.scrollIntoView());
          return true;
        });
      },
      Backspace: () => {
        const { state } = this.editor;
        const { selection } = state;
        if (!selection.empty) return false;
        const { $from } = selection;
        if ($from.parentOffset !== 0) return false;
        const containerDepth = $from.depth - 1;
        if (
          containerDepth < 1 ||
          $from.node(containerDepth).type.name !== this.name
        ) {
          return false;
        }
        if ($from.index(containerDepth) !== 0) return false;
        return this.editor.commands.lift(this.name);
      },
    };
  },

  markdownTokenName: "toggleBlock",

  markdownTokenizer: {
    name: "toggleBlock",
    level: "block" as const,
    start: "<details",
    tokenize(src: string, _tokens: MarkdownToken[], lexer) {
      const openMatch = src.match(
        /^<details(\s+[^>]*)?>\s*<summary[^>]*>([\s\S]*?)<\/summary>/i,
      );
      if (!openMatch) return undefined;

      // Balanced depth scan so nested <details> blocks don't close the outer toggle prematurely
      const tagRegex = /<\/?details(?:\s+[^>]*)?>/gi;
      tagRegex.lastIndex = openMatch[0].length;
      let depth = 1;
      let closeStart = -1;
      let closeEnd = -1;
      let tagMatch: RegExpExecArray | null;
      while ((tagMatch = tagRegex.exec(src)) !== null) {
        if (/^<\/details/i.test(tagMatch[0])) {
          depth -= 1;
          if (depth === 0) {
            closeStart = tagMatch.index;
            closeEnd = tagRegex.lastIndex;
            break;
          }
        } else {
          depth += 1;
        }
      }
      if (closeStart === -1) return undefined;

      // Consume optional single trailing newline
      const rawEnd = src[closeEnd] === "\n" ? closeEnd + 1 : closeEnd;
      const attrsStr = openMatch[1] || "";
      const isOpen = /\bopen(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/i.test(
        attrsStr,
      );
      const summary = openMatch[2].trim() || "Toggle";
      const inner = src.slice(openMatch[0].length, closeStart).trim();
      return {
        type: "toggleBlock",
        raw: src.slice(0, rawEnd),
        open: isOpen,
        summary,
        tokens: lexer.blockTokens(inner || " "),
      };
    },
  },

  parseMarkdown(
    token: MarkdownToken & { summary?: string; open?: boolean },
    helpers,
  ) {
    const children = helpers.parseChildren(token.tokens || []);
    return helpers.createNode(
      "toggleBlock",
      { summary: token.summary || "Toggle", open: token.open ?? true },
      children.length > 0 ? children : [helpers.createNode("paragraph")],
    );
  },

  renderMarkdown(node: JSONContent, helpers) {
    const summary = (node.attrs?.summary || "Toggle").replace(/[<>]/g, "");
    const openAttr = node.attrs?.open ? " open" : "";
    const inner = helpers.renderChildren(node, "\n\n").trim();
    return `<details${openAttr}>\n<summary>${summary}</summary>\n\n${inner}\n\n</details>`;
  },
});
