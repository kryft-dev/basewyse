// The command menu's open state, so any page or key can open it in a mode.
import { memoryValue } from "./device.ts";

/** all: commands, Go to and Ask. search: Go to and objects only (`/`). create: New… (`C`). */
export type CommandMode = "all" | "search" | "create";

export const commandMenu = memoryValue<{ open: boolean; mode: CommandMode; query: string }>({
  open: false,
  mode: "all",
  query: "",
});

export const openCommandMenu = (mode: CommandMode = "all", query = "") =>
  commandMenu.set({ open: true, mode, query });

export const closeCommandMenu = () => commandMenu.set((state) => ({ ...state, open: false }));

/** The shortcuts sheet (`?`). */
export const shortcutsSheet = memoryValue(false);
