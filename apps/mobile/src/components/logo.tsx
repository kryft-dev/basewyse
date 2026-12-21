import Svg, { Path } from "react-native-svg";

import { colors } from "@/lib/theme";

/** The Block b symbol, from design/logo/final/svg/basewyse-symbol-ink.svg. Always one colour. */
export const SYMBOL_PATH =
  "M0 10A10 10 0 0 1 10 0H20A10 10 0 0 1 30 10V30A8 8 0 0 0 38 38H69A31 31 0 0 1 69 100H10A10 10 0 0 1 0 90ZM34 58H66A11 11 0 0 1 66 80H34A4 4 0 0 1 30 76V62A4 4 0 0 1 34 58Z";

export function LogoSymbol({ size = 20, color = colors.ink }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100" accessibilityLabel="Basewyse">
      <Path d={SYMBOL_PATH} fill={color} fillRule="evenodd" />
    </Svg>
  );
}
