ALTER TABLE "channel_read" ADD COLUMN "last_read_message_id" uuid;--> statement-breakpoint
ALTER TABLE "thread_read" ADD COLUMN "last_read_message_id" uuid;