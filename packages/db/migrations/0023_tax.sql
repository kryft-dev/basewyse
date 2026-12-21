ALTER TABLE "finance_settings" ADD COLUMN "tax_country" text;--> statement-breakpoint
ALTER TABLE "finance_settings" ADD COLUMN "cash_limit_minor" bigint;--> statement-breakpoint
ALTER TABLE "company" ADD COLUMN "tax_status" text;