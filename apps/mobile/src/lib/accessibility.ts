import { useEffect, useState } from "react";
import { AccessibilityInfo, Platform } from "react-native";

/**
 * Whether glass should turn solid: "Reduce transparency" on iOS, "High contrast text" on Android,
 * which has no reduce-transparency setting of its own (ADR 0013).
 */
export function useSolidGlass() {
  const [solid, setSolid] = useState(false);
  useEffect(() => {
    let alive = true;
    const query =
      Platform.OS === "ios"
        ? AccessibilityInfo.isReduceTransparencyEnabled()
        : AccessibilityInfo.isHighTextContrastEnabled();
    void query.then((value) => alive && setSolid(value)).catch(() => {});
    const subscription = AccessibilityInfo.addEventListener(
      Platform.OS === "ios" ? "reduceTransparencyChanged" : "highTextContrastChanged",
      setSolid,
    );
    return () => {
      alive = false;
      subscription.remove();
    };
  }, []);
  return solid;
}
