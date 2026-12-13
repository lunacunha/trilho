CREATE TYPE "public"."review_document_type" AS ENUM('cv', 'cover_letter', 'portfolio');--> statement-breakpoint
CREATE TYPE "public"."review_status" AS ENUM('awaiting_upload', 'in_review', 'changes_requested', 'approved', 'cancelled');--> statement-breakpoint
CREATE TABLE "review_request" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"application_id" uuid NOT NULL,
	"greenlight_id" text NOT NULL,
	"document_type" "review_document_type" NOT NULL,
	"status" "review_status" DEFAULT 'awaiting_upload' NOT NULL,
	"current_step" smallint,
	"total_steps" smallint NOT NULL,
	"current_step_name" text,
	"latest_version" integer,
	"approved_version" integer,
	"last_sequence" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "review_request_greenlight_id_unique" UNIQUE("greenlight_id")
);
--> statement-breakpoint
CREATE TABLE "webhook_event" (
	"event_id" text PRIMARY KEY NOT NULL,
	"review_request_id" uuid NOT NULL,
	"type" text NOT NULL,
	"sequence" integer NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"applied" boolean NOT NULL
);
--> statement-breakpoint
ALTER TABLE "review_request" ADD CONSTRAINT "review_request_application_id_application_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."application"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_event" ADD CONSTRAINT "webhook_event_review_request_id_review_request_id_fk" FOREIGN KEY ("review_request_id") REFERENCES "public"."review_request"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "review_request_active_unique" ON "review_request" USING btree ("application_id","document_type") WHERE "review_request"."status" NOT IN ('approved', 'cancelled');--> statement-breakpoint
CREATE INDEX "webhook_event_review_request_id_idx" ON "webhook_event" USING btree ("review_request_id");