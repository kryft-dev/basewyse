import { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import type { ApiClient } from "@/lib/api";
import { useLiveQuery } from "@/lib/live-query";
import { themed } from "@/lib/theme";

import { Glass } from "./glass";
import { Icon } from "./icon";

type BilledDeal = Awaited<ReturnType<ApiClient["invoice"]["dealOptions"]>>["deals"][number];

export const billedDealLabel = (deal: BilledDeal) => `D-${deal.number} · ${deal.title}`;

export function BilledDealField({
  companyId,
  deal,
  project,
  disabled = false,
  onChange,
}: {
  companyId: string;
  deal: BilledDeal | null;
  project: boolean;
  disabled?: boolean;
  onChange: (deal: BilledDeal | null) => void;
}) {
  const styles = useStyles();
  const [expanded, setExpanded] = useState(false);
  const options = useLiveQuery(
    useCallback(
      async (api: ApiClient) => ({ companyId, ...(await api.invoice.dealOptions({ companyId })) }),
      [companyId],
    ),
  );
  const deals = options.data?.companyId === companyId ? options.data.deals : [];
  const noDeal = project ? "Use project deal if available" : "No deal";
  const label = deal ? billedDealLabel(deal) : noDeal;

  return (
    <Glass radius={26} style={styles.glass}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Billed deal, ${label}`}
        accessibilityState={{ expanded, disabled }}
        disabled={disabled}
        onPress={() => setExpanded((open) => !open)}
        style={styles.row}
      >
        <View style={styles.heading}>
          <Text style={styles.label}>Billed deal</Text>
          <Text style={styles.value}>{label}</Text>
        </View>
        <Icon name="chevron" size={16} />
      </Pressable>
      {expanded ? (
        <View accessibilityRole="radiogroup" accessibilityLabel="Billed deal options">
          {[null, ...deals].map((option) => {
            const selected = option?.id === deal?.id;
            return (
              <Pressable
                key={option?.id ?? "none"}
                accessibilityRole="radio"
                accessibilityState={{ checked: selected, disabled }}
                disabled={disabled}
                onPress={() => {
                  setExpanded(false);
                  if (!selected) {
                    onChange(option);
                  }
                }}
                style={[styles.row, styles.option]}
              >
                <Text style={styles.value}>{option ? billedDealLabel(option) : noDeal}</Text>
                {selected ? <Icon name="check" size={16} /> : null}
              </Pressable>
            );
          })}
          {options.error || !options.data || deals.length === 0 ? (
            <Text
              accessibilityLiveRegion="polite"
              style={[styles.status, options.error ? styles.error : null]}
            >
              {options.error ?? (options.data ? "No eligible deals" : "Loading deals…")}
            </Text>
          ) : null}
        </View>
      ) : null}
    </Glass>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    glass: { overflow: "hidden" },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingHorizontal: 16,
      paddingVertical: 12,
      minHeight: 48,
    },
    heading: { flex: 1, gap: 2 },
    label: { fontSize: 14, fontWeight: "600", color: colors.ink },
    value: { flexShrink: 1, fontSize: 14, color: colors.muted },
    option: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.hairline },
    status: { paddingHorizontal: 16, paddingBottom: 12, fontSize: 13, color: colors.muted },
    error: { color: colors.bad },
  }),
);
