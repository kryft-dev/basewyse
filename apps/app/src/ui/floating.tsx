// Things that float: anchored to an element or a point, in the strongest glass, above the page.
// Every floating layer is modal for the keyboard (the registry pauses) and closes on Esc, on a
// click outside, and when the page scrolls under it.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { createPortal } from "react-dom";

import { isElement, isHTMLElement, isNode } from "#/lib/dom.ts";
import { useModal } from "#/lib/keys/index.ts";

/** An element, or a point or box on screen (a DOMRect works). */
export type Anchor = Element | { x: number; y: number; width?: number; height?: number };
export type Placement = "bottom-start" | "bottom-end" | "top-start" | "top-end" | "right-start";

const MARGIN = 8;

function rectOf(anchor: Anchor): DOMRect {
  if (isElement(anchor)) {
    return anchor.getBoundingClientRect();
  }
  return new DOMRect(anchor.x, anchor.y, anchor.width ?? 0, anchor.height ?? 0);
}

/** Puts focus back where it was before a layer opened, if that is still on the page. */
function focusTracker() {
  const before = document.activeElement;
  return () => {
    if (isHTMLElement(before) && document.contains(before)) {
      before.focus({ preventScroll: true });
    }
  };
}

/** Where a box of `size` goes next to `anchor`, flipped and clamped to stay on screen. */
function place(
  anchor: DOMRect,
  size: { width: number; height: number },
  placement: Placement,
  offset: number,
) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let left: number;
  let top: number;
  if (placement === "right-start") {
    left = anchor.right + offset;
    top = anchor.top - 5;
    if (left + size.width > vw - MARGIN) {
      left = anchor.left - offset - size.width;
    }
  } else {
    left = placement.endsWith("end") ? anchor.right - size.width : anchor.left;
    const below = anchor.bottom + offset;
    const above = anchor.top - offset - size.height;
    const wantsAbove = placement.startsWith("top");
    top = wantsAbove
      ? above >= MARGIN
        ? above
        : below
      : below + size.height <= vh - MARGIN
        ? below
        : above;
  }
  left = Math.max(MARGIN, Math.min(left, vw - size.width - MARGIN));
  top = Math.max(MARGIN, Math.min(top, vh - size.height - MARGIN));
  return { left, top };
}

// The open floating layers, innermost last: only the innermost hears Esc.
const stack: Array<number> = [];
let nextId = 1;

export interface FloatingProps {
  anchor: Anchor;
  placement?: Placement;
  offset?: number;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  /** Accessible name of the layer. */
  label?: string;
  role?: "menu" | "dialog" | "listbox";
}

/** A floating glass layer next to its anchor. Render it only while open. */
export function Floating({
  anchor,
  placement = "bottom-start",
  offset = 6,
  onClose,
  children,
  className = "",
  style,
  label,
  role = "dialog",
}: FloatingProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const close = useRef(onClose);
  const anchorRef = useRef(anchor);
  // Where focus was before this layer: read on first render, before a child moves focus in.
  const [restoreFocus] = useState(focusTracker);
  useLayoutEffect(() => {
    close.current = onClose;
    anchorRef.current = anchor;
  });
  useModal(true);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) {
      return;
    }
    const measure = () =>
      setPosition(
        place(
          rectOf(anchor),
          { width: element.offsetWidth, height: element.offsetHeight },
          placement,
          offset,
        ),
      );
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [anchor, placement, offset]);

  useEffect(() => {
    const id = nextId++;
    stack.push(id);
    // Focus moves in (the child focuses its field); it goes back to where it was on close.
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && stack.at(-1) === id) {
        event.preventDefault();
        event.stopPropagation();
        close.current();
      }
    };
    const onPointer = (event: PointerEvent) => {
      if (stack.at(-1) !== id) {
        return;
      }
      const target = event.target;
      if (!isNode(target)) {
        return;
      }
      // A click on its own trigger is the trigger's to handle (it toggles).
      if (isElement(anchorRef.current) && anchorRef.current.contains(target)) {
        return;
      }
      if (ref.current && !ref.current.contains(target)) {
        close.current();
      }
    };
    const onScroll = (event: Event) => {
      if (ref.current && isNode(event.target) && !ref.current.contains(event.target)) {
        close.current();
      }
    };
    const onResize = () => close.current();
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      stack.splice(stack.indexOf(id), 1);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
      restoreFocus();
    };
  }, [restoreFocus]);

  return createPortal(
    <div
      ref={ref}
      role={role}
      aria-label={label}
      className={`bw-float ${className}`}
      style={{
        position: "fixed",
        zIndex: 70,
        left: position?.left ?? -9999,
        top: position?.top ?? -9999,
        // Transparent, not hidden, until placed: a hidden field cannot take focus.
        opacity: position ? undefined : 0,
        pointerEvents: position ? undefined : "none",
        ...style,
      }}
    >
      {children}
    </div>,
    document.body,
  );
}

/** A full-screen dimmed layer that centres its child, for ⌘K and the shortcuts sheet. */
export function Scrim({
  onClose,
  children,
  label,
}: {
  onClose: () => void;
  children: ReactNode;
  label: string;
}) {
  useModal(true);
  const close = useRef(onClose);
  const [restore] = useState(focusTracker);
  useLayoutEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    const id = nextId++;
    stack.push(id);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && stack.at(-1) === id) {
        event.preventDefault();
        event.stopPropagation();
        close.current();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      stack.splice(stack.indexOf(id), 1);
      window.removeEventListener("keydown", onKey, true);
      restore();
    };
  }, [restore]);
  return createPortal(
    <div
      className="bw-cmdk-scrim"
      role="presentation"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div role="dialog" aria-modal="true" aria-label={label}>
        {children}
      </div>
    </div>,
    document.body,
  );
}
