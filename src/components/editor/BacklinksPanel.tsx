import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { cleanTitle } from "../../lib/utils";
import { BracketsIcon } from "../icons";

export interface BacklinkItem {
  id: string;
  title: string;
  snippet: string;
}

interface BacklinksPanelProps {
  noteId: string;
  noteTitle: string;
  notesVersion: number;
  onSelectNote: (id: string) => void;
}

export function BacklinksPanel({
  noteId,
  noteTitle,
  notesVersion,
  onSelectNote,
}: BacklinksPanelProps) {
  const [backlinks, setBacklinks] = useState<BacklinkItem[]>([]);

  useEffect(() => {
    let active = true;
    const cleaned = cleanTitle(noteTitle).trim();
    if (!noteId || !cleaned) {
      setBacklinks([]);
      return;
    }

    invoke<BacklinkItem[]>("get_backlinks", {
      noteId,
      noteTitle: cleaned,
    })
      .then((items) => {
        if (active) setBacklinks(items);
      })
      .catch(() => {
        if (active) setBacklinks([]);
      });

    return () => {
      active = false;
    };
  }, [noteId, noteTitle, notesVersion]);

  if (backlinks.length === 0) return null;

  return (
    <section
      data-backlinks
      className="mx-auto px-6 pb-16 pt-6"
      style={{ maxWidth: "var(--editor-max-width, 48rem)" }}
    >
      <div className="border-t border-border pt-5">
        <div className="flex items-center gap-1.5 text-xs font-medium text-text-muted mb-2.5 select-none">
          <BracketsIcon className="w-3.5 h-3.5 stroke-[1.6]" />
          <span>
            Linked from {backlinks.length}{" "}
            {backlinks.length === 1 ? "note" : "notes"}
          </span>
        </div>
        <div className="grid gap-1.5">
          {backlinks.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectNote(item.id)}
              className="w-full text-left px-3 py-2 rounded-lg border border-border bg-bg-secondary/50 hover:bg-bg-muted transition-colors cursor-pointer"
            >
              <div className="text-sm font-medium text-text truncate">
                {cleanTitle(item.title)}
              </div>
              {item.snippet && (
                <div className="text-xs text-text-muted truncate mt-0.5">
                  {item.snippet}
                </div>
              )}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
