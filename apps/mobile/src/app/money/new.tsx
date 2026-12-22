import { ORPCError } from "@orpc/client";
import { randomUUID } from "expo-crypto";
import { router } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import { BilledDealField } from "@/components/billed-deal";
import { Button } from "@/components/button";
import { Field } from "@/components/field";
import { Glass } from "@/components/glass";
import { Icon } from "@/components/icon";
import { confirmInvoiceSend } from "@/components/invoice-send-confirmation";
import { Screen } from "@/components/screen";
import { describeError } from "@/lib/api";
import type { ApiClient } from "@/lib/api";
import { formatDay } from "@/lib/deals";
import { useInbox } from "@/lib/inbox";
import {
  createInvoiceAction,
  invoiceRecipientAndAmount,
  sendReviewedInvoice,
} from "@/lib/invoice-send";
import type { InvoiceReview } from "@/lib/invoice-send";
import { useLiveQuery } from "@/lib/live-query";
import { billedDealLabel, CURRENCIES, formatAmount, today, toMinor } from "@/lib/money";
import type { InvoicePage } from "@/lib/money";
import { useSession } from "@/lib/session";
import { shadow, themed, usePalette } from "@/lib/theme";

const DUE_IN = [7, 14, 30] as const;

interface LineDraft {
  key: number;
  description: string;
  quantity: string;
  price: string;
}

interface InvoiceForm {
  input: Parameters<ApiClient["invoice"]["create"]>[0];
  review: InvoiceReview;
}

type InvoiceAttempt = InvoiceForm & { input: InvoiceForm["input"] & { requestId: string } };

const emptyLine = (key: number): LineDraft => ({ key, description: "", quantity: "1", price: "" });

const addDays = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

const loadChoices = async (api: ApiClient) => ({
  companies: await api.company.list(),
  projects: await api.project.list(),
});

/**
 * A new invoice, from the phone (CONTEXT.md, Invoice): for a company, optionally one of its
 * projects, with its lines and when it is due. Sent at once, or kept as a draft. Owners and
 * admins, who handle money; the API says so too.
 */
export default function NewInvoice() {
  const styles = useStyles();
  const colors = usePalette();
  const { api, can } = useSession();
  const { refresh } = useInbox();
  const choices = useLiveQuery(loadChoices);
  const [companyId, setCompanyId] = useState<string | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [programmeId, setProgrammeId] = useState<string | null>(null);
  const [deal, setDeal] = useState<InvoicePage["deal"]>(null);
  const programmeList = useLiveQuery(
    useCallback(
      async (api: ApiClient) => {
        return {
          companyId,
          programmes: companyId ? (await api.programme.list({ companyId })).programmes : [],
        };
      },
      [companyId],
    ),
  );
  const programmes =
    programmeList.data?.companyId === companyId ? (programmeList.data?.programmes ?? []) : [];
  const [currency, setCurrency] = useState<string>("USD");
  const [dueIn, setDueIn] = useState<(typeof DUE_IN)[number]>(14);
  const [lines, setLines] = useState<Array<LineDraft>>([emptyLine(0)]);
  const [busy, setBusy] = useState<"draft" | "send" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState<InvoiceAttempt | null>(null);
  const [run] = useState(createInvoiceAction);

  const companies = choices.data?.companies ?? [];
  const projects = (choices.data?.projects ?? []).filter(
    (one) => companyId !== null && one.company?.id === companyId,
  );
  const issuedOn = today();
  const dueOn = addDays(issuedOn, dueIn);
  const read = lines.map((line) => ({
    description: line.description.trim(),
    quantity: Number(line.quantity.replace(",", ".")),
    unitPriceMinor: toMinor(line.price, currency),
  }));
  const total = read.reduce(
    (sum, line) =>
      sum +
      (Number.isFinite(line.quantity) && line.unitPriceMinor !== null
        ? Math.round((Math.round(line.quantity * 100) * line.unitPriceMinor) / 100)
        : 0),
    0,
  );

  const change = (key: number, part: Partial<LineDraft>) => {
    setLines((all) => all.map((line) => (line.key === key ? { ...line, ...part } : line)));
    setError(null);
  };

  function readForm(): InvoiceForm | null {
    const company = companies.find((one) => one.id === companyId);
    if (!company) {
      setError("Choose the company to invoice.");
      return null;
    }
    const filled = read.filter(
      (line) => line.description || line.unitPriceMinor !== null || line.quantity !== 1,
    );
    if (filled.length === 0) {
      setError("Add a line: what it is for, how many, and the price of one.");
      return null;
    }
    const bad = filled.find(
      (line) =>
        !line.description ||
        line.unitPriceMinor === null ||
        !Number.isFinite(line.quantity) ||
        line.quantity <= 0,
    );
    if (bad) {
      setError("Each line needs what it is for, a quantity above zero, and a price.");
      return null;
    }
    return {
      review: {
        companyId: company.id,
        companyName: company.name,
        currency,
        totalMinor: total,
        dealLabel: deal ? billedDealLabel(deal) : undefined,
      },
      input: {
        companyId: company.id,
        projectId,
        programmeId: projectId ? null : programmeId,
        dealId: deal?.id,
        currency,
        issuedOn,
        dueOn,
        lines: filled.map((line) => ({
          description: line.description,
          quantity: line.quantity,
          unitPriceMinor: line.unitPriceMinor ?? 0,
        })),
      },
    };
  }

  async function save(send: boolean) {
    if (!api) {
      return;
    }
    const details = attempt ?? readForm();
    if (!details) {
      return;
    }
    if (send && details.review.totalMinor <= 0) {
      setError("Add a line with an amount before sending it.");
      return;
    }
    let recipients: ReadonlyArray<string> = [];
    try {
      await run(
        async () => {
          setBusy(send ? "send" : "draft");
          setError(null);
          // Keep the same request ID and details until we know whether the server created the draft.
          const pending = attempt ?? {
            ...details,
            input: { ...details.input, requestId: randomUUID() },
          };
          setAttempt(pending);
          const draft = await api.invoice.create(pending.input).catch((error_: unknown) => {
            if (error_ instanceof ORPCError && error_.code === "BAD_REQUEST") {
              setAttempt(null);
            }
            throw error_;
          });
          let sendFailed = false;
          if (send && draft.number === null) {
            try {
              await sendReviewedInvoice(api.invoice, draft.id, {
                ...pending.review,
                dealRevision: draft.dealRevision,
                recipients,
              });
            } catch {
              sendFailed = true;
            }
          }
          void refresh();
          router.replace({
            pathname: "/money/[id]",
            params: { id: draft.id, sendFailed: sendFailed ? "1" : undefined },
          });
        },
        send
          ? async () => {
              setBusy("send");
              setError(null);
              const preview = await api.invoice.deliveryPreview({
                companyId: details.review.companyId,
                projectId: details.input.projectId ?? undefined,
                programmeId: details.input.programmeId ?? undefined,
              });
              recipients = preview.recipients;
              const confirmed = await confirmInvoiceSend(details.review, recipients);
              if (!confirmed) {
                setBusy(null);
              }
              return confirmed;
            }
          : undefined,
      );
    } catch (error_) {
      setError(describeError(error_));
      setBusy(null);
    }
  }

  return (
    <Screen title="New invoice" back>
      {attempt ? (
        <Glass radius={26} style={styles.line}>
          <Text style={styles.label}>{invoiceRecipientAndAmount(attempt.review)}</Text>
          {busy === null ? (
            <Text style={styles.hint}>
              The draft save could not be confirmed. Try again with these details.
            </Text>
          ) : null}
        </Glass>
      ) : !choices.data ? (
        <Glass radius={28} style={styles.loading}>
          {choices.error ? (
            <Text style={styles.error}>{choices.error}</Text>
          ) : (
            <ActivityIndicator color={colors.accent} />
          )}
        </Glass>
      ) : companies.length === 0 ? (
        <Glass radius={28} style={styles.loading}>
          <Text style={styles.emptyText}>
            Add a company on the web first, then invoice it here.
          </Text>
        </Glass>
      ) : (
        <>
          <Choices
            label="Company"
            options={companies.map((one) => ({ value: one.id, label: one.name }))}
            value={companyId}
            onChange={(value) => {
              if (value === companyId) {
                return;
              }
              setCompanyId(value);
              setProjectId(null);
              setProgrammeId(null);
              setDeal(null);
              setError(null);
            }}
          />
          {projects.length > 0 ? (
            <Choices
              label="Project (optional)"
              options={[
                { value: null, label: "None" },
                ...projects.map((one) => ({ value: one.id, label: one.name })),
              ]}
              value={projectId}
              onChange={(next) => {
                setProjectId(next);
                setProgrammeId(null);
              }}
            />
          ) : null}
          {!projectId && programmes.length > 0 ? (
            <Choices
              label="Programme (optional)"
              options={[
                { value: null, label: "None" },
                ...programmes.map((one) => ({ value: one.id, label: one.name })),
              ]}
              value={programmeId}
              onChange={setProgrammeId}
            />
          ) : null}
          {companyId ? (
            <BilledDealField
              key={companyId}
              companyId={companyId}
              deal={deal}
              project={projectId !== null}
              disabled={busy !== null}
              onChange={setDeal}
            />
          ) : null}
          <Choices
            label="Currency"
            options={CURRENCIES.map((one) => ({ value: one, label: one }))}
            value={currency}
            onChange={setCurrency}
          />

          <View style={styles.group}>
            <Text style={styles.label}>Lines</Text>
            {lines.map((line, index) => (
              <Glass key={line.key} radius={26} style={styles.line}>
                <View style={styles.lineHead}>
                  <Text style={styles.lineNumber}>Line {index + 1}</Text>
                  {lines.length > 1 ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Remove line ${index + 1}`}
                      hitSlop={8}
                      onPress={() => setLines((all) => all.filter((one) => one.key !== line.key))}
                      style={styles.remove}
                    >
                      <Icon name="close" size={16} strokeWidth={2.2} />
                    </Pressable>
                  ) : null}
                </View>
                <Field
                  label="What it is for"
                  value={line.description}
                  onChangeText={(text) => change(line.key, { description: text })}
                  placeholder="Design, 10 hours"
                  maxLength={500}
                />
                <View style={styles.row}>
                  <View style={styles.quantity}>
                    <Field
                      label="Quantity"
                      value={line.quantity}
                      onChangeText={(text) => change(line.key, { quantity: text })}
                      keyboardType="decimal-pad"
                      selectTextOnFocus
                    />
                  </View>
                  <View style={styles.price}>
                    <Field
                      label={`Price of one (${currency})`}
                      value={line.price}
                      onChangeText={(text) => change(line.key, { price: text })}
                      keyboardType="decimal-pad"
                      placeholder="0.00"
                    />
                  </View>
                </View>
              </Glass>
            ))}
            <Button
              variant="glass"
              label="Add a line"
              icon={<Icon name="plus" size={20} strokeWidth={2.2} />}
              onPress={() => setLines((all) => [...all, emptyLine((all.at(-1)?.key ?? 0) + 1)])}
            />
          </View>

          <Choices
            label={`Due ${formatDay(dueOn)}`}
            options={DUE_IN.map((days) => ({ value: String(days), label: `In ${days} days` }))}
            value={String(dueIn)}
            onChange={(value) => setDueIn(value === "7" ? 7 : value === "30" ? 30 : 14)}
          />

          <Glass radius={26} style={styles.total}>
            <Text style={styles.totalLabel}>Total</Text>
            <Text style={styles.totalValue}>{formatAmount(total, currency)}</Text>
          </Glass>
        </>
      )}
      {attempt || companies.length > 0 ? (
        <>
          {error ? (
            <Text style={styles.error} accessibilityLiveRegion="polite">
              {error}
            </Text>
          ) : null}
          {can("invoice.send") ? (
            <Button
              label="Send invoice"
              busy={busy === "send"}
              disabled={busy !== null}
              icon={<Icon name="arrow" size={20} />}
              onPress={() => void save(true)}
            />
          ) : null}
          <Button
            variant="glass"
            label="Keep as a draft"
            busy={busy === "draft"}
            disabled={busy !== null}
            onPress={() => void save(false)}
          />
        </>
      ) : null}
    </Screen>
  );
}

function Choices<T extends string | null>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T | null;
  onChange: (value: T) => void;
}) {
  const styles = useStyles();
  return (
    <View style={styles.group}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel={label}>
        {options.map((one) => {
          const selected = one.value === value;
          return (
            <Pressable
              key={one.value ?? "none"}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              onPress={() => onChange(one.value)}
              style={[styles.chip, selected ? styles.chipOn : null]}
            >
              <Text
                style={[styles.chipText, selected ? styles.chipTextOn : null]}
                numberOfLines={1}
              >
                {one.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    loading: { paddingVertical: 36, paddingHorizontal: 24, alignItems: "center" },
    emptyText: { fontSize: 15, color: colors.muted, textAlign: "center", lineHeight: 21 },
    error: { fontSize: 14, color: colors.bad, paddingHorizontal: 6 },
    group: { gap: 8 },
    label: { fontSize: 14, fontWeight: "600", color: colors.ink, paddingHorizontal: 6 },
    chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    chip: {
      height: 38,
      paddingHorizontal: 16,
      borderRadius: 19,
      borderCurve: "continuous",
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.hi(0.55),
      borderWidth: 1,
      borderColor: colors.fg(0.08),
      maxWidth: "100%",
    },
    chipOn: { backgroundColor: colors.selected, borderColor: colors.ink, boxShadow: shadow.chip },
    chipText: { fontSize: 14, fontWeight: "600", color: colors.muted },
    chipTextOn: { color: colors.ink },
    line: { padding: 16, gap: 12 },
    lineHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    lineNumber: { fontSize: 13, fontWeight: "600", color: colors.muted },
    remove: {
      width: 30,
      height: 30,
      borderRadius: 15,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: colors.fg(0.06),
    },
    row: { flexDirection: "row", gap: 10 },
    quantity: { flex: 2 },
    price: { flex: 3 },
    total: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 20,
      paddingVertical: 16,
    },
    totalLabel: { fontSize: 15, fontWeight: "600", color: colors.muted },
    totalValue: {
      fontSize: 24,
      fontWeight: "700",
      color: colors.ink,
      letterSpacing: -0.4,
      fontVariant: ["tabular-nums"],
    },
    hint: { fontSize: 13, lineHeight: 19, color: colors.muted, paddingHorizontal: 6 },
  }),
);
