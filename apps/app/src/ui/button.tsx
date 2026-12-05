// Buttons show their key (docs/ux/README.md principle 6). Primary is ink; there is one primary
// action per page header. "agent" is the purple button inside an agent strip only.
import { Link } from "@tanstack/react-router";
import type { LinkProps } from "@tanstack/react-router";
import { forwardRef } from "react";
import type { ButtonHTMLAttributes, ReactNode } from "react";

import { capsOf, useApple } from "#/lib/keys/index.ts";

import { Glyph } from "./icons.tsx";
import type { GlyphName } from "./icons.tsx";

export type ButtonTone = "default" | "primary" | "quiet" | "agent" | "danger";

interface Common {
  tone?: ButtonTone;
  size?: "md" | "lg";
  /** A glyph before the label. */
  icon?: GlyphName;
  /** The combo that does the same, drawn muted after the label: "c", "mod+enter", "shift+d". */
  keys?: string;
  children?: ReactNode;
}

function Inner({ icon, keys, children }: Pick<Common, "icon" | "keys" | "children">) {
  const apple = useApple();
  return (
    <>
      {icon && <Glyph name={icon} size={14} />}
      {children}
      {keys && <span className="k">{capsOf(keys, apple).join(" ")}</span>}
    </>
  );
}

export type ButtonProps = Common &
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type"> & {
    /** Submits its form. Buttons are type="button" otherwise. */
    submit?: boolean;
  };

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { tone = "default", size = "md", icon, keys, children, submit = false, ...rest },
  ref,
) {
  const apple = useApple();
  const iconOnly = !children && icon;
  return (
    <button
      ref={ref}
      type={submit ? "submit" : "button"}
      className="bw-btn"
      data-tone={tone === "default" ? undefined : tone}
      data-size={size === "md" ? undefined : size}
      data-icon-only={iconOnly ? true : undefined}
      aria-keyshortcuts={keys ? keys.replaceAll("mod", apple ? "Meta" : "Control") : undefined}
      {...rest}
    >
      <Inner icon={icon} keys={iconOnly ? undefined : keys}>
        {children}
      </Inner>
    </button>
  );
});

/** A button that navigates: same look, a real link. */
export function ButtonLink({
  tone = "default",
  size = "md",
  icon,
  keys,
  children,
  ...link
}: Common & LinkProps & { className?: never }) {
  return (
    <Link
      {...link}
      className="bw-btn"
      data-tone={tone === "default" ? undefined : tone}
      data-size={size === "md" ? undefined : size}
    >
      <Inner icon={icon} keys={keys}>
        {children}
      </Inner>
    </Link>
  );
}

/** A round clear-glass icon button, as in the sidebar's top row. Always give it a label. */
export const IconButton = forwardRef<
  HTMLButtonElement,
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type"> & {
    icon: GlyphName;
    label: string;
    keys?: string;
  }
>(function IconButton({ icon, label, keys, ...rest }, ref) {
  const apple = useApple();
  const tip = keys ? `${label}  ${capsOf(keys, apple).join(" ")}` : label;
  return (
    <button ref={ref} type="button" className="bw-iconbtn" aria-label={label} title={tip} {...rest}>
      <Glyph name={icon} />
    </button>
  );
});
