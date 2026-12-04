CREATE TABLE "account_followers" (
	"organization_id" uuid NOT NULL,
	"social_account_id" uuid NOT NULL,
	"read_at" timestamp with time zone NOT NULL,
	"followers" integer NOT NULL,
	CONSTRAINT "account_followers_organization_id_social_account_id_read_at_pk" PRIMARY KEY("organization_id","social_account_id","read_at"),
	CONSTRAINT "account_followers_followers" CHECK ("account_followers"."followers" >= 0)
);
--> statement-breakpoint
CREATE TABLE "account_stats_daily" (
	"organization_id" uuid NOT NULL,
	"social_account_id" uuid NOT NULL,
	"day" date NOT NULL,
	"followers" integer,
	"metrics" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"fetched_at" timestamp with time zone NOT NULL,
	CONSTRAINT "account_stats_daily_organization_id_social_account_id_day_pk" PRIMARY KEY("organization_id","social_account_id","day"),
	CONSTRAINT "account_stats_daily_followers" CHECK ("account_stats_daily"."followers" is null or "account_stats_daily"."followers" >= 0)
);
--> statement-breakpoint
CREATE TABLE "account_stats_period" (
	"organization_id" uuid NOT NULL,
	"social_account_id" uuid NOT NULL,
	"period" text NOT NULL,
	"from_day" date NOT NULL,
	"to_day" date NOT NULL,
	"metrics" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"fetched_at" timestamp with time zone NOT NULL,
	CONSTRAINT "account_stats_period_organization_id_social_account_id_period_from_day_to_day_pk" PRIMARY KEY("organization_id","social_account_id","period","from_day","to_day"),
	CONSTRAINT "account_stats_period_period" CHECK (period in ('last_7', 'last_28', 'month', 'custom')),
	CONSTRAINT "account_stats_period_days" CHECK ("account_stats_period"."from_day" <= "account_stats_period"."to_day")
);
--> statement-breakpoint
CREATE TABLE "insights_account_state" (
	"organization_id" uuid NOT NULL,
	"social_account_id" uuid NOT NULL,
	"last_round_at" timestamp with time zone,
	"last_status" text,
	"history_before" date,
	"history_done" boolean DEFAULT false NOT NULL,
	"media_cursor" text,
	"media_done" boolean DEFAULT false NOT NULL,
	"history_day" date,
	"history_calls" integer DEFAULT 0 NOT NULL,
	"refreshed_at" timestamp with time zone,
	"listed_until" timestamp with time zone,
	"days_until" date,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "insights_account_state_organization_id_social_account_id_pk" PRIMARY KEY("organization_id","social_account_id"),
	CONSTRAINT "insights_account_state_calls" CHECK ("insights_account_state"."history_calls" >= 0)
);
--> statement-breakpoint
CREATE TABLE "insights_report_settings" (
	"organization_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"report_accounts" jsonb,
	"report_sections" jsonb,
	"note" text DEFAULT '' NOT NULL,
	"share_in_link" boolean DEFAULT false NOT NULL,
	"link_accounts" jsonb,
	"link_sections" jsonb,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "insights_report_settings_organization_id_workspace_id_pk" PRIMARY KEY("organization_id","workspace_id"),
	CONSTRAINT "insights_report_settings_note" CHECK (char_length(note) <= 1000)
);
--> statement-breakpoint
CREATE TABLE "post_stats" (
	"id" uuid PRIMARY KEY NOT NULL,
	"organization_id" uuid NOT NULL,
	"social_account_id" uuid NOT NULL,
	"external_media_id" text NOT NULL,
	"post_target_id" uuid,
	"media_type" text NOT NULL,
	"published_at" timestamp with time zone,
	"permalink" text,
	"thumbnail_key" text,
	"metrics" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"fetched_at" timestamp with time zone,
	"next_fetch_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "post_stats_media" UNIQUE("organization_id","social_account_id","external_media_id"),
	CONSTRAINT "post_stats_media_type" CHECK (media_type in ('image', 'video', 'carousel', 'reel', 'story', 'post')),
	CONSTRAINT "post_stats_external_id" CHECK (char_length("post_stats"."external_media_id") between 1 and 64)
);
--> statement-breakpoint
ALTER TABLE "account_followers" ADD CONSTRAINT "account_followers_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_followers" ADD CONSTRAINT "account_followers_account_fk" FOREIGN KEY ("organization_id","social_account_id") REFERENCES "public"."social_accounts"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_stats_daily" ADD CONSTRAINT "account_stats_daily_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_stats_daily" ADD CONSTRAINT "account_stats_daily_account_fk" FOREIGN KEY ("organization_id","social_account_id") REFERENCES "public"."social_accounts"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_stats_period" ADD CONSTRAINT "account_stats_period_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_stats_period" ADD CONSTRAINT "account_stats_period_account_fk" FOREIGN KEY ("organization_id","social_account_id") REFERENCES "public"."social_accounts"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insights_account_state" ADD CONSTRAINT "insights_account_state_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insights_account_state" ADD CONSTRAINT "insights_account_state_account_fk" FOREIGN KEY ("organization_id","social_account_id") REFERENCES "public"."social_accounts"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insights_report_settings" ADD CONSTRAINT "insights_report_settings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "insights_report_settings" ADD CONSTRAINT "insights_report_settings_workspace_fk" FOREIGN KEY ("organization_id","workspace_id") REFERENCES "public"."workspaces"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "post_stats" ADD CONSTRAINT "post_stats_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "post_stats" ADD CONSTRAINT "post_stats_account_fk" FOREIGN KEY ("organization_id","social_account_id") REFERENCES "public"."social_accounts"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "post_stats_due_idx" ON "post_stats" USING btree ("next_fetch_at") WHERE "post_stats"."next_fetch_at" is not null;--> statement-breakpoint
CREATE INDEX "post_stats_account_published_idx" ON "post_stats" USING btree ("organization_id","social_account_id","published_at");--> statement-breakpoint
-- Hand-written from here (drizzle-kit has no SET NULL on a column of its own here and does not
-- manage row level security). Plan 12b, Task S2.
-- The post of Feedway a post's numbers belong to: a deleted post leaves the numbers, without it.
-- Composite, as every reference between agencies' tables: a destination of the same agency and
-- the same account only (the target of the key is new on post_targets).
ALTER TABLE "post_targets" ADD CONSTRAINT "post_targets_account_target"
  UNIQUE ("organization_id","account_id","id");--> statement-breakpoint
ALTER TABLE "post_stats" ADD CONSTRAINT "post_stats_post_target_fk"
  FOREIGN KEY ("organization_id","social_account_id","post_target_id")
  REFERENCES "public"."post_targets"("organization_id","account_id","id")
  ON DELETE SET NULL ("post_target_id");--> statement-breakpoint
CREATE INDEX "post_stats_post_target_idx" ON "post_stats" USING btree ("post_target_id") WHERE "post_target_id" is not null;--> statement-breakpoint
ALTER TABLE "account_stats_daily" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "account_stats_daily" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org_isolation ON "account_stats_daily"
  USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
         OR current_setting('app.scope', true) = 'system')
  WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
         OR current_setting('app.scope', true) = 'system');--> statement-breakpoint
ALTER TABLE "account_followers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "account_followers" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org_isolation ON "account_followers"
  USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
         OR current_setting('app.scope', true) = 'system')
  WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
         OR current_setting('app.scope', true) = 'system');--> statement-breakpoint
ALTER TABLE "account_stats_period" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "account_stats_period" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org_isolation ON "account_stats_period"
  USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
         OR current_setting('app.scope', true) = 'system')
  WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
         OR current_setting('app.scope', true) = 'system');--> statement-breakpoint
ALTER TABLE "post_stats" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "post_stats" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org_isolation ON "post_stats"
  USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
         OR current_setting('app.scope', true) = 'system')
  WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
         OR current_setting('app.scope', true) = 'system');--> statement-breakpoint
ALTER TABLE "insights_account_state" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "insights_account_state" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org_isolation ON "insights_account_state"
  USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
         OR current_setting('app.scope', true) = 'system')
  WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
         OR current_setting('app.scope', true) = 'system');--> statement-breakpoint
ALTER TABLE "insights_report_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "insights_report_settings" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY org_isolation ON "insights_report_settings"
  USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
         OR current_setting('app.scope', true) = 'system')
  WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
         OR current_setting('app.scope', true) = 'system');
