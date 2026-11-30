CREATE TABLE "agent_previews" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"rows" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	CONSTRAINT "agent_previews_kind" CHECK ("agent_previews"."kind" in ('plan', 'bulk')),
	CONSTRAINT "agent_previews_rows" CHECK (jsonb_typeof("agent_previews"."rows") = 'array')
);
--> statement-breakpoint
ALTER TABLE "bulk_imports" DROP CONSTRAINT "bulk_imports_source";--> statement-breakpoint
ALTER TABLE "bulk_imports" ADD COLUMN "agent" jsonb;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "agent_via" text;--> statement-breakpoint
ALTER TABLE "agent_previews" ADD CONSTRAINT "agent_previews_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_previews" ADD CONSTRAINT "agent_previews_connection_id_agent_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."agent_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_previews" ADD CONSTRAINT "agent_previews_workspace_fk" FOREIGN KEY ("organization_id","workspace_id") REFERENCES "public"."workspaces"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_previews_expires_idx" ON "agent_previews" USING btree ("expires_at");--> statement-breakpoint
ALTER TABLE "bulk_imports" ADD CONSTRAINT "bulk_imports_agent" CHECK ("bulk_imports"."agent" is null or jsonb_typeof("bulk_imports"."agent") = 'object');--> statement-breakpoint
ALTER TABLE "bulk_imports" ADD CONSTRAINT "bulk_imports_source" CHECK (source in ('files', 'csv', 'duplicate', 'agent'));--> statement-breakpoint
ALTER TABLE "posts" ADD CONSTRAINT "posts_agent_via" CHECK (char_length(agent_via) between 1 and 60);--> statement-breakpoint
-- Hand-written from here (drizzle-kit does not manage row level security). Plan 10 Tasks M7 and
-- M8: a preview belongs to the agency of the connection that asked for it.
ALTER TABLE "agent_previews" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "agent_previews" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org_isolation ON "agent_previews"
  USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
         OR current_setting('app.scope', true) = 'system')
  WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
         OR current_setting('app.scope', true) = 'system');
