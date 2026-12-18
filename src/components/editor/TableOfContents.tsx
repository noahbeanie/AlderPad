import { useEffect, useState, useCallback } from "react";
import type { Editor as TiptapEditor } from "@tiptap/react";
import { cn } from "../../lib/utils";

interface TocHeading {
  id: string;
  level: number;
  text: string;
  pos: number;
}

interface TableOfContentsProps {
  editor: TiptapEditor | null;
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
}

export function TableOfContents({
  editor,
  scrollContainerRef,
}: TableOfContentsProps) {
  const [headings, setHeadings] = useState<TocHeading[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);

  const extractHeadings = useCallback(() => {
    if (!editor) {
      setHeadings([]);
      return;
    }
    const found: TocHeading[] = [];
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "heading" && node.attrs.level <= 3) {
        const text = node.textContent.trim();
        if (text) {
          found.push({
            id: `${pos}-${text}`,
            level: node.attrs.level as number,
            text,
            pos,
          });
        }
      }
    });
    setHeadings(found);
  }, [editor]);

  useEffect(() => {
    if (!editor) return;
    extractHeadings();
    editor.on("update", extractHeadings);
    return () => {
      editor.off("update", extractHeadings);
    };
  }, [editor, extractHeadings]);

  const scrollToHeading = useCallback(
    (heading: TocHeading, index: number) => {
      if (!editor) return;
      setActiveIndex(index);
      try {
        const dom = editor.view.nodeDOM(heading.pos);
        const el =
          dom instanceof HTMLElement ? dom : dom?.parentElement ?? null;
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      } catch {
        // Fallback if pos shifted
      }
    },
    [editor],
  );

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container || !editor || headings.length === 0) return;

    const handleScroll = () => {
      const containerTop = container.getBoundingClientRect().top;
      let current = 0;
      for (let i = 0; i < headings.length; i++) {
        try {
          const dom = editor.view.nodeDOM(headings[i].pos);
          if (dom instanceof HTMLElement) {
            const rect = dom.getBoundingClientRect();
            // Skip hidden headings (e.g., inside collapsed toggle blocks where rect is 0x0)
            if (rect.width === 0 && rect.height === 0) continue;
            if (rect.top - containerTop <= 80) {
              current = i;
            }
          }
        } catch {
          // ignore
        }
      }
      setActiveIndex(current);
    };

    handleScroll();
    container.addEventListener("scroll", handleScroll, { passive: true });
    return () => container.removeEventListener("scroll", handleScroll);
  }, [editor, headings, scrollContainerRef]);

  return (
    <aside
      data-toc-rail
      className="hidden lg:flex flex-col w-52 shrink-0 border-l border-border bg-bg-secondary/40 px-3 py-5 overflow-y-auto select-none"
    >
      <div className="text-[11px] font-semibold uppercase tracking-wider text-text-muted mb-2.5 px-1.5">
        Outline
      </div>
      {headings.length === 0 ? (
        <p className="text-xs text-text-muted px-1.5 leading-relaxed">
          Add headings (H1–H3) to see a quick outline here.
        </p>
      ) : (
        <nav aria-label="Outline" className="space-y-0.5">
          {headings.map((h, idx) => (
            <button
              key={h.id}
              type="button"
              aria-current={idx === activeIndex ? "location" : undefined}
              onClick={() => scrollToHeading(h, idx)}
              style={{ paddingLeft: `${(h.level - 1) * 10 + 8}px` }}
              className={cn(
                "w-full text-left py-1 pr-2 rounded text-xs truncate transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50",
                idx === activeIndex
                  ? "bg-bg-muted text-accent font-medium"
                  : "text-text-muted hover:text-text hover:bg-bg-muted/60",
              )}
              title={h.text}
            >
              {h.text}
            </button>
          ))}
        </nav>
      )}
    </aside>
  );
}
