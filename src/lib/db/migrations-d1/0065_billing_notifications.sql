CREATE TABLE `billing_notice_settings` (
	`org_id` text PRIMARY KEY NOT NULL,
	`enabled` integer DEFAULT false NOT NULL,
	`enabled_at` integer,
	`due_reminder_days` integer DEFAULT 3 NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "billing_notice_settings_days_check" CHECK(due_reminder_days BETWEEN 0 AND 15)
);
--> statement-breakpoint
CREATE TABLE `billing_notices` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`kind` text NOT NULL,
	`target_id` text NOT NULL,
	`tenant_id` text,
	`channel` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`error` text,
	`attempts` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "billing_notices_kind_check" CHECK(kind IN ('charge_issued','payment_due','payment_confirmed')),
	CONSTRAINT "billing_notices_channel_check" CHECK(channel IS NULL OR channel IN ('whatsapp','email')),
	CONSTRAINT "billing_notices_status_check" CHECK(status IN ('pending','sent','failed','skipped'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_billing_notices_org_kind_target` ON `billing_notices` (`org_id`,`kind`,`target_id`);--> statement-breakpoint
CREATE INDEX `idx_billing_notices_org_created` ON `billing_notices` (`org_id`,`created_at`);