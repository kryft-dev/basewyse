import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { themed } from "@/lib/theme";

import { Glass } from "./glass";
import { Icon } from "./icon";

export interface TaskPerson {
  id: string;
  name: string;
}

export const MAX_ASSIGNEES = 20;

export function TaskPeoplePicker({
  label,
  emptyLabel,
  options,
  selected,
  onChange,
  multiple = false,
  allowEmpty = true,
  disabled = false,
}: {
  label: string;
  emptyLabel: string;
  options: ReadonlyArray<TaskPerson>;
  selected: ReadonlyArray<TaskPerson>;
  onChange: (people: ReadonlyArray<TaskPerson>) => void;
  multiple?: boolean;
  allowEmpty?: boolean;
  disabled?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const styles = useStyles();
  const historical = selected.filter((person) => !options.some(({ id }) => id === person.id));
  const summary = selected.length ? selected.map(({ name }) => name).join(", ") : emptyLabel;
  return (
    <Glass radius={22} style={styles.card}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}, ${summary}`}
        accessibilityState={{ expanded, disabled }}
        onPress={() => setExpanded((previous) => !previous)}
        disabled={disabled}
        style={styles.row}
      >
        <View style={styles.summary}>
          <Text style={styles.label}>{label}</Text>
          <Text style={styles.value}>{summary}</Text>
        </View>
        <Icon name="chevron" color={styles.label.color} size={18} />
      </Pressable>
      {expanded ? (
        <View style={styles.options}>
          {allowEmpty ? (
            <Choice
              label={emptyLabel}
              checked={selected.length === 0}
              multiple={multiple}
              disabled={disabled}
              onPress={() => onChange([])}
            />
          ) : null}
          {[...options, ...historical].map((person) => {
            const checked = selected.some(({ id }) => id === person.id);
            const eligible = !historical.some(({ id }) => id === person.id);
            return (
              <Choice
                key={person.id}
                label={eligible || !allowEmpty ? person.name : `${person.name} · Remove assignment`}
                checked={checked}
                multiple={multiple}
                disabled={
                  disabled ||
                  (!allowEmpty && checked) ||
                  (multiple && !checked && selected.length >= MAX_ASSIGNEES)
                }
                onPress={() => {
                  onChange(
                    checked
                      ? selected.filter(({ id }) => id !== person.id)
                      : multiple
                        ? [...selected, person]
                        : [person],
                  );
                  if (!multiple) {
                    setExpanded(false);
                  }
                }}
              />
            );
          })}
          {multiple && selected.length >= MAX_ASSIGNEES ? (
            <Text style={styles.limit}>You can choose up to {MAX_ASSIGNEES} assignees.</Text>
          ) : null}
        </View>
      ) : null}
    </Glass>
  );
}

function Choice({
  label,
  checked,
  multiple,
  disabled,
  onPress,
}: {
  label: string;
  checked: boolean;
  multiple: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole={multiple ? "checkbox" : "radio"}
      accessibilityState={{ checked, disabled }}
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [styles.choice, pressed ? styles.pressed : null]}
    >
      <View style={[styles.indicator, checked ? styles.checked : null]}>
        {checked ? <Icon name="check" size={14} color={styles.checked.color} /> : null}
      </View>
      <Text style={styles.choiceLabel}>{label}</Text>
    </Pressable>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    card: { overflow: "hidden" },
    row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 54, padding: 12 },
    summary: { flex: 1, gap: 4 },
    label: { fontSize: 13, fontWeight: "600", color: colors.muted },
    value: { fontSize: 16, color: colors.ink },
    options: { paddingBottom: 6 },
    choice: {
      minHeight: 48,
      paddingHorizontal: 12,
      paddingVertical: 8,
      gap: 10,
      flexDirection: "row",
      alignItems: "center",
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.hairline,
    },
    pressed: { backgroundColor: colors.hi(0.5) },
    choiceLabel: { flex: 1, fontSize: 15, color: colors.ink },
    indicator: {
      width: 22,
      height: 22,
      borderRadius: 7,
      borderWidth: 1,
      borderColor: colors.muted,
      alignItems: "center",
      justifyContent: "center",
    },
    checked: { backgroundColor: colors.accent, borderColor: colors.accent, color: colors.onAccent },
    limit: { fontSize: 13, color: colors.muted, padding: 12 },
  }),
);
