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
import { TrashIcon } from "../icons";

export type CalloutVariant = "note" | "tip" | "warning" | "info";

const VARIANTS: { id: CalloutVariant; label: string; badge: string }[] = [
  { id: "note", label: "Note", badge: "NOTE" },
  { id: "tip", label: "Tip", badge: "TIP" },
  { id: "warning", label: "Warning", badge: "WARNING" },
  { id: "info", label: "Info", badge: "INFO" },
];

function CalloutIcon({ variant }: { variant: CalloutVariant }) {
  const cls = "w-3.5 h-3.5 stroke-[1.8] shrink-0";
  if (variant === "tip") {
    return (
      <svg className={cls} fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeLinecap="round" strokeLinejoin="round">
        <path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5" />
        <path d="M9 18h6" />
        <path d="M10 22h4" />
      </svg>
    );
  }
  if (variant === "warning") {
    return (
      <svg className={cls} fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeLinecap="round" strokeLinejoin="round">
        <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
        <path d="M12 9v4" />
        <path d="M12 17h.01" />
      </svg>
    );
  }
  if (variant === "info") {
    return (
      <svg className={cls} fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="10" />
        <path d="M12 16v-4" />
        <path d="M12 8h.01" />
      </svg>
    );
  }
  return (
    <svg className={cls} fill="none" stroke="currentColor" viewBox="0 0 24 24" strokeLinecap="round" strokeLinejoin="round">
      <path d="M16 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8Z" />
      <path d="M15 3v4a2 2 0 0 0 2 2h4" />
    </svg>
  );
}

function CalloutView({
  node,
  updateAttributes,
  deleteNode,
  editor,
}: ReactNodeViewProps) {
  const variant = (node.attrs.calloutType || "note") as CalloutVariant;
  const current = VARIANTS.find((v) => v.id === variant) ?? VARIANTS[0];

  const cycleVariant = () => {
    if (!editor.isEditable) return;
    const idx = VARIANTS.findIndex((v) => v.id === variant);
    const next = VARIANTS[(idx + 1) % VARIANTS.length];
    updateAttributes({ calloutType: next.id });
  };

  const labelColor =
    variant === "warning"
      ? "var(--color-callout-warning)"
      : variant === "info"
        ? "var(--color-callout-info)"
        : variant === "tip"
          ? "var(--color-accent)"
          : "var(--color-text-muted)";

  return (
    <NodeViewWrapper
      className="alderpad-callout group/callout"
      data-callout-type={variant}
    >
      <div
        contentEditable={false}
        className="flex items-center justify-between mb-1 select-none"
      >
        <button
          type="button"
          disabled={!editor.isEditable}
          onClick={cycleVariant}
          onMouseDown={(e) => e.preventDefault()}
          title="Click to switch callout style (Note / Tip / Warning / Info)"
          style={{ color: labelColor }}
          className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-tight hover:opacity-85 rounded px-1 -ml-1 py-0.5 transition-opacity cursor-pointer disabled:cursor-default disabled:hover:opacity-100 outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
        >
          <CalloutIcon variant={variant} />
          {current.label}
        </button>
        {editor.isEditable && (
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              deleteNode();
              editor.commands.focus();
            }}
            title="Remove callout"
            aria-label="Remove callout"
            className="alderpad-block-remove inline-flex items-center justify-center w-6 h-6 -mr-1 rounded text-text-muted opacity-0 group-hover/callout:opacity-100 focus-visible:opacity-100 hover:text-red-500 hover:bg-red-500/10 transition-all cursor-pointer outline-none focus-visible:ring-1 focus-visible:ring-red-500/40"
          >
            <TrashIcon className="w-3.5 h-3.5 stroke-[1.7]" />
          </button>
        )}
      </div>
      <NodeViewContent className="alderpad-callout-content" />
    </NodeViewWrapper>
  );
}

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    callout: {
      insertCallout: (variant?: CalloutVariant) => ReturnType;
    };
  }
}

export function matchCalloutBlock(
  src: string,
): { raw: string; variant: CalloutVariant; body: string } | null {
  const match = src.match(
    /^> \[!(NOTE|TIP|WARNING|INFO)\][ \t]*(?:\r?\n|$)((?:> ?[^\r\n]*(?:\r?\n|$))*)/i,
  );
  if (!match) return null;
  const variant = match[1].toLowerCase() as CalloutVariant;
  const body = (match[2] || "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.replace(/^> ?/, ""))
    .join("\n")
    .trim();
  return { raw: match[0], variant, body };
}

export const Callout = Node.create({
  name: "callout",
  group: "block",
  content: "block+",
  defining: true,

  addAttributes() {
    return {
      calloutType: {
        default: "note",
        parseHTML: (el) => el.getAttribute("data-callout-type") || "note",
        renderHTML: (attrs) => ({
          "data-callout-type": attrs.calloutType || "note",
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-callout-type]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, { class: "alderpad-callout" }),
      0,
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(CalloutView);
  },

  addCommands() {
    return {
      insertCallout:
        (variant: CalloutVariant = "note") =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            attrs: { calloutType: variant },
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

  markdownTokenName: "callout",

  markdownTokenizer: {
    name: "callout",
    level: "block" as const,
    start: (src: string) => {
      const idx = src.search(/^> \[!(NOTE|TIP|WARNING|INFO)\]/im);
      return idx >= 0 ? idx : -1;
    },
    tokenize(src: string, _tokens: MarkdownToken[], lexer) {
      const matched = matchCalloutBlock(src);
      if (!matched) return undefined;
      return {
        type: "callout",
        raw: matched.raw,
        calloutType: matched.variant,
        tokens: lexer.blockTokens(matched.body || " "),
      };
    },
  },

  parseMarkdown(token: MarkdownToken & { calloutType?: string }, helpers) {
    const children = helpers.parseChildren(token.tokens || []);
    return helpers.createNode(
      "callout",
      { calloutType: token.calloutType || "note" },
      children.length > 0 ? children : [helpers.createNode("paragraph")],
    );
  },

  renderMarkdown(node: JSONContent, helpers) {
    const badge = String(node.attrs?.calloutType || "note").toUpperCase();
    const inner = helpers.renderChildren(node, "\n\n").trim();
    const quoted = inner
      .split("\n")
      .map((line) => (line ? `> ${line}` : ">"))
      .join("\n");
    return `> [!${badge}]\n${quoted}`;
  },
});
