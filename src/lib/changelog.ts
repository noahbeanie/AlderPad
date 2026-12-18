export interface ChangelogEntry {
  version: string;
  date?: string;
  body: string;
  isUpcoming?: boolean;
}

/**
 * Parse a Keep-a-Changelog style markdown file into ordered version entries.
 * Recognizes headings like `## [0.1.7] - 2026-12-17`, `## 0.1.7 - 2026-12-17`, or `## [0.1.7]`.
 */
export function parseChangelog(markdown: string): ChangelogEntry[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const entries: ChangelogEntry[] = [];
  let current: { version: string; date?: string; lines: string[] } | null =
    null;

  const headingRegex =
    /^##\s+\[?v?([^\]\s]+)\]?(?:\([^)]+\))?(?:\s+[-–—]\s+(\S+))?(?:\s+.*)?$/;

  const linkDefRegex = /^\[[^\]]+\]:\s+\S+/;

  const flush = () => {
    if (!current) return;
    entries.push({
      version: current.version,
      date: current.date,
      body: current.lines.join("\n").trim(),
    });
    current = null;
  };

  for (const line of lines) {
    const match = line.match(headingRegex);
    if (match) {
      flush();
      const version = match[1];
      // Skip placeholder Unreleased heading if present
      if (version.toLowerCase() === "unreleased") continue;
      current = {
        version,
        date: match[2],
        lines: [],
      };
      continue;
    }

    if (current && !linkDefRegex.test(line.trim())) {
      current.lines.push(line);
    }
  }

  flush();
  return entries;
}
