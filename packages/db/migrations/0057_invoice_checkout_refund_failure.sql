ALTER TABLE "invoice_checkout_refund" ADD COLUMN "failure_entry_id" uuid;
--> statement-breakpoint
ALTER TABLE "invoice_checkout_refund" ADD CONSTRAINT "invoice_checkout_refund_failure_entry_fk"
  FOREIGN KEY ("workspace_id", "failure_entry_id") REFERENCES "journal_entry" ("workspace_id", "id");
--> statement-breakpoint
GRANT UPDATE ("failure_entry_id") ON "invoice_checkout_refund" TO basewyse_app;
