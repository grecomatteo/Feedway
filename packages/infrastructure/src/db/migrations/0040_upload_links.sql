CREATE TABLE "upload_links" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"folder_id" uuid,
	"created_by" uuid NOT NULL,
	"connection_id" uuid,
	"client_name" text NOT NULL,
	"kind" text NOT NULL,
	"token_hash" "bytea",
	"max_files" integer NOT NULL,
	"declared" jsonb,
	"media_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"failures" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "upload_links_kind" CHECK (kind in ('page', 'put', 'url')),
	CONSTRAINT "upload_links_token" CHECK (("upload_links"."kind" = 'url') = ("upload_links"."token_hash" is null) and ("upload_links"."token_hash" is null or octet_length("upload_links"."token_hash") = 32)),
	CONSTRAINT "upload_links_max_files" CHECK ("upload_links"."max_files" between 1 and 50),
	CONSTRAINT "upload_links_client_name" CHECK (char_length("upload_links"."client_name") between 1 and 100)
);
--> statement-breakpoint
ALTER TABLE "upload_links" ADD CONSTRAINT "upload_links_workspace_fk" FOREIGN KEY ("organization_id","workspace_id") REFERENCES "public"."workspaces"("organization_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "upload_links" ADD CONSTRAINT "upload_links_member_fk" FOREIGN KEY ("organization_id","created_by") REFERENCES "public"."organization_members"("organization_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "upload_links_token_hash_idx" ON "upload_links" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "upload_links_workspace_idx" ON "upload_links" USING btree ("organization_id","workspace_id");--> statement-breakpoint
-- Hand-written from here (drizzle-kit does not manage row level security). Plan 10 Task M5: the
-- public entry finds a link by its token in the system scope only (`media/upload-links.ts`).
ALTER TABLE "upload_links" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "upload_links" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org_isolation ON "upload_links"
  USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
         OR current_setting('app.scope', true) = 'system')
  WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
         OR current_setting('app.scope', true) = 'system');
