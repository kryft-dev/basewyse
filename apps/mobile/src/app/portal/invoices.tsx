import { router } from "expo-router";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import { Glass } from "@/components/glass";
import { Icon } from "@/components/icon";
import { InvoicePill } from "@/components/invoice-pill";
import { ProgrammeGroups } from "@/components/programme-groups";
import { Screen } from "@/components/screen";
import { formatDay } from "@/lib/deals";
import { useLiveQuery } from "@/lib/live-query";
import { formatAmount, formatAmounts, invoiceLabel } from "@/lib/money";
import { loadPortal } from "@/lib/portal";
import { useBrand } from "@/lib/brand";
import { themed, usePalette } from "@/lib/theme";

/** The portal's Invoices tab: what the team has sent the company, paid and still to pay. */
export default function PortalInvoices() {
  const styles = useStyles();
  const colors = usePalette();
  const { accent } = useBrand();
  const home = useLiveQuery(loadPortal);
  const data = home.data;
  const invoices = data?.invoices ?? [];

  return (
    <Screen
      title="Invoices"
      overline={data?.company?.name}
      refreshing={home.refreshing}
      onRefresh={() => void home.refresh()}
    >
      {home.error ? <Text style={styles.error}>{home.error}</Text> : null}
      {!data ? (
        <Glass radius={28} style={styles.empty}>
          <ActivityIndicator color={accent} />
        </Glass>
      ) : (
        <>
          <Glass radius={28} style={styles.owed}>
            <Text style={styles.owedLabel}>To pay</Text>
            <Text style={styles.owedValue}>
              {data.owed.length > 0 ? formatAmounts(data.owed) : "Nothing"}
            </Text>
          </Glass>
          {invoices.length === 0 ? (
            <Glass radius={28} style={styles.empty}>
              <Text style={styles.emptyText}>Invoices the team sends you show up here.</Text>
            </Glass>
          ) : (
            <ProgrammeGroups direct="Direct invoices" items={invoices}>
              {(group) => (
                <Glass radius={28} style={styles.list}>
                  {group.map((invoice, index) => (
                    <Pressable
                      key={invoice.id}
                      accessibilityRole="link"
                      onPress={() =>
                        router.push({ pathname: "/invoices/[id]", params: { id: invoice.id } })
                      }
                      style={({ pressed }) => [
                        styles.row,
                        index > 0 ? styles.rule : null,
                        pressed ? styles.pressed : null,
                      ]}
                    >
                      <View style={styles.text}>
                        <Text style={styles.name}>{invoiceLabel(invoice)}</Text>
                        <Text style={styles.sub} numberOfLines={1}>
                          {formatAmount(invoice.totalMinor, invoice.currency)}
                          {invoice.project ? ` · ${invoice.project.name}` : ""}
                          {invoice.dueOn ? ` · due ${formatDay(invoice.dueOn)}` : ""}
                        </Text>
                      </View>
                      <InvoicePill invoice={invoice} />
                      <Icon name="chevron" size={18} color={colors.muted} />
                    </Pressable>
                  ))}
                </Glass>
              )}
            </ProgrammeGroups>
          )}
        </>
      )}
    </Screen>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    error: { fontSize: 14, color: colors.bad },
    empty: { padding: 22, minHeight: 80, justifyContent: "center" },
    emptyText: { fontSize: 15, color: colors.muted },
    owed: { paddingHorizontal: 20, paddingVertical: 16, gap: 2 },
    owedLabel: { fontSize: 13, fontWeight: "600", color: colors.muted },
    owedValue: { fontSize: 24, fontWeight: "700", color: colors.ink, letterSpacing: -0.3 },
    list: { overflow: "hidden" },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      minHeight: 64,
      paddingHorizontal: 18,
      paddingVertical: 12,
    },
    rule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.hairline },
    pressed: { backgroundColor: colors.hi(0.5) },
    text: { flex: 1, gap: 3 },
    name: { fontSize: 16, fontWeight: "600", color: colors.ink },
    sub: { fontSize: 13, color: colors.muted, fontVariant: ["tabular-nums"] },
  }),
);
