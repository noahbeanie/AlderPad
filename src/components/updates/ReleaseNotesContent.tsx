import type { ReactNode } from "react";

/** Format an ISO-8601 date or timestamp into a short, readable local date. */
export function formatReleaseDate(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  // Parse date-only strings (YYYY-MM-DD) as local midnight to avoid UTC off-by-one shifts
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
    ? `${trimmed}T00:00:00`
    : trimmed;
  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

/** Safely render inline **bold** and `code` spans without HTML injection. */
function renderInline(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      parts.push(
        <strong key={key++} className="font-semibold text-text">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith("`") && token.endsWith("`")) {
      parts.push(
        <code
          key={key++}
          className="font-mono text-[11.5px] px-1 py-0.25 rounded bg-bg-muted text-text"
        >
          {token.slice(1, -1)}
        </code>,
      );
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts;
}

/** Render simple CHANGELOG-style markdown (headings, bullets, paragraphs). */
export function ReleaseNotesContent({
  body,
  compact = false,
}: {
  body: string;
  compact?: boolean;
}) {
  const lines = body.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let listItems: string[] = [];
  let key = 0;

  const textSize = compact ? "text-xs leading-relaxed" : "text-[13.5px] leading-relaxed";
  const listGap = compact ? "space-y-1.5" : "space-y-2.5";

  const flushList = () => {
    if (listItems.length === 0) return;
    blocks.push(
      <ul key={key++} className={listGap}>
        {listItems.map((item, idx) => (
          <li
            key={idx}
            className={`flex items-start gap-2.5 ${textSize} text-text-muted`}
          >
            <span
              className={`${compact ? "mt-1.75 w-1 h-1" : "mt-2 w-1.5 h-1.5"} rounded-full bg-accent/80 shrink-0`}
              aria-hidden="true"
            />
            <span className="min-w-0 flex-1">{renderInline(item)}</span>
          </li>
        ))}
      </ul>,
    );
    listItems = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushList();
      continue;
    }

    const bulletMatch = line.match(/^[-*•]\s+(.*)$/);
    if (bulletMatch) {
      listItems.push(bulletMatch[1]);
      continue;
    }

    flushList();

    const headingMatch = line.match(/^#{1,4}\s+(.*)$/);
    if (headingMatch) {
      blocks.push(
        <h3
          key={key++}
          className="text-[11px] font-semibold uppercase tracking-[0.05em] text-text-muted pt-1.5 first:pt-0"
        >
          {renderInline(headingMatch[1])}
        </h3>,
      );
      continue;
    }

    blocks.push(
      <p key={key++} className={`${textSize} text-text-muted`}>
        {renderInline(line)}
      </p>,
    );
  }

  flushList();
  return <div className={compact ? "space-y-2" : "space-y-3"}>{blocks}</div>;
}
