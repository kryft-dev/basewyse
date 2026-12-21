import { createContext, use } from "react";
import Svg, { Path } from "react-native-svg";

import { usePalette } from "@/lib/theme";

/** The colour icons take inside a control that sets one, such as text on an accent button. */
export const IconColor = createContext<string | null>(null);

/** Line icons from the approved mockups, on a 24-unit grid with round caps. */
const paths = {
  inbox: "M4 13h4l2 3h4l2-3h4M4 13l2-8h12l2 8v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z",
  check: "M5 12l4 4 10-10",
  chat: "M6 5h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H9l-5 4V7a2 2 0 0 1 2-2z",
  money: "M6 7h12a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2zM12 9.5v5",
  plus: "M12 5v14M5 12h14",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  mail: "M6 6h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2zM5 8l7 5 7-5",
  arrow: "M5 12h14M13 6l6 6-6 6",
  close: "M6 6l12 12M18 6L6 18",
  signOut: "M14 4h5v16h-5M10 8l-4 4 4 4M6 12h10",
  back: "M15 5l-7 7 7 7",
  chevron: "M9 5l7 7-7 7",
  person: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20c1.5-3.5 4.5-5 8-5s6.5 1.5 8 5",
  send: "M12 19V5M6 11l6-6 6 6",
  document: "M7 3h7l5 5v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM14 3v5h5M9 13h6M9 17h4",
  pipeline: "M4 6h16M7 12h10M10 18h4",
  projects: "M4 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z",
  hand: "M8 13V6a1.5 1.5 0 0 1 3 0v5m0-6.5a1.5 1.5 0 0 1 3 0V11m0-4a1.5 1.5 0 0 1 3 0v6a7 7 0 0 1-7 7h-1a6 6 0 0 1-5-3l-2-3.5a1.5 1.5 0 0 1 2.5-1.5L8 13",
} as const;

export type IconName = keyof typeof paths;

export function Icon({
  name,
  size = 24,
  color,
  strokeWidth = 1.8,
}: {
  name: IconName;
  size?: number;
  color?: string;
  strokeWidth?: number;
}) {
  const ink = usePalette().ink;
  const inherited = use(IconColor);
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <Path
        d={paths[name]}
        fill="none"
        stroke={color ?? inherited ?? ink}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}
