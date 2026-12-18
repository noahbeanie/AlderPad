import { useState, useEffect, useRef, useMemo } from "react";

interface EmojiEntry {
  emoji: string;
  label: string;
  keywords: string[];
}

const EMOJIS: EmojiEntry[] = [
  // Status & Tasks
  { emoji: "✅", label: "Check mark", keywords: ["done", "check", "complete", "yes", "ok"] },
  { emoji: "☑️", label: "Ballot check", keywords: ["checkbox", "todo", "task", "done"] },
  { emoji: "⏳", label: "Hourglass", keywords: ["waiting", "pending", "time", "in progress"] },
  { emoji: "🚧", label: "Construction", keywords: ["wip", "work in progress", "building"] },
  { emoji: "🟢", label: "Green circle", keywords: ["green", "done", "go", "healthy", "status"] },
  { emoji: "🟡", label: "Yellow circle", keywords: ["yellow", "in progress", "caution", "status"] },
  { emoji: "🔴", label: "Red circle", keywords: ["red", "blocked", "stop", "urgent", "status"] },
  { emoji: "⚪", label: "White circle", keywords: ["white", "todo", "open", "neutral", "status"] },

  // Highlights & Alerts
  { emoji: "⚠️", label: "Warning", keywords: ["warning", "alert", "caution", "risk"] },
  { emoji: "❗", label: "Exclamation", keywords: ["important", "urgent", "alert", "bang"] },
  { emoji: "❓", label: "Question", keywords: ["question", "ask", "unknown", "help"] },
  { emoji: "💡", label: "Light bulb", keywords: ["idea", "tip", "insight", "bulb"] },
  { emoji: "📌", label: "Pushpin", keywords: ["pin", "important", "note", "bookmark"] },
  { emoji: "🔖", label: "Bookmark", keywords: ["bookmark", "save", "reference", "tag"] },
  { emoji: "🏷️", label: "Label", keywords: ["tag", "label", "category"] },
  { emoji: "🚩", label: "Flag", keywords: ["flag", "milestone", "issue", "blocker"] },

  // Work & Planning
  { emoji: "🎯", label: "Target", keywords: ["goal", "target", "focus", "okr", "aim"] },
  { emoji: "🚀", label: "Rocket", keywords: ["launch", "ship", "release", "fast", "rocket"] },
  { emoji: "📅", label: "Calendar", keywords: ["date", "schedule", "calendar", "meeting"] },
  { emoji: "⏰", label: "Alarm clock", keywords: ["time", "deadline", "reminder", "clock"] },
  { emoji: "📝", label: "Memo", keywords: ["note", "write", "memo", "draft"] },
  { emoji: "📋", label: "Clipboard", keywords: ["clipboard", "list", "plan", "summary"] },
  { emoji: "📎", label: "Paperclip", keywords: ["attach", "file", "attachment", "clip"] },
  { emoji: "🔗", label: "Link", keywords: ["link", "url", "chain", "reference"] },

  // Organization & Docs
  { emoji: "📁", label: "Folder", keywords: ["folder", "directory", "files"] },
  { emoji: "📄", label: "Document", keywords: ["page", "doc", "file", "document"] },
  { emoji: "📚", label: "Books", keywords: ["docs", "reading", "research", "books", "wiki"] },
  { emoji: "🔍", label: "Magnifying glass", keywords: ["search", "find", "investigate", "look"] },
  { emoji: "📊", label: "Bar chart", keywords: ["metrics", "data", "analytics", "chart", "report"] },
  { emoji: "📈", label: "Chart increasing", keywords: ["growth", "up", "trend", "metrics"] },
  { emoji: "📉", label: "Chart decreasing", keywords: ["down", "drop", "decline", "metrics"] },
  { emoji: "💰", label: "Money bag", keywords: ["budget", "cost", "price", "money", "finance"] },

  // Tech & Dev
  { emoji: "🐛", label: "Bug", keywords: ["bug", "issue", "defect", "debug"] },
  { emoji: "🔧", label: "Wrench", keywords: ["fix", "tool", "config", "settings", "wrench"] },
  { emoji: "⚙️", label: "Gear", keywords: ["settings", "system", "gear", "config"] },
  { emoji: "🔒", label: "Locked", keywords: ["security", "private", "lock", "auth"] },
  { emoji: "🔑", label: "Key", keywords: ["key", "access", "secret", "password", "token"] },
  { emoji: "🧪", label: "Test tube", keywords: ["test", "experiment", "lab", "qa"] },
  { emoji: "📦", label: "Package", keywords: ["package", "release", "box", "bundle", "ship"] },
  { emoji: "⚡", label: "High voltage", keywords: ["fast", "performance", "zap", "lightning", "quick"] },

  // People & Communication
  { emoji: "💬", label: "Speech balloon", keywords: ["comment", "chat", "discuss", "feedback"] },
  { emoji: "📣", label: "Megaphone", keywords: ["announcement", "update", "news", "broadcast"] },
  { emoji: "📧", label: "Email", keywords: ["email", "mail", "message", "inbox"] },
  { emoji: "📞", label: "Phone", keywords: ["call", "phone", "meeting", "contact"] },
  { emoji: "👥", label: "People", keywords: ["team", "group", "meeting", "people", "users"] },
  { emoji: "🤝", label: "Handshake", keywords: ["agreement", "deal", "partner", "align"] },
  { emoji: "👀", label: "Eyes", keywords: ["review", "look", "watch", "eyes"] },
  { emoji: "🧠", label: "Brain", keywords: ["think", "brainstorm", "smart", "ai", "memory"] },

  // Reactions & Energy
  { emoji: "👍", label: "Thumbs up", keywords: ["yes", "approve", "good", "like", "agree"] },
  { emoji: "👎", label: "Thumbs down", keywords: ["no", "disagree", "bad", "reject"] },
  { emoji: "👏", label: "Clapping", keywords: ["congrats", "win", "applause", "great"] },
  { emoji: "🎉", label: "Party popper", keywords: ["celebrate", "win", "launch", "tada", "party"] },
  { emoji: "🔥", label: "Fire", keywords: ["hot", "fire", "urgent", "lit", "priority"] },
  { emoji: "✨", label: "Sparkles", keywords: ["new", "polish", "magic", "ai", "sparkles"] },
  { emoji: "⭐", label: "Star", keywords: ["star", "favorite", "featured", "best"] },
  { emoji: "❤️", label: "Red heart", keywords: ["love", "heart", "favorite", "like"] },

  // Arrows & Symbols
  { emoji: "➡️", label: "Right arrow", keywords: ["arrow", "next", "right", "forward"] },
  { emoji: "⬅️", label: "Left arrow", keywords: ["arrow", "back", "left"] },
  { emoji: "⬆️", label: "Up arrow", keywords: ["arrow", "up", "increase"] },
  { emoji: "⬇️", label: "Down arrow", keywords: ["arrow", "down", "decrease"] },
  { emoji: "🔄", label: "Cycle arrows", keywords: ["sync", "refresh", "repeat", "loop", "recurring"] },
  { emoji: "➕", label: "Plus", keywords: ["add", "plus", "new"] },
  { emoji: "➖", label: "Minus", keywords: ["remove", "minus", "less"] },
  { emoji: "❌", label: "Cross mark", keywords: ["no", "cancel", "fail", "wrong", "delete"] },

  // Nature & AlderPad vibes
  { emoji: "🍃", label: "Leaf fluttering", keywords: ["leaf", "alder", "nature", "calm", "green"] },
  { emoji: "🌿", label: "Herb", keywords: ["leaf", "plant", "alder", "green", "fresh"] },
  { emoji: "🌲", label: "Evergreen tree", keywords: ["tree", "forest", "woodland", "alder"] },
  { emoji: "☕", label: "Hot beverage", keywords: ["coffee", "tea", "break", "morning"] },
  { emoji: "🧭", label: "Compass", keywords: ["direction", "roadmap", "explore", "guide"] },
  { emoji: "🏆", label: "Trophy", keywords: ["win", "award", "goal", "milestone"] },
  { emoji: "🛡️", label: "Shield", keywords: ["protect", "security", "safe", "guard"] },
  { emoji: "🎨", label: "Artist palette", keywords: ["design", "art", "ui", "theme", "color"] },
];

const COLUMNS = 8;

interface EmojiPickerProps {
  onSelect: (emoji: string) => void;
  onCancel: () => void;
}

export function EmojiPicker({ onSelect, onCancel }: EmojiPickerProps) {
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return EMOJIS;
    return EMOJIS.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.keywords.some((kw) => kw.includes(q)),
    );
  }, [query]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    const timer = window.setTimeout(() => inputRef.current?.focus(), 10);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const activeEl = gridRef.current?.querySelector(
      `[data-emoji-index="${selectedIndex}"]`,
    );
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onCancel();
      return;
    }
    if (filtered.length === 0) return;

    if (e.key === "ArrowRight") {
      e.preventDefault();
      setSelectedIndex((i) => (i + 1) % filtered.length);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      setSelectedIndex((i) => (i - 1 + filtered.length) % filtered.length);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex((i) => Math.min(filtered.length - 1, i + COLUMNS));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((i) => Math.max(0, i - COLUMNS));
    } else if (e.key === "Enter") {
      e.preventDefault();
      e.stopPropagation();
      const chosen = filtered[selectedIndex];
      if (chosen) onSelect(chosen.emoji);
    }
  };

  const activeItem = filtered[selectedIndex];

  return (
    <div
      className="w-68 bg-bg border border-border rounded-lg shadow-lg p-2 flex flex-col gap-2"
      onKeyDown={handleKeyDown}
    >
      <input
        ref={inputRef}
        type="text"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search emoji..."
        autoComplete="off"
        spellCheck={false}
        className="w-full px-2.5 py-1.5 text-sm bg-bg-secondary border border-border rounded-md outline-none focus:border-accent/60 text-text placeholder:text-text-muted/60"
      />
      {filtered.length === 0 ? (
        <div className="py-5 text-center text-xs text-text-muted">
          No matching emoji
        </div>
      ) : (
      <div
        ref={gridRef}
        className="grid grid-cols-8 gap-0.5 max-h-48 overflow-y-auto"
      >
        {filtered.map((item, idx) => (
          <button
            key={`${item.emoji}-${item.label}`}
            data-emoji-index={idx}
            type="button"
            title={item.label}
            onMouseEnter={() => setSelectedIndex(idx)}
            onClick={() => onSelect(item.emoji)}
            className={`w-7.5 h-7.5 rounded-md flex items-center justify-center text-base transition-colors cursor-pointer ${
              idx === selectedIndex
                ? "bg-bg-emphasis ring-1 ring-accent/40"
                : "hover:bg-bg-muted"
            }`}
          >
            {item.emoji}
          </button>
        ))}
      </div>
      )}
      <div className="flex items-center justify-between text-[11px] text-text-muted px-1 pt-1 border-t border-border">
        <span className="truncate">{activeItem ? activeItem.label : ""}</span>
        <span className="shrink-0">Enter to insert</span>
      </div>
    </div>
  );
}
