CREATE TABLE "maintenance_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	"status" text DEFAULT 'running' NOT NULL,
	"removed" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"error_text" text,
	CONSTRAINT "maintenance_runs_status" CHECK (status in ('running', 'done', 'failed'))
);
--> statement-breakpoint
DROP INDEX "notifications_user_idx";--> statement-breakpoint
ALTER TABLE "notifications" ALTER COLUMN "created_at" SET DATA TYPE timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "notifications" ALTER COLUMN "created_at" SET DEFAULT now();--> statement-breakpoint
CREATE INDEX "maintenance_runs_started_idx" ON "maintenance_runs" USING btree ("started_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "notifications_user_created_idx" ON "notifications" USING btree ("user_id","created_at" DESC NULLS FIRST,"id" DESC NULLS FIRST);--> statement-breakpoint
-- Hand-written from here. The activity log is kept a month (plan 11 Task 3, Matteo 1/12): the
-- runtime role cannot delete from it (append-only), so this function is its only delete, like
-- `audit_shorten_ips`. It runs as the table owner but stays under FORCE ROW LEVEL SECURITY: an
-- agency's scope reaches only its own entries, the system scope every entry.
CREATE FUNCTION audit_purge(before timestamptz, keep text[], platform_only boolean, max_rows integer)
  RETURNS integer
  LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH s AS (
    DELETE FROM audit_log WHERE id IN (
      SELECT id FROM audit_log
       WHERE created_at < before
         AND action <> ALL (keep)
         AND (organization_id IS NULL) = platform_only
       LIMIT max_rows)
    RETURNING 1)
  SELECT count(*)::int FROM s $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION audit_purge(timestamptz, text[], boolean, integer) FROM PUBLIC;
