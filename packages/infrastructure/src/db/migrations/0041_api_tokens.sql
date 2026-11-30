ALTER TABLE "idempotency_keys" DROP CONSTRAINT "idempotency_keys_connection_id_agent_connections_id_fk";
--> statement-breakpoint
ALTER TABLE "agent_previews" DROP CONSTRAINT "agent_previews_connection_id_agent_connections_id_fk";
--> statement-breakpoint
ALTER TABLE "api_tokens" ALTER COLUMN "scopes" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "api_tokens" ADD COLUMN "revoked_by" uuid;--> statement-breakpoint
ALTER TABLE "api_tokens" ADD COLUMN "revoked_reason" text;--> statement-breakpoint
ALTER TABLE "api_tokens" ADD COLUMN "last_used_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "api_tokens" ADD COLUMN "last_ip" "inet";--> statement-breakpoint
CREATE INDEX "api_tokens_user_idx" ON "api_tokens" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "api_tokens" ADD CONSTRAINT "api_tokens_name" CHECK (char_length(name) between 1 and 60);--> statement-breakpoint
ALTER TABLE "api_tokens" ADD CONSTRAINT "api_tokens_scopes" CHECK (scopes <@ array['read', 'drafts', 'schedule', 'publish']::text[] and 'read' = any(scopes));--> statement-breakpoint
ALTER TABLE "api_tokens" ADD CONSTRAINT "api_tokens_revoked" CHECK (("api_tokens"."revoked_at" is null) = ("api_tokens"."revoked_reason" is null));--> statement-breakpoint
-- Hand-written from here. Plan 10 Task M9: «Il mio account» lists a person's tokens of every
-- agency in the person's own scope (no agency set), as `own_connections_read` does for the
-- agents. Never inside an agency's scope; revoking one goes through its agency's scope.
CREATE POLICY own_tokens_read ON "api_tokens" FOR SELECT
  USING (nullif(current_setting('app.organization_id', true), '') IS NULL
         AND user_id = nullif(current_setting('app.user_id', true), '')::uuid);
