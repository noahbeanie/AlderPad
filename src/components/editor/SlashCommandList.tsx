import { forwardRef } from "react";
import type { SlashCommandItem } from "./SlashCommand";
import {
  SuggestionList,
  type SuggestionListRef,
} from "./SuggestionList";

export type SlashCommandListRef = SuggestionListRef;

interface SlashCommandListProps {
  items: SlashCommandItem[];
  command: (item: SlashCommandItem) => void;
}

export const SlashCommandList = forwardRef<
  SlashCommandListRef,
  SlashCommandListProps
>(({ items, command }, ref) => (
  <SuggestionList
    ref={ref}
    items={items}
    command={command}
    itemKey={(item) => item.title}
    getCategory={(item) => item.category}
    renderItem={(item) => (
      <div className="flex items-center gap-2.5 min-w-52">
        <div className="w-7 h-7 rounded-md bg-bg-muted flex items-center justify-center shrink-0 text-text-muted [&_svg]:stroke-[1.6]">
          {item.icon}
        </div>
        <div className="flex flex-col min-w-0">
          <span className="text-sm leading-tight font-medium truncate">
            {item.title}
          </span>
          <span className="text-[11px] leading-tight text-text-muted truncate mt-0.5">
            {item.description}
          </span>
        </div>
      </div>
    )}
  />
));
SlashCommandList.displayName = "SlashCommandList";
