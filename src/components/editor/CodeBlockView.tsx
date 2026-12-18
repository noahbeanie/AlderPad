import { useCallback } from "react";
import { NodeViewWrapper, NodeViewContent } from "@tiptap/react";
import type { ReactNodeViewProps } from "@tiptap/react";
import { SUPPORTED_LANGUAGES } from "./lowlight";
import { ChevronDownIcon, TrashIcon } from "../icons";
import { CodeCopyButton } from "../ui";

const btnClass =
  "inline-flex items-center gap-1 text-xs h-6 px-1.5 text-text-muted rounded cursor-pointer transition-colors hover:text-text hover:bg-bg-emphasis";

const LANGUAGE_ALIASES: Record<string, string> = {
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  ts: "typescript",
  tsx: "typescript",
  py: "python",
  python3: "python",
  rs: "rust",
  xml: "html",
  htm: "html",
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  console: "bash",
  md: "markdown",
  yml: "yaml",
  golang: "go",
  "c++": "cpp",
  cxx: "cpp",
  cc: "cpp",
  h: "c",
  rb: "ruby",
  docker: "dockerfile",
  plaintext: "",
  text: "",
  txt: "",
  plain: "",
};

const SUPPORTED_LANGUAGE_VALUES = new Set(
  SUPPORTED_LANGUAGES.map((lang) => lang.value),
);

function normalizeLanguage(raw: string | null | undefined): string {
  const lower = (raw || "").trim().toLowerCase();
  if (!lower) return "";
  if (lower in LANGUAGE_ALIASES) return LANGUAGE_ALIASES[lower];
  return lower;
}

export function CodeBlockView({
  node,
  updateAttributes,
  deleteNode,
  editor,
}: ReactNodeViewProps) {
  const language = normalizeLanguage(node.attrs.language);
  const isCustomLanguage =
    Boolean(language) && !SUPPORTED_LANGUAGE_VALUES.has(language);
  const codeContent = node.textContent;

  const handleLanguageChange = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      updateAttributes({ language: e.target.value });
    },
    [updateAttributes],
  );

  const handleDelete = useCallback(() => {
    deleteNode();
    editor.commands.focus();
  }, [deleteNode, editor]);

  return (
    <NodeViewWrapper className="code-block-wrapper" as="div">
      <div className="code-block-language-selector" contentEditable={false}>
        <CodeCopyButton text={codeContent} className={btnClass} />
        <div className="relative flex items-center h-6">
          <select
            value={language}
            onChange={handleLanguageChange}
            aria-label="Code block language"
            className="appearance-none bg-transparent text-text-muted text-xs h-6 cursor-pointer outline-none pr-4 pl-1.5 rounded hover:bg-bg-emphasis focus-visible:ring-2 focus-visible:ring-accent/50 transition-colors"
          >
            {SUPPORTED_LANGUAGES.map((lang) => (
              <option
                key={lang.value}
                value={lang.value}
                className="bg-bg text-text"
              >
                {lang.label}
              </option>
            ))}
            {isCustomLanguage && (
              <option value={language} className="bg-bg text-text">
                {language}
              </option>
            )}
          </select>
          <ChevronDownIcon className="w-3.25 h-3.25 stroke-[1.7] absolute right-1.25 top-1/2 -translate-y-1/2 pointer-events-none text-text-muted" />
        </div>
        {editor.isEditable && (
          <>
            <div className="w-px h-3.5 bg-border mx-0.5" />
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleDelete}
              title="Remove code block"
              aria-label="Remove code block"
              className="alderpad-block-remove inline-flex items-center justify-center w-6 h-6 rounded text-text-muted hover:text-red-500 hover:bg-red-500/10 transition-colors cursor-pointer outline-none focus-visible:ring-1 focus-visible:ring-red-500/40"
            >
              <TrashIcon className="w-3.5 h-3.5 stroke-[1.7]" />
            </button>
          </>
        )}
      </div>
      <pre>
        {/* @ts-expect-error - "code" is a valid intrinsic element for NodeViewContent */}
        <NodeViewContent as="code" />
      </pre>
    </NodeViewWrapper>
  );
}
