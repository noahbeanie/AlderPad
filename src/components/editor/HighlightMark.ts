import {
  Mark,
  markInputRule,
  mergeAttributes,
  type JSONContent,
  type MarkdownToken,
} from "@tiptap/core";

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    alderpadHighlight: {
      setHighlight: () => ReturnType;
      toggleHighlight: () => ReturnType;
      unsetHighlight: () => ReturnType;
    };
  }
}

export const HighlightMark = Mark.create({
  name: "alderpadHighlight",

  parseHTML() {
    return [{ tag: "mark" }];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      "mark",
      mergeAttributes(HTMLAttributes, { class: "alderpad-highlight" }),
      0,
    ];
  },

  addCommands() {
    return {
      setHighlight:
        () =>
        ({ commands }) =>
          commands.setMark(this.name),
      toggleHighlight:
        () =>
        ({ commands }) =>
          commands.toggleMark(this.name),
      unsetHighlight:
        () =>
        ({ commands }) =>
          commands.unsetMark(this.name),
    };
  },

  addKeyboardShortcuts() {
    return {
      "Mod-Shift-h": () => this.editor.commands.toggleHighlight(),
    };
  },

  addInputRules() {
    return [
      markInputRule({
        find: /(?:^|\s)(==([^=]+)==)$/,
        type: this.type,
      }),
    ];
  },

  markdownTokenName: "alderpadHighlight",

  markdownTokenizer: {
    name: "alderpadHighlight",
    level: "inline" as const,
    start: "==",
    tokenize(src: string, _tokens: MarkdownToken[], lexer) {
      const match = src.match(/^==([^=\n]+)==/);
      if (!match) return undefined;
      return {
        type: "alderpadHighlight",
        raw: match[0],
        text: match[1],
        tokens: lexer.inlineTokens(match[1]),
      };
    },
  },

  parseMarkdown(token: MarkdownToken, helpers) {
    return helpers.applyMark(
      "alderpadHighlight",
      helpers.parseInline(token.tokens || []),
    );
  },

  renderMarkdown(node: JSONContent, helpers) {
    return `==${helpers.renderChildren(node)}==`;
  },
});
