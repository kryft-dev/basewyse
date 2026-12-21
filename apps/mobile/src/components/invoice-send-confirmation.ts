import { Alert } from "react-native";

import { invoiceRecipientAndAmount } from "@/lib/invoice-send";
import type { InvoiceReview } from "@/lib/invoice-send";

export function confirmInvoiceSend(review: InvoiceReview): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      "Send invoice?",
      `${invoiceRecipientAndAmount(review)}\n\nSending assigns the next invoice number and publishes it in the client's portal. No email is sent.`,
      [
        { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
        { text: "Send invoice", onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}
