import { Node, type JSONContent, type MarkdownToken } from "@tiptap/core";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type ReactNodeViewProps,
} from "@tiptap/react";
import { TrashIcon } from "../icons";

function FrontmatterView({ deleteNode, editor }: ReactNodeViewProps) {
  return (
    <NodeViewWrapper
      as="div"
      className="alderpad-frontmatter-wrapper group/frontmatter"
    >
      {editor.isEditable && (
        <button
          type="button"
          contentEditable={false}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            deleteNode();
            editor.commands.focus();
          }}
          title="Remove frontmatter"
          aria-label="Remove frontmatter"
          className="alderpad-block-remove absolute top-1.5 right-2 z-10 inline-flex items-center justify-center w-6 h-6 rounded text-text-muted opacity-0 group-hover/frontmatter:opacity-100 focus-visible:opacity-100 hover:text-red-500 hover:bg-red-500/10 transition-all cursor-pointer outline-none focus-visible:ring-1 focus-visible:ring-red-500/40"
        >
          <TrashIcon className="w-3.5 h-3.5 stroke-[1.7]" />
        </button>
      )}
      <pre data-frontmatter="" className="frontmatter">
        {/* @ts-expect-error - "code" is a valid intrinsic element for NodeViewContent */}
        <NodeViewContent as="code" />
      </pre>
    </NodeViewWrapper>
  );
}

export const Frontmatter = Node.create({
  name: "frontmatter",
  group: "block",
  content: "text*",
  marks: "",
  code: true,
  defining: true,
  isolating: true,

  parseHTML() {
    return [{ tag: "pre[data-frontmatter]", preserveWhitespace: "full" as const }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "pre",
      { ...HTMLAttributes, "data-frontmatter": "", class: "frontmatter" },
      ["code", 0],
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(FrontmatterView);
  },

  addKeyboardShortcuts() {
    return {
      Backspace: () => {
        const { empty, $anchor } = this.editor.state.selection;
        if (
          !empty ||
          $anchor.parent.type.name !== this.name ||
          $anchor.parent.textContent.length > 0
        ) {
          return false;
        }
        return this.editor.commands.deleteNode(this.name);
      },
    };
  },

  markdownTokenName: "frontmatter",

  markdownTokenizer: {
    name: "frontmatter",
    level: "block" as const,
    start: "---",
    tokenize(src: string, tokens: MarkdownToken[]) {
      if (tokens.length > 0) return undefined;
      const match = src.match(
        /^(?:\ufeff)?---[ \t]*\r?\n([\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/,
      );
      if (!match) return undefined;
      return {
        type: "frontmatter",
        raw: match[0],
        text: (match[1] ?? "").replace(/\r?\n$/, ""),
      };
    },
  },

  parseMarkdown(token: MarkdownToken, helpers) {
    return helpers.createNode(
      "frontmatter",
      {},
      token.text ? [helpers.createTextNode(token.text)] : [],
    );
  },

  renderMarkdown(node: JSONContent, helpers) {
    const content = node.content
      ? helpers.renderChildren(node.content).replace(/\n$/, "")
      : "";
    return `---\n${content}\n---`;
  },
});
