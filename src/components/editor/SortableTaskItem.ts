import TaskItem from "@tiptap/extension-task-item";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

const TASK_AUTOSORT_META = "alderpad:taskAutoSort";
const taskAutoPromotePluginKey = new PluginKey<number | null>(
  "alderpadTaskAutoPromote",
);

/**
 * Compute the target child index (in the original sibling list before deletion)
 * when toggling a task item's checked state or promoting an unchecked item:
 * - Checking an item moves it to the very bottom of its task list (`childCount`).
 * - Unchecking / promoting an unchecked item moves it just before the first
 *   remaining checked sibling so unchecked items stay grouped above completed
 *   ones (returns `null` if no reordering is needed).
 */
export function computeCheckedMoveTargetIndex(
  checkedStates: boolean[],
  sourceIndex: number,
  nextChecked: boolean,
): number | null {
  const count = checkedStates.length;
  if (count <= 1 || sourceIndex < 0 || sourceIndex >= count) return null;

  if (nextChecked) {
    // Already at the bottom — no move needed
    if (sourceIndex === count - 1) return null;
    return count;
  }

  // Unchecking / promoting: place just before the first checked sibling (ignoring sourceIndex)
  let firstCheckedIndex = -1;
  for (let i = 0; i < count; i++) {
    if (i === sourceIndex) continue;
    if (checkedStates[i]) {
      firstCheckedIndex = i;
      break;
    }
  }

  if (firstCheckedIndex === -1) return null;
  // Already before the first checked item
  if (sourceIndex < firstCheckedIndex) return null;
  return firstCheckedIndex;
}

/**
 * Given sibling start positions, total list end position, source index, moved node size,
 * and `insertBeforeIndex` (0..=childCount in original coordinates), compute the exact
 * deletion range and adjusted post-deletion insertion offset for a ProseMirror transaction.
 * Returns `null` if the move is a no-op.
 */
export function computeTaskReorderTransaction(
  childPositions: number[],
  listEnd: number,
  sourceIndex: number,
  movedNodeSize: number,
  insertBeforeIndex: number,
): { from: number; to: number; insertPos: number } | null {
  const count = childPositions.length;
  if (
    count <= 1 ||
    sourceIndex < 0 ||
    sourceIndex >= count ||
    insertBeforeIndex < 0 ||
    insertBeforeIndex > count ||
    insertBeforeIndex === sourceIndex ||
    insertBeforeIndex === sourceIndex + 1
  ) {
    return null;
  }

  const from = childPositions[sourceIndex];
  const to = from + movedNodeSize;
  const rawInsertPos =
    insertBeforeIndex >= count ? listEnd : childPositions[insertBeforeIndex];
  const insertPos =
    rawInsertPos > from ? rawInsertPos - movedNodeSize : rawInsertPos;

  return { from, to, insertPos };
}

function getEnclosingTaskItem(
  doc: ProseMirrorNode,
  pos: number,
): {
  itemDepth: number;
  itemPos: number;
  itemNode: ProseMirrorNode;
  listDepth: number;
  listNode: ProseMirrorNode;
  sourceIndex: number;
  childPositions: number[];
  checkedStates: boolean[];
  listEnd: number;
} | null {
  const $pos = doc.resolve(pos);
  for (let d = $pos.depth; d > 0; d--) {
    const node = $pos.node(d);
    if (node.type.name === "taskItem") {
      const listDepth = d - 1;
      const listNode = $pos.node(listDepth);
      if (listNode.type.name !== "taskList") return null;

      const itemPos = $pos.before(d);
      const sourceIndex = $pos.index(listDepth);
      const childPositions: number[] = [];
      const checkedStates: boolean[] = [];
      let offset = $pos.start(listDepth);
      for (let i = 0; i < listNode.childCount; i++) {
        const child = listNode.child(i);
        childPositions.push(offset);
        checkedStates.push(Boolean(child.attrs.checked));
        offset += child.nodeSize;
      }

      return {
        itemDepth: d,
        itemPos,
        itemNode: node,
        listDepth,
        listNode,
        sourceIndex,
        childPositions,
        checkedStates,
        listEnd: offset,
      };
    }
  }
  return null;
}

function getPromotePlanForPos(doc: ProseMirrorNode, itemPos: number) {
  if (itemPos < 0 || itemPos >= doc.content.size) return null;
  const itemNode = doc.nodeAt(itemPos);
  if (!itemNode || itemNode.type.name !== "taskItem") return null;
  if (itemNode.attrs.checked) return null;
  if (itemNode.textContent.trim().length === 0) return null;

  const $pos = doc.resolve(itemPos);
  const parent = $pos.parent;
  if (parent.type.name !== "taskList" || parent.childCount <= 1) return null;

  const sourceIndex = $pos.index($pos.depth);
  const checkedStates: boolean[] = [];
  const childPositions: number[] = [];
  let offset = $pos.start($pos.depth);
  for (let i = 0; i < parent.childCount; i++) {
    const child = parent.child(i);
    checkedStates.push(Boolean(child.attrs.checked));
    childPositions.push(offset);
    offset += child.nodeSize;
  }
  const listEnd = offset;

  const targetIndex = computeCheckedMoveTargetIndex(
    checkedStates,
    sourceIndex,
    false,
  );
  if (targetIndex === null) return null;

  const plan = computeTaskReorderTransaction(
    childPositions,
    listEnd,
    sourceIndex,
    itemNode.nodeSize,
    targetIndex,
  );
  if (!plan) return null;

  return { itemNode, plan };
}

function createGripSvg(): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 10 14");
  svg.setAttribute("width", "10");
  svg.setAttribute("height", "14");
  svg.setAttribute("aria-hidden", "true");

  const coords: [number, number][] = [
    [3, 3],
    [7, 3],
    [3, 7],
    [7, 7],
    [3, 11],
    [7, 11],
  ];
  for (const [cx, cy] of coords) {
    const circle = document.createElementNS(ns, "circle");
    circle.setAttribute("cx", String(cx));
    circle.setAttribute("cy", String(cy));
    circle.setAttribute("r", "1.15");
    circle.setAttribute("fill", "currentColor");
    svg.appendChild(circle);
  }
  return svg;
}

export const SortableTaskItem = TaskItem.extend({
  addKeyboardShortcuts() {
    const parentShortcuts = this.parent?.() ?? {};
    return {
      ...parentShortcuts,
      Enter: (props) => {
        const { state, view } = this.editor;
        const { selection } = state;

        // Only intercept collapsed cursor inside a non-empty unchecked taskItem
        // that sits below at least one checked sibling in its taskList.
        if (selection.empty) {
          const info = getEnclosingTaskItem(state.doc, selection.from);
          if (
            info &&
            !info.itemNode.attrs.checked &&
            info.itemNode.textContent.trim().length > 0
          ) {
            const targetIndex = computeCheckedMoveTargetIndex(
              info.checkedStates,
              info.sourceIndex,
              false,
            );
            const $from = selection.$from;
            const isDirectFirstParagraph =
              $from.depth === info.itemDepth + 1 &&
              $from.parent.type.name === "paragraph" &&
              $from.index(info.itemDepth) === 0;

            if (targetIndex !== null && isDirectFirstParagraph) {
              const para = $from.parent;
              const offsetInPara = $from.parentOffset;
              const insertPos = info.childPositions[targetIndex];
              const from = info.itemPos;
              const to = from + info.itemNode.nodeSize;

              // Collect any extra children (e.g. nested sublist) after the first paragraph
              const extraChildren: ProseMirrorNode[] = [];
              for (let i = 1; i < info.itemNode.childCount; i++) {
                extraChildren.push(info.itemNode.child(i));
              }

              const beforePara = para.type.create(
                para.attrs,
                para.content.cut(0, offsetInPara),
              );
              const afterPara = para.type.create(
                para.attrs,
                para.content.cut(offsetInPara),
              );

              const completedItem = info.itemNode.type.create(
                { ...info.itemNode.attrs, checked: false },
                offsetInPara === para.content.size
                  ? [beforePara, ...extraChildren]
                  : [beforePara],
              );
              const nextItem = info.itemNode.type.create(
                { ...info.itemNode.attrs, checked: false },
                offsetInPara === para.content.size
                  ? [afterPara]
                  : [afterPara, ...extraChildren],
              );

              const tr = state.tr;
              tr.delete(from, to);
              // targetIndex < sourceIndex so insertPos is strictly < from (unchanged after delete)
              tr.insert(insertPos, [completedItem, nextItem]);
              const nextCursorPos = insertPos + completedItem.nodeSize + 2;
              tr.setSelection(
                TextSelection.near(tr.doc.resolve(nextCursorPos)),
              );
              tr.setMeta(TASK_AUTOSORT_META, true);
              view.dispatch(tr.scrollIntoView());
              return true;
            }
          }
        }

        return parentShortcuts.Enter ? parentShortcuts.Enter(props) : false;
      },
    };
  },

  addProseMirrorPlugins() {
    const parentPlugins = this.parent?.() ?? [];
    return [
      ...parentPlugins,
      new Plugin<number | null>({
        key: taskAutoPromotePluginKey,
        state: {
          init: () => null,
          apply(tr, prevPending, _oldState, newState) {
            if (
              tr.getMeta(TASK_AUTOSORT_META) ||
              tr.getMeta("history$") ||
              tr.getMeta("addToHistory") === false
            ) {
              return null;
            }

            let nextPending = prevPending;
            if (nextPending !== null && tr.docChanged) {
              const mapped = tr.mapping.mapResult(nextPending);
              nextPending =
                mapped.deleted || mapped.deletedAfter ? null : mapped.pos;
            }

            if (tr.docChanged) {
              const info = getEnclosingTaskItem(
                newState.doc,
                newState.selection.from,
              );
              if (info && !info.itemNode.attrs.checked) {
                const target = computeCheckedMoveTargetIndex(
                  info.checkedStates,
                  info.sourceIndex,
                  false,
                );
                if (target !== null) {
                  return info.itemPos;
                }
              }
            }

            return nextPending;
          },
        },

        appendTransaction(transactions, _oldState, newState) {
          if (
            transactions.some(
              (t) => t.getMeta(TASK_AUTOSORT_META) || t.getMeta("history$"),
            )
          ) {
            return null;
          }

          const pendingPos = taskAutoPromotePluginKey.getState(newState);
          if (pendingPos === null || pendingPos === undefined) return null;

          const pendingNode = newState.doc.nodeAt(pendingPos);
          if (!pendingNode || pendingNode.type.name !== "taskItem") {
            return null;
          }

          // Wait while the user's cursor is still inside this task item
          const selFrom = newState.selection.from;
          const selTo = newState.selection.to;
          const itemEnd = pendingPos + pendingNode.nodeSize;
          if (selFrom >= pendingPos && selTo <= itemEnd) {
            return null;
          }

          const result = getPromotePlanForPos(newState.doc, pendingPos);
          if (!result) {
            // Clear stale pending state if item was emptied/checked/already above checked items
            return newState.tr.setMeta(TASK_AUTOSORT_META, true);
          }

          const tr = newState.tr;
          tr.delete(result.plan.from, result.plan.to);
          tr.insert(result.plan.insertPos, result.itemNode);
          tr.setMeta(TASK_AUTOSORT_META, true);
          return tr;
        },

        props: {
          handleDOMEvents: {
            blur(view) {
              const pendingPos = taskAutoPromotePluginKey.getState(view.state);
              if (pendingPos === null || pendingPos === undefined) return false;

              const result = getPromotePlanForPos(view.state.doc, pendingPos);
              if (!result) return false;

              const tr = view.state.tr;
              tr.delete(result.plan.from, result.plan.to);
              tr.insert(result.plan.insertPos, result.itemNode);
              tr.setMeta(TASK_AUTOSORT_META, true);
              view.dispatch(tr);
              return false;
            },
          },
        },
      }),
    ];
  },

  addNodeView() {
    return ({ node, HTMLAttributes, getPos, editor }) => {
      const listItem = document.createElement("li");
      const dragHandle = document.createElement("button");
      const checkboxWrapper = document.createElement("label");
      const checkboxStyler = document.createElement("span");
      const checkbox = document.createElement("input");
      const content = document.createElement("div");

      let currentNode = node;
      let activeDragCleanup: (() => void) | null = null;

      const updateA11Y = (n: typeof node) => {
        const customLabel = this.options.a11y?.checkboxLabel?.(
          n,
          checkbox.checked,
        );
        checkbox.ariaLabel =
          customLabel ||
          `Task item checkbox for ${n.textContent || "empty task item"}`;
      };
      updateA11Y(node);

      // Left-side drag handle (non-editable, pointer-event reorder)
      dragHandle.type = "button";
      dragHandle.className = "task-drag-handle";
      dragHandle.contentEditable = "false";
      dragHandle.tabIndex = -1;
      dragHandle.setAttribute("aria-label", "Drag to reorder task");
      dragHandle.title = "Drag to reorder";
      dragHandle.appendChild(createGripSvg());

      checkboxWrapper.contentEditable = "false";
      checkbox.type = "checkbox";
      checkbox.addEventListener("mousedown", (event) => event.preventDefault());

      // Toggle checkbox + auto-move checked item to bottom (or unchecked above checked items)
      checkbox.addEventListener("change", (event) => {
        if (!editor.isEditable && !this.options.onReadOnlyChecked) {
          checkbox.checked = !checkbox.checked;
          return;
        }
        const checked = (event.target as HTMLInputElement).checked;
        if (editor.isEditable && typeof getPos === "function") {
          editor
            .chain()
            .focus(undefined, { scrollIntoView: false })
            .command(({ tr }) => {
              const position = getPos();
              if (typeof position !== "number") return false;

              const liveNode = tr.doc.nodeAt(position);
              if (!liveNode) return false;

              const $pos = tr.doc.resolve(position);
              const parent = $pos.parent;

              if (parent.type.name === "taskList" && parent.childCount > 1) {
                const sourceIndex = $pos.index($pos.depth);
                const checkedStates: boolean[] = [];
                const childPositions: number[] = [];
                let offset = $pos.start($pos.depth);
                for (let i = 0; i < parent.childCount; i++) {
                  const child = parent.child(i);
                  checkedStates.push(Boolean(child.attrs.checked));
                  childPositions.push(offset);
                  offset += child.nodeSize;
                }
                const listEnd = offset;

                const targetIndex = computeCheckedMoveTargetIndex(
                  checkedStates,
                  sourceIndex,
                  checked,
                );

                if (targetIndex !== null) {
                  const plan = computeTaskReorderTransaction(
                    childPositions,
                    listEnd,
                    sourceIndex,
                    liveNode.nodeSize,
                    targetIndex,
                  );
                  if (plan) {
                    const updatedNode = liveNode.type.create(
                      { ...liveNode.attrs, checked },
                      liveNode.content,
                      liveNode.marks,
                    );
                    tr.delete(plan.from, plan.to);
                    tr.insert(plan.insertPos, updatedNode);
                    tr.setMeta(TASK_AUTOSORT_META, true);
                    return true;
                  }
                }
              }

              tr.setNodeMarkup(position, undefined, {
                ...liveNode.attrs,
                checked,
              });
              tr.setMeta(TASK_AUTOSORT_META, true);
              return true;
            })
            .run();
        }
        if (!editor.isEditable && this.options.onReadOnlyChecked) {
          if (!this.options.onReadOnlyChecked(currentNode, checked)) {
            checkbox.checked = !checkbox.checked;
          }
        }
      });

      // Pointer-based drag-to-reorder within the item's parent taskList
      dragHandle.addEventListener("pointerdown", (downEvent) => {
        if (downEvent.button !== 0 || !editor.isEditable) return;
        if (typeof getPos !== "function") return;
        activeDragCleanup?.();
        activeDragCleanup = null;

        downEvent.preventDefault();
        downEvent.stopPropagation();

        const startPos = getPos();
        if (typeof startPos !== "number") return;

        const parentUl = listItem.parentElement;
        if (!parentUl || parentUl.getAttribute("data-type") !== "taskList") {
          return;
        }

        const siblingEls = Array.from(parentUl.children).filter(
          (el): el is HTMLLIElement => el.tagName === "LI",
        );
        const sourceIndex = siblingEls.indexOf(listItem);
        if (siblingEls.length <= 1 || sourceIndex === -1) return;

        const startY = downEvent.clientY;
        let isDragging = false;
        let currentTargetIndex = sourceIndex;
        let indicatorEl: HTMLDivElement | null = null;
        let ghostEl: HTMLDivElement | null = null;

        const prevCursor = document.body.style.cursor;
        const prevUserSelect = document.body.style.userSelect;

        const updateVisuals = (clientX: number, clientY: number) => {
          let nextIdx = siblingEls.length;
          for (let i = 0; i < siblingEls.length; i++) {
            const rect = siblingEls[i].getBoundingClientRect();
            if (clientY < rect.top + rect.height / 2) {
              nextIdx = i;
              break;
            }
          }
          currentTargetIndex = nextIdx;

          if (indicatorEl) {
            const ulRect = parentUl.getBoundingClientRect();
            const isNoOp =
              nextIdx === sourceIndex || nextIdx === sourceIndex + 1;
            if (isNoOp) {
              indicatorEl.style.opacity = "0";
            } else {
              let lineY: number;
              if (nextIdx >= siblingEls.length) {
                const lastRect =
                  siblingEls[siblingEls.length - 1].getBoundingClientRect();
                lineY = lastRect.bottom;
              } else {
                lineY = siblingEls[nextIdx].getBoundingClientRect().top;
              }
              indicatorEl.style.opacity = "1";
              indicatorEl.style.left = `${ulRect.left}px`;
              indicatorEl.style.width = `${ulRect.width}px`;
              indicatorEl.style.top = `${lineY - 1}px`;
            }
          }

          if (ghostEl) {
            ghostEl.style.transform = `translate3d(${Math.round(clientX + 14)}px, ${Math.round(clientY - 16)}px, 0)`;
          }
        };

        const cleanup = () => {
          window.removeEventListener("pointermove", handlePointerMove);
          window.removeEventListener("pointerup", handlePointerUp);
          window.removeEventListener("pointercancel", handleCancel);
          window.removeEventListener("keydown", handleKeyDown, { capture: true });
          window.removeEventListener("blur", handleCancel);
          listItem.classList.remove("is-task-dragging");
          indicatorEl?.remove();
          ghostEl?.remove();
          document.body.style.cursor = prevCursor;
          document.body.style.userSelect = prevUserSelect;
          activeDragCleanup = null;
        };

        const handlePointerMove = (moveEvent: PointerEvent) => {
          if (!isDragging) {
            if (Math.abs(moveEvent.clientY - startY) < 3) return;
            isDragging = true;
            listItem.classList.add("is-task-dragging");
            document.body.style.cursor = "grabbing";
            document.body.style.userSelect = "none";

            indicatorEl = document.createElement("div");
            indicatorEl.className = "task-drop-indicator";
            document.body.appendChild(indicatorEl);

            const labelText = (currentNode.textContent || "Task item")
              .replace(/\s+/g, " ")
              .trim();
            ghostEl = document.createElement("div");
            ghostEl.className = "task-drag-ghost";
            ghostEl.textContent =
              labelText.length > 48 ? `${labelText.slice(0, 48)}…` : labelText;
            document.body.appendChild(ghostEl);
          }

          updateVisuals(moveEvent.clientX, moveEvent.clientY);
        };

        const handlePointerUp = () => {
          const shouldMove =
            isDragging &&
            currentTargetIndex !== sourceIndex &&
            currentTargetIndex !== sourceIndex + 1;
          const targetIdx = currentTargetIndex;
          cleanup();

          if (!shouldMove) return;

          editor
            .chain()
            .focus(undefined, { scrollIntoView: false })
            .command(({ tr }) => {
              const livePos = getPos();
              if (typeof livePos !== "number") return false;
              const $pos = tr.doc.resolve(livePos);
              const parent = $pos.parent;
              if (parent.type.name !== "taskList") return false;

              const liveSourceIdx = $pos.index($pos.depth);
              const childPositions: number[] = [];
              let offset = $pos.start($pos.depth);
              for (let i = 0; i < parent.childCount; i++) {
                childPositions.push(offset);
                offset += parent.child(i).nodeSize;
              }
              const listEnd = offset;

              const movedNode = parent.child(liveSourceIdx);
              const plan = computeTaskReorderTransaction(
                childPositions,
                listEnd,
                liveSourceIdx,
                movedNode.nodeSize,
                Math.min(targetIdx, parent.childCount),
              );
              if (!plan) return false;

              tr.delete(plan.from, plan.to);
              tr.insert(plan.insertPos, movedNode);
              tr.setMeta(TASK_AUTOSORT_META, true);
              return true;
            })
            .run();
        };

        const handleCancel = () => {
          cleanup();
        };

        const handleKeyDown = (keyEvent: KeyboardEvent) => {
          if (keyEvent.key === "Escape") {
            keyEvent.preventDefault();
            keyEvent.stopPropagation();
            cleanup();
          }
        };

        activeDragCleanup = cleanup;
        window.addEventListener("pointermove", handlePointerMove);
        window.addEventListener("pointerup", handlePointerUp);
        window.addEventListener("pointercancel", handleCancel);
        window.addEventListener("keydown", handleKeyDown, { capture: true });
        window.addEventListener("blur", handleCancel);
      });

      Object.entries(this.options.HTMLAttributes).forEach(([key, value]) => {
        listItem.setAttribute(key, value);
      });
      listItem.dataset.checked = String(node.attrs.checked);
      checkbox.checked = Boolean(node.attrs.checked);
      checkboxWrapper.append(checkbox, checkboxStyler);
      listItem.append(dragHandle, checkboxWrapper, content);
      Object.entries(HTMLAttributes).forEach(([key, value]) => {
        listItem.setAttribute(key, value);
      });

      return {
        dom: listItem,
        contentDOM: content,
        update: (updatedNode) => {
          if (updatedNode.type !== this.type) {
            return false;
          }
          currentNode = updatedNode;
          listItem.dataset.checked = String(updatedNode.attrs.checked);
          checkbox.checked = Boolean(updatedNode.attrs.checked);
          updateA11Y(updatedNode);
          return true;
        },
        ignoreMutation: (mutation) => {
          if (mutation.target === listItem) return true;
          if (
            dragHandle.contains(mutation.target) ||
            checkboxWrapper.contains(mutation.target)
          ) {
            return true;
          }
          return false;
        },
        destroy: () => {
          activeDragCleanup?.();
        },
      };
    };
  },
});
