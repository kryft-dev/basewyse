import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";

import { themed } from "@/lib/theme";

interface Programme {
  id: string;
  name: string;
}

/** Group only the records the portal returned for this client. */
export function ProgrammeGroups<T extends { programme?: Programme | null }>({
  items,
  direct,
  children,
}: {
  items: ReadonlyArray<T>;
  direct: string;
  children: (group: ReadonlyArray<T>) => ReactNode;
}) {
  const styles = useStyles();
  const groups = new Map<string | null, { name: string; records: Array<T> }>();
  for (const item of items) {
    const id = item.programme?.id ?? null;
    const group = groups.get(id);
    if (group) {
      group.records.push(item);
    } else {
      groups.set(id, { name: item.programme?.name ?? direct, records: [item] });
    }
  }
  return [...groups.entries()]
    .sort(([left, a], [right, b]) =>
      left && right ? a.name.localeCompare(b.name) : Number(Boolean(left)) - Number(Boolean(right)),
    )
    .map(([id, group]) => (
      <View key={id ?? "direct"} style={styles.group}>
        {(id || groups.size > 1) && (
          <Text accessibilityRole="header" style={styles.title}>
            {group.name}
          </Text>
        )}
        {children(group.records)}
      </View>
    ));
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    group: { gap: 8 },
    title: { fontSize: 16, fontWeight: "600", color: colors.ink, paddingHorizontal: 6 },
  }),
);
