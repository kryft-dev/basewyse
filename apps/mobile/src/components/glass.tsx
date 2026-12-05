import { BlurView } from "expo-blur";
import { GlassView, isLiquidGlassAvailable } from "expo-glass-effect";
import type { ComponentRef, ReactNode, RefObject } from "react";
import { Platform, StyleSheet, View } from "react-native";
import type { StyleProp, ViewStyle } from "react-native";

import { useSolidGlass } from "@/lib/accessibility";
import { shadow, themed, usePalette } from "@/lib/theme";

const liquidGlass = Platform.OS === "ios" && isLiquidGlassAvailable();
/** Android draws real blur from Android 12 (API 31); below that the panel is a translucent fill. */
const androidBlur = Platform.OS === "android" && Number(Platform.Version) >= 31;

export interface GlassProps {
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Corner radius. Glass is always rounded. */
  radius: number;
  /** Lets iOS glass react to touch. */
  interactive?: boolean;
  /**
   * Android only: the view to blur behind this panel. Without it the panel is a translucent fill,
   * which looks the same over the soft background and costs nothing.
   */
  blurTarget?: RefObject<ComponentRef<typeof View> | null>;
}

/**
 * A frosted panel. iOS 26+ gets Apple's own Liquid Glass; older iOS, reduced transparency and
 * Android without a blur target get a solid translucent fill with a light rim.
 */
export function Glass({ children, style, radius, interactive, blurTarget }: GlassProps) {
  const styles = useStyles();
  const colors = usePalette();
  const solid = useSolidGlass();
  const shape = { borderRadius: radius, borderCurve: "continuous" } as const;

  if (liquidGlass && !solid) {
    return (
      <GlassView
        glassEffectStyle="regular"
        isInteractive={interactive}
        colorScheme={colors.scheme}
        style={[shape, style]}
      >
        {children}
      </GlassView>
    );
  }

  if (androidBlur && blurTarget && !solid) {
    return (
      <View style={[styles.rim, shape, styles.shadow, style]}>
        <BlurView
          blurTarget={blurTarget}
          blurMethod="dimezisBlurViewSdk31Plus"
          intensity={60}
          tint={colors.scheme === "dark" ? "dark" : "extraLight"}
          style={[StyleSheet.absoluteFill, shape, { overflow: "hidden" }]}
        />
        <View style={[StyleSheet.absoluteFill, shape, { backgroundColor: colors.glassFill }]} />
        {children}
      </View>
    );
  }

  return (
    <View
      style={[
        styles.rim,
        shape,
        styles.shadow,
        { backgroundColor: solid ? colors.glassOpaque : colors.glassSolid },
        style,
      ]}
    >
      {children}
    </View>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    rim: { borderWidth: 1, borderColor: colors.glassBorder },
    shadow: { boxShadow: shadow.glass },
  }),
);
