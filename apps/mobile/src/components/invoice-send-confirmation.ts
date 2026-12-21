import { Alert } from "react-native";

import { invoiceSendPrompt } from "@/lib/invoice-send";
import type { InvoiceReview } from "@/lib/invoice-send";

export function confirmInvoiceSend(
  review: InvoiceReview,
  recipients: ReadonlyArray<string>,
): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      "Send invoice?",
      invoiceSendPrompt({ ...review, recipients }),
      [
        { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
        {
          text: recipients.length ? "Send invoice" : "Publish invoice",
          onPress: () => resolve(true),
        },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}
