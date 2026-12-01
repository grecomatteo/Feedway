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
-- `audit_shorten_ips`. The rules are inside, never the caller's: 31 days (`MAINTENANCE_KEEP`),
-- the anonymization notices and skips the retention reads back kept 25 months
-- (`AUDIT_ACTIONS_KEPT`), at most 10000 rows a call. It runs as the table owner but stays under
-- FORCE ROW LEVEL SECURITY: an agency's scope reaches only its own entries, the system scope
-- (with `platform_only`) the entries of no agency.
CREATE FUNCTION audit_purge(platform_only boolean, max_rows integer) RETURNS integer
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  IF platform_only THEN
    WITH s AS (
      DELETE FROM public.audit_log WHERE id IN (
        SELECT id FROM public.audit_log
         WHERE organization_id IS NULL
           AND created_at < now() - interval '31 days'
           AND (action NOT IN ('user.anonymization_scheduled', 'user.anonymization_skipped')
                OR created_at < now() - interval '760 days')
         LIMIT least(max_rows, 10000))
      RETURNING 1)
    SELECT count(*)::int FROM s INTO n;
  ELSE
    WITH s AS (
      DELETE FROM public.audit_log WHERE id IN (
        SELECT id FROM public.audit_log
         WHERE organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
           AND created_at < now() - interval '31 days'
           AND (action NOT IN ('user.anonymization_scheduled', 'user.anonymization_skipped')
                OR created_at < now() - interval '760 days')
         LIMIT least(max_rows, 10000))
      RETURNING 1)
    SELECT count(*)::int FROM s INTO n;
  END IF;
  RETURN n;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION audit_purge(boolean, integer) FROM PUBLIC;
