CREATE TABLE `late_fee_settings` (
	`org_id` text PRIMARY KEY NOT NULL,
	`enabled` integer DEFAULT false NOT NULL,
	`mode` text DEFAULT 'rate' NOT NULL,
	`monthly_rate_percent` text,
	`fixed_amount` text,
	`grace_days` integer DEFAULT 0 NOT NULL,
	`cap_percent` text,
	`updated_by` text,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`updated_by`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "late_fee_settings_mode_check" CHECK(mode IN ('rate', 'fixed')),
	CONSTRAINT "late_fee_settings_rate_check" CHECK(mode <> 'rate' OR CAST(monthly_rate_percent AS REAL) > 0),
	CONSTRAINT "late_fee_settings_fixed_check" CHECK(mode <> 'fixed' OR CAST(fixed_amount AS REAL) > 0),
	CONSTRAINT "late_fee_settings_grace_check" CHECK(grace_days >= 0)
);
--> statement-breakpoint
CREATE TABLE `late_fee_waivers` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`source_charge_id` text NOT NULL,
	`contract_id` text NOT NULL,
	`tenant_id` text NOT NULL,
	`seq` integer NOT NULL,
	`amount` text NOT NULL,
	`description` text,
	`reason` text NOT NULL,
	`waived_by` text,
	`waived_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_charge_id`) REFERENCES `charges`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`contract_id`) REFERENCES `contracts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`waived_by`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_late_fee_waivers_source_seq` ON `late_fee_waivers` (`source_charge_id`,`seq`);--> statement-breakpoint
CREATE INDEX `idx_late_fee_waivers_org_tenant` ON `late_fee_waivers` (`org_id`,`tenant_id`);--> statement-breakpoint
ALTER TABLE `charges` ADD `late_fee_source_charge_id` text REFERENCES charges(id) ON DELETE cascade;--> statement-breakpoint
ALTER TABLE `charges` ADD `late_fee_seq` integer;--> statement-breakpoint
CREATE UNIQUE INDEX `uq_charges_late_fee_source_seq` ON `charges` (`late_fee_source_charge_id`,`late_fee_seq`);