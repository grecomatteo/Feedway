ALTER TABLE "branding" ADD COLUMN "primary_color" text;--> statement-breakpoint
ALTER TABLE "branding" ADD COLUMN "on_primary" text;--> statement-breakpoint
ALTER TABLE "branding" ADD COLUMN "email_footer" text;--> statement-breakpoint
ALTER TABLE "branding" ADD CONSTRAINT "branding_primary_color" CHECK ("branding"."primary_color" ~ '^#[0-9a-f]{6}$');--> statement-breakpoint
ALTER TABLE "branding" ADD CONSTRAINT "branding_on_primary" CHECK (("branding"."primary_color" is null and "branding"."on_primary" is null) or ("branding"."primary_color" is not null and on_primary in ('light', 'dark')));--> statement-breakpoint
ALTER TABLE "branding" ADD CONSTRAINT "branding_email_footer" CHECK (char_length("branding"."email_footer") between 1 and 300);