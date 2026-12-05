import { router } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { Button } from "@/components/button";
import { Icon } from "@/components/icon";
import { Sheet } from "@/components/sheet";
import { useSession } from "@/lib/session";
import { themed } from "@/lib/theme";

/** Who is signed in, to which workspace on which instance, and the way out. */
export default function Profile() {
  const styles = useStyles();
  const { me, workspace, instance, signOut, client, can } = useSession();
  // What they are here: the owner flag and their roles, which say what they may do.
  const roles = [
    ...(me?.membership?.owner ? ["Owner"] : []),
    ...(me?.membership?.roles.map((one) => one.name) ?? []),
  ];
  const [busy, setBusy] = useState(false);

  return (
    <Sheet title={me?.user.name ?? "You"}>
      <View style={styles.rows}>
        <Row label="Email" value={me?.user.email ?? ""} />
        <Row label="Workspace" value={workspace?.name ?? ""} />
        <Row label={roles.length === 1 ? "Role" : "Roles"} value={roles.join(", ") || "None"} />
        <Row label="Basewyse address" value={instance ?? ""} last />
      </View>
      {!client && can("project.view.project") ? (
        <Button
          variant="glass"
          label="Projects"
          icon={<Icon name="projects" size={20} />}
          onPress={() => {
            router.back();
            router.push("/projects");
          }}
        />
      ) : null}
      {!client && (can("deal.view.own") || can("lead.view.own")) ? (
        <Button
          variant="glass"
          label="Sales"
          icon={<Icon name="pipeline" size={20} />}
          onPress={() => {
            router.back();
            router.push("/sales");
          }}
        />
      ) : null}
      {!client && can("document.view.own") ? (
        <Button
          variant="glass"
          label="Documents"
          icon={<Icon name="document" size={20} />}
          onPress={() => {
            router.back();
            router.push("/documents");
          }}
        />
      ) : null}
      <Button
        variant="glass"
        label="Sign out"
        busy={busy}
        icon={<Icon name="signOut" size={20} />}
        onPress={() => {
          setBusy(true);
          // Close the sheet first, so the tabs it floats over are not taken away from under it.
          router.back();
          void signOut();
        }}
      />
    </Sheet>
  );
}

function Row({ label, value, last }: { label: string; value: string; last?: boolean }) {
  const styles = useStyles();
  return (
    <View style={[styles.row, last ? null : styles.rule]}>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.value} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    rows: {
      borderRadius: 22,
      borderCurve: "continuous",
      backgroundColor: colors.fg(0.04),
      paddingHorizontal: 16,
    },
    row: { paddingVertical: 12, gap: 2 },
    rule: { borderBottomWidth: 1, borderBottomColor: colors.hairline },
    label: { fontSize: 13, color: colors.muted },
    value: { fontSize: 16, color: colors.ink },
  }),
);
