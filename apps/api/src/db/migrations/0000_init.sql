CREATE TYPE "public"."check_error_category" AS ENUM('TIMEOUT', 'DNS_ERROR', 'TLS_ERROR', 'CONNECTION_REFUSED', 'SSRF_BLOCKED', 'UNEXPECTED_STATUS', 'TOO_MANY_REDIRECTS', 'NETWORK_ERROR');--> statement-breakpoint
CREATE TYPE "public"."http_method" AS ENUM('GET', 'POST', 'HEAD');--> statement-breakpoint
CREATE TYPE "public"."incident_status" AS ENUM('OPEN', 'ACKNOWLEDGED', 'RESOLVED');--> statement-breakpoint
CREATE TYPE "public"."monitor_status" AS ENUM('UP', 'DEGRADED', 'DOWN', 'PAUSED', 'UNKNOWN');--> statement-breakpoint
CREATE TYPE "public"."incident_severity" AS ENUM('CRITICAL', 'WARNING');--> statement-breakpoint
CREATE TYPE "public"."webhook_source" AS ENUM('github_actions', 'ci_cd', 'cron_heartbeat', 'custom');--> statement-breakpoint
CREATE TYPE "public"."webhook_status" AS ENUM('ok', 'warn', 'fail');--> statement-breakpoint
CREATE TABLE "check_results" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"monitor_id" uuid NOT NULL,
	"status_code" integer,
	"latency_ms" integer NOT NULL,
	"is_success" boolean NOT NULL,
	"error_category" "check_error_category",
	"error_message" text,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "incidents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"monitor_id" uuid NOT NULL,
	"severity" "incident_severity" NOT NULL,
	"status" "incident_status" DEFAULT 'OPEN' NOT NULL,
	"summary" text NOT NULL,
	"cause" text NOT NULL,
	"confirmed_failures" integer DEFAULT 0 NOT NULL,
	"timeline" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"acknowledged_at" timestamp with time zone,
	"resolved_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "monitors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"url" text NOT NULL,
	"method" "http_method" DEFAULT 'GET' NOT NULL,
	"interval_sec" integer DEFAULT 60 NOT NULL,
	"timeout_ms" integer DEFAULT 5000 NOT NULL,
	"expected_status" integer DEFAULT 200 NOT NULL,
	"failure_threshold" integer DEFAULT 2 NOT NULL,
	"current_status" "monitor_status" DEFAULT 'UNKNOWN' NOT NULL,
	"ssl_expires_at" timestamp with time zone,
	"webhook_secret" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "monitors_interval_sec_check" CHECK ("monitors"."interval_sec" IN (30, 60, 300)),
	CONSTRAINT "monitors_timeout_ms_check" CHECK ("monitors"."timeout_ms" BETWEEN 500 AND 30000),
	CONSTRAINT "monitors_expected_status_check" CHECK ("monitors"."expected_status" BETWEEN 100 AND 599),
	CONSTRAINT "monitors_failure_threshold_check" CHECK ("monitors"."failure_threshold" BETWEEN 1 AND 10)
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"password_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "webhook_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"monitor_id" uuid NOT NULL,
	"source" "webhook_source" DEFAULT 'custom' NOT NULL,
	"event" text NOT NULL,
	"status" "webhook_status" NOT NULL,
	"signature_valid" boolean NOT NULL,
	"response_status" integer NOT NULL,
	"payload" jsonb NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "check_results" ADD CONSTRAINT "check_results_monitor_id_monitors_id_fk" FOREIGN KEY ("monitor_id") REFERENCES "public"."monitors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_monitor_id_monitors_id_fk" FOREIGN KEY ("monitor_id") REFERENCES "public"."monitors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "monitors" ADD CONSTRAINT "monitors_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_events" ADD CONSTRAINT "webhook_events_monitor_id_monitors_id_fk" FOREIGN KEY ("monitor_id") REFERENCES "public"."monitors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "check_results_monitor_checked_at_idx" ON "check_results" USING btree ("monitor_id","checked_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "incidents_monitor_started_at_idx" ON "incidents" USING btree ("monitor_id","started_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "incidents_unresolved_idx" ON "incidents" USING btree ("monitor_id") WHERE "incidents"."status" <> 'RESOLVED';--> statement-breakpoint
CREATE INDEX "monitors_user_id_idx" ON "monitors" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_key" ON "users" USING btree ("email");--> statement-breakpoint
CREATE INDEX "webhook_events_monitor_received_at_idx" ON "webhook_events" USING btree ("monitor_id","received_at" DESC NULLS LAST);