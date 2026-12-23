import { useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { describeError } from "@/lib/api";
import type { ApiClient } from "@/lib/api";
import { useLiveQuery } from "@/lib/live-query";
import { useBrand } from "@/lib/brand";
import { useSession } from "@/lib/session";
import { themed } from "@/lib/theme";

import { Background } from "./background";
import { Glass } from "./glass";
import { Icon } from "./icon";

const loadMembers = (api: ApiClient) => api.member.list();

export function ChatPeople({
  title,
  submit,
  excluded = [],
  multiple = false,
  onSubmit,
  onClose,
}: {
  title: string;
  submit: string;
  excluded?: ReadonlyArray<string>;
  multiple?: boolean;
  onSubmit: (ids: Array<string>) => Promise<void>;
  onClose: () => void;
}) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { accent } = useBrand();
  const { me } = useSession();
  const list = useLiveQuery(loadMembers);
  const people = (list.data ?? []).filter(
    (person) => person.id !== me?.membership?.id && !excluded.includes(person.id),
  );
  const [selected, setSelected] = useState<Array<string>>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const eligible = selected.filter((id) => people.some((person) => person.id === id));

  async function choose() {
    setBusy(true);
    setError(null);
    try {
      await onSubmit(eligible);
      onClose();
    } catch (error_) {
      setError(describeError(error_));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal animationType="slide" onRequestClose={onClose}>
      <Background>
        <View
          style={[
            styles.screen,
            { paddingTop: insets.top + 12, paddingBottom: insets.bottom + 16 },
          ]}
        >
          <View style={styles.header}>
            <Text style={styles.title} accessibilityRole="header">
              {title}
            </Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose}>
              <Glass interactive radius={22} style={styles.close}>
                <Icon name="close" size={20} />
              </Glass>
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={styles.people}>
            {list.error ? <Text style={styles.error}>{list.error}</Text> : null}
            {!list.data && !list.error ? <ActivityIndicator color={accent} /> : null}
            {list.data && people.length === 0 ? (
              <Text style={styles.empty}>No other active team members.</Text>
            ) : null}
            {people.map((person) => {
              const checked = eligible.includes(person.id);
              return (
                <Pressable
                  key={person.id}
                  accessibilityRole={multiple ? "checkbox" : "radio"}
                  accessibilityState={{ checked }}
                  onPress={() =>
                    setSelected((current) => {
                      if (checked) {
                        return current.filter((id) => id !== person.id);
                      }
                      return multiple ? [...eligible, person.id] : [person.id];
                    })
                  }
                  disabled={busy || (multiple && eligible.length >= 100 && !checked)}
                >
                  <Glass radius={20} interactive style={styles.person}>
                    <Text style={styles.name}>{person.name}</Text>
                    {checked ? <Icon name="check" size={20} /> : null}
                  </Glass>
                </Pressable>
              );
            })}
          </ScrollView>
          {error ? (
            <Text style={styles.error} accessibilityLiveRegion="polite">
              {error}
            </Text>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: busy || eligible.length === 0 }}
            disabled={busy || eligible.length === 0}
            onPress={() => void choose()}
            style={[
              styles.submit,
              { backgroundColor: accent },
              (busy || eligible.length === 0) && styles.disabled,
            ]}
          >
            <Text style={styles.submitText}>{submit}</Text>
          </Pressable>
        </View>
      </Background>
    </Modal>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    screen: { flex: 1, gap: 12, paddingHorizontal: 16 },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
    },
    title: { flex: 1, fontSize: 24, fontWeight: "700", color: colors.ink },
    close: { width: 44, height: 44, justifyContent: "center", alignItems: "center" },
    people: { gap: 8, paddingVertical: 6 },
    person: { flexDirection: "row", alignItems: "center", minHeight: 52, paddingHorizontal: 14 },
    name: { flex: 1, fontSize: 16, color: colors.ink },
    empty: { fontSize: 15, color: colors.muted },
    error: { fontSize: 14, color: colors.bad },
    submit: {
      borderRadius: 24,
      minHeight: 48,
      paddingHorizontal: 18,
      justifyContent: "center",
      alignItems: "center",
    },
    submitText: { fontSize: 16, fontWeight: "700", color: colors.ink },
    disabled: { opacity: 0.5 },
  }),
);
