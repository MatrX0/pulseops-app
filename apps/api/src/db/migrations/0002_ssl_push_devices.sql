CREATE TYPE "public"."device_platform" AS ENUM('ios', 'android');--> statement-breakpoint
CREATE TYPE "public"."incident_kind" AS ENUM('AVAILABILITY', 'SSL_EXPIRY');--> statement-breakpoint
CREATE TABLE "device_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"push_token" text NOT NULL,
	"platform" "device_platform" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DROP INDEX "incidents_one_open_critical_per_monitor";--> statement-breakpoint
ALTER TABLE "incidents" ADD COLUMN "kind" "incident_kind" DEFAULT 'AVAILABILITY' NOT NULL;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "ssl_subject" text;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "ssl_issuer" text;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "ssl_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "device_tokens" ADD CONSTRAINT "device_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "device_tokens_push_token_key" ON "device_tokens" USING btree ("push_token");--> statement-breakpoint
CREATE INDEX "device_tokens_user_id_idx" ON "device_tokens" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "incidents_one_open_per_monitor_kind" ON "incidents" USING btree ("monitor_id","kind") WHERE "incidents"."status" <> 'RESOLVED';