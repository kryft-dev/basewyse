import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import { kindWords } from "@/lib/documents";
import type { DocumentSummary } from "@/lib/documents";
import { themed, usePalette } from "@/lib/theme";

import { DocumentPill } from "./document-pill";
import { Glass } from "./glass";
import { Icon } from "./icon";

/** Documents as rows on glass: title, kind and party, how many have signed, status. */
export function DocumentList({
  documents,
  loading,
  empty,
  onOpen,
}: {
  documents: ReadonlyArray<
    Pick<DocumentSummary, "id" | "title" | "kind" | "company" | "signers" | "status">
  >;
  loading: boolean;
  empty: string;
  onOpen: (id: string) => void;
}) {
  const styles = useStyles();
  const colors = usePalette();
  if (loading) {
    return (
      <Glass radius={28} style={styles.empty}>
        <ActivityIndicator color={colors.ink} />
      </Glass>
    );
  }
  if (documents.length === 0) {
    return (
      <Glass radius={28} style={styles.empty}>
        <Text style={styles.emptyText}>{empty}</Text>
      </Glass>
    );
  }
  return (
    <Glass radius={28} style={styles.list}>
      {documents.map((one, index) => (
        <Pressable
          key={one.id}
          accessibilityRole="link"
          onPress={() => onOpen(one.id)}
          style={({ pressed }) => [
            styles.row,
            index > 0 ? styles.rule : null,
            pressed ? styles.pressed : null,
          ]}
        >
          <View style={styles.text}>
            <Text style={styles.name} numberOfLines={1}>
              {one.title}
            </Text>
            <Text style={styles.sub} numberOfLines={1}>
              {kindWords[one.kind]}
              {one.company ? ` · ${one.company.name}` : ""} ·{" "}
              {one.signers.onPaper
                ? "Signed on paper"
                : `${one.signers.signed} of ${one.signers.total} signed`}
            </Text>
          </View>
          <DocumentPill status={one.status} />
          <Icon name="chevron" size={18} color={colors.muted} />
        </Pressable>
      ))}
    </Glass>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    empty: { padding: 28, alignItems: "center" },
    emptyText: { fontSize: 15, color: colors.muted, textAlign: "center" },
    list: { paddingHorizontal: 18, paddingVertical: 4 },
    row: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 14 },
    rule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.hairline },
    pressed: { opacity: 0.6 },
    text: { flex: 1, gap: 3 },
    name: { fontSize: 16, fontWeight: "600", color: colors.ink },
    sub: { fontSize: 13, color: colors.muted },
  }),
);
