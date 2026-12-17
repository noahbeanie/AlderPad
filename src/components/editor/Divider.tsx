import HorizontalRule from "@tiptap/extension-horizontal-rule";
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type ReactNodeViewProps,
} from "@tiptap/react";
import { TrashIcon } from "../icons";

function DividerView({ deleteNode, editor, selected }: ReactNodeViewProps) {
  return (
    <NodeViewWrapper
      as="div"
      className={`alderpad-divider-wrapper group/divider ${selected ? "is-selected" : ""}`}
      contentEditable={false}
    >
      <hr />
      {editor.isEditable && (
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => {
            e.stopPropagation();
            deleteNode();
            editor.commands.focus();
          }}
          title="Remove divider"
          aria-label="Remove divider"
          className="alderpad-block-remove absolute right-0 top-1/2 -translate-y-1/2 inline-flex items-center justify-center w-6 h-6 rounded-md bg-bg border border-border text-text-muted opacity-0 group-hover/divider:opacity-100 focus-visible:opacity-100 hover:text-red-500 hover:border-red-500/35 hover:bg-bg-secondary transition-all cursor-pointer shadow-xs outline-none focus-visible:ring-1 focus-visible:ring-red-500/40"
        >
          <TrashIcon className="w-3.5 h-3.5 stroke-[1.7]" />
        </button>
      )}
    </NodeViewWrapper>
  );
}

export const Divider = HorizontalRule.extend({
  addNodeView() {
    return ReactNodeViewRenderer(DividerView);
  },
});
