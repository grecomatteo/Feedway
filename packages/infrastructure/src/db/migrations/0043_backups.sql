CREATE TABLE "backup_installation" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"installed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "backup_installation_one_row" CHECK ("backup_installation"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE "backup_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"requested_by" uuid,
	"requested_at" timestamp with time zone NOT NULL,
	"taken_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "backup_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	"status" text NOT NULL,
	"dump_bytes" bigint,
	"library_bytes" bigint,
	"library_files" integer,
	"verified" boolean,
	"error_code" text,
	"error_text" text,
	"free_bytes" bigint,
	"total_bytes" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "backup_runs_kind" CHECK (kind in ('scheduled', 'requested')),
	CONSTRAINT "backup_runs_status" CHECK (status in ('running', 'ok', 'failed')),
	CONSTRAINT "backup_runs_error_code" CHECK (error_code in ('dump_failed', 'restore_check_failed', 'restore_check_skipped', 'encrypt_failed', 'write_failed', 'library_failed', 'interrupted', 'unexpected')),
	CONSTRAINT "backup_runs_error_text" CHECK (char_length(error_text) <= 500),
	CONSTRAINT "backup_runs_finished" CHECK (("backup_runs"."status" = 'running') = ("backup_runs"."finished_at" is null))
);
--> statement-breakpoint
CREATE TABLE "restore_checks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"status" text NOT NULL,
	"dump_name" text NOT NULL,
	"tables_checked" integer DEFAULT 0 NOT NULL,
	"error_text" text,
	CONSTRAINT "restore_checks_status" CHECK (status in ('ok', 'failed')),
	CONSTRAINT "restore_checks_error_text" CHECK (char_length(error_text) <= 500)
);
--> statement-breakpoint
ALTER TABLE "backup_requests" ADD CONSTRAINT "backup_requests_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "backup_requests_open_idx" ON "backup_requests" USING btree ("requested_at") WHERE "backup_requests"."taken_at" is null;--> statement-breakpoint
CREATE INDEX "backup_runs_started_idx" ON "backup_runs" USING btree ("started_at");--> statement-breakpoint
CREATE INDEX "restore_checks_checked_idx" ON "restore_checks" USING btree ("checked_at");--> statement-breakpoint
-- the moment the backup came to this installation (plan 11 Task 1): the 26 hours of the
-- missing-backup alarm count from here until the first run goes well
INSERT INTO "backup_installation" ("id", "installed_at") VALUES (1, now());--> statement-breakpoint
-- by hand (drizzle cannot say it, schema.ts keeps the comment): the events of the platform have
-- no agency, and with NULLs distinct two of them with the same key never met (plan 11 Task 1)
DROP INDEX "outbox_events_dedupe_idx";--> statement-breakpoint
CREATE UNIQUE INDEX "outbox_events_dedupe_idx" ON "outbox_events" USING btree ("organization_id","dedupe_key") NULLS NOT DISTINCT WHERE "outbox_events"."dedupe_key" is not null;
