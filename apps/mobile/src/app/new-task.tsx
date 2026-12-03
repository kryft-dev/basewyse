import { router } from "expo-router";
import { useState } from "react";

import { Button } from "@/components/button";
import { Field } from "@/components/field";
import { Sheet } from "@/components/sheet";
import { describeError } from "@/lib/api";
import { useInbox } from "@/lib/inbox";

/** Adds a task on yourself. It lands in your inbox, and everyone's open apps hear about it. */
export default function NewTask() {
  const { add } = useInbox();
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    const trimmed = title.trim();
    if (!trimmed) {
      setError("Say what needs doing.");
      return;
    }
    setBusy(true);
    try {
      await add(trimmed);
      router.back();
    } catch (error_) {
      setError(describeError(error_));
      setBusy(false);
    }
  }

  return (
    <Sheet title="New task">
      <Field
        label="What needs doing?"
        value={title}
        onChangeText={(text) => {
          setTitle(text);
          setError(null);
        }}
        placeholder="Send the Oro Coffee proposal"
        autoFocus
        returnKeyType="done"
        onSubmitEditing={() => void save()}
        maxLength={500}
        error={error}
      />
      <Button label="Add task" busy={busy} onPress={() => void save()} />
    </Sheet>
  );
}
