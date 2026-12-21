// Light and dark (docs/ux/README.md section 2). A person picks System, Light or Dark from the
// profile menu; the choice is kept per device. `<html data-theme>` carries the resolved theme and
// every token in styles.css follows it. THEME_SCRIPT runs before first paint, so there is no flash.
import { useEffect } from "react";
import { z } from "zod";

import { deviceValue } from "./device.ts";

export type ThemeChoice = "system" | "light" | "dark";

export const themeChoice = deviceValue<ThemeChoice>(
  "theme",
  z.enum(["system", "light", "dark"]),
  "system",
);

const query = "(prefers-color-scheme: dark)";

/** The theme to draw for a choice, given what the system prefers now. */
export function resolveTheme(choice: ThemeChoice): "light" | "dark" {
  if (choice !== "system") {
    return choice;
  }
  return typeof window !== "undefined" && window.matchMedia(query).matches ? "dark" : "light";
}

function apply(choice: ThemeChoice) {
  document.documentElement.dataset.theme = resolveTheme(choice);
}

/** Inline in <head>: sets data-theme from the stored choice before anything paints. */
export const THEME_SCRIPT = `(function(){try{var c=JSON.parse(localStorage.getItem("bw.theme")||'"system"');var d=c==="dark"||(c!=="light"&&matchMedia("${query}").matches);document.documentElement.dataset.theme=d?"dark":"light"}catch(e){document.documentElement.dataset.theme="light"}})()`;

/** Keeps data-theme in step with the choice and, on System, with the system. Mount once. */
export function useThemeSync() {
  const choice = themeChoice.use();
  useEffect(() => {
    apply(choice);
    if (choice !== "system") {
      return;
    }
    const media = window.matchMedia(query);
    const onChange = () => apply("system");
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [choice]);
}
