ALTER TYPE "public"."webhook_source" ADD VALUE 'stripe' BEFORE 'ci_cd';--> statement-breakpoint
DROP INDEX "incidents_unresolved_idx";--> statement-breakpoint
ALTER TABLE "monitors" ALTER COLUMN "failure_threshold" SET DEFAULT 3;--> statement-breakpoint
ALTER TABLE "incidents" ADD COLUMN "duration_sec" integer;--> statement-breakpoint
ALTER TABLE "monitors" ADD COLUMN "recovery_threshold" integer DEFAULT 2 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "incidents_one_open_critical_per_monitor" ON "incidents" USING btree ("monitor_id") WHERE "incidents"."status" <> 'RESOLVED' AND "incidents"."severity" = 'CRITICAL';--> statement-breakpoint
ALTER TABLE "monitors" ADD CONSTRAINT "monitors_recovery_threshold_check" CHECK ("monitors"."recovery_threshold" BETWEEN 1 AND 10);