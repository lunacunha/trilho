ALTER TYPE "public"."application_status" ADD VALUE 'draft' BEFORE 'sent';--> statement-breakpoint
ALTER TABLE "application" ALTER COLUMN "date_sent" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "application" ADD COLUMN "deadline" date;--> statement-breakpoint
ALTER TABLE "application" ADD CONSTRAINT "application_draft_date_sent" CHECK ((("application"."current_status")::text = 'draft') = ("application"."date_sent" IS NULL));