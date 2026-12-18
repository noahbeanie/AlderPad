export function plainTextFromMarkdown(markdown: string): string {
  let fence: { char: string; len: number } | null = null;
  const lines = markdown.split(/\r?\n/);
  const plainLines = lines.map((line) => {
    let text = line;

    const fenceMatch = text.match(/^\s*(`{3,}|~{3,})(.*)$/);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      const ch = marker[0];
      const len = marker.length;
      const rest = fenceMatch[2];
      if (!fence) {
        if (ch === "~" || !rest.includes("`")) {
          fence = { char: ch, len };
          return "";
        }
      } else if (ch === fence.char && len >= fence.len && rest.trim() === "") {
        fence = null;
        return "";
      }
    }

    if (fence) {
      return text;
    }

    text = text.replace(/^\s{0,3}#{1,6}\s+/, "");
    text = text.replace(/^\s{0,3}>\s?/, "");
    text = text.replace(/^\s*([-*+]\s+|\d+\.\s+)/, "");
    text = text.replace(/^\s*([*-_])\1{2,}\s*$/, "");

    text = text.replace(/!\[(.*?)\]\([^)]*\)/g, "$1");
    text = text.replace(/\[(.+?)\]\([^)]*\)/g, "$1");

    // Protect inline code spans before stripping emphasis markers
    const codeSpans: string[] = [];
    text = text.replace(/`([^`]+)`/g, (_, code: string) => {
      const idx = codeSpans.push(code) - 1;
      return `\uE000CODE${idx}\uE001`;
    });

    text = text.replace(/\*\*(.+?)\*\*/g, "$1");
    text = text.replace(/(?<!\w)__(.+?)__(?!\w)/g, "$1");
    text = text.replace(/\*(.+?)\*/g, "$1");
    text = text.replace(/(?<!\w)_(.+?)_(?!\w)/g, "$1");
    text = text.replace(/~~(.+?)~~/g, "$1");

    text = text.replace(/\uE000CODE(\d+)\uE001/g, (_, idx: string) => codeSpans[Number(idx)] ?? "");

    return text;
  });

  return plainLines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
