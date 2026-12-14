import TaskItem from "@tiptap/extension-task-item";

/**
 * Compute the target child index (in the original sibling list before deletion)
 * when toggling a task item's checked state:
 * - Checking an item moves it to the very bottom of its task list (`childCount`).
 * - Unchecking an item moves it just before the first remaining checked sibling
 *   so unchecked items stay grouped above completed ones (returns `null` if no
 *   reordering is needed).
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

  // Unchecking: place just before the first checked sibling (ignoring sourceIndex)
  let firstCheckedIndex = -1;
  for (let i = 0; i < count; i++) {
    if (i === sourceIndex) continue;
    if (checkedStates[i]) {
      firstCheckedIndex = i;
      break;
    }
  }

  if (firstCheckedIndex === -1) return null;
  // Already immediately before the first checked item (or earlier)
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
                    return true;
                  }
                }
              }

              tr.setNodeMarkup(position, undefined, {
                ...liveNode.attrs,
                checked,
              });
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
          // Determine insertion gap among direct siblings of this taskList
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
          window.removeEventListener("keydown", handleKeyDown);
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
            cleanup();
          }
        };

        activeDragCleanup = cleanup;
        window.addEventListener("pointermove", handlePointerMove);
        window.addEventListener("pointerup", handlePointerUp);
        window.addEventListener("pointercancel", handleCancel);
        window.addEventListener("keydown", handleKeyDown);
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
