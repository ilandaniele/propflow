CREATE TABLE `concierge_log_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`property_id` text,
	`shift` text NOT NULL,
	`entry_date` text NOT NULL,
	`body` text NOT NULL,
	`attachment_path` text,
	`attachment_name` text,
	`attachment_mime` text,
	`created_by` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`property_id`) REFERENCES `properties`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "concierge_log_entries_shift_check" CHECK(shift IN ('morning', 'afternoon', 'night'))
);
--> statement-breakpoint
CREATE INDEX `idx_concierge_log_org_date` ON `concierge_log_entries` (`org_id`,`entry_date`);--> statement-breakpoint
CREATE TABLE `packages` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`unit_id` text NOT NULL,
	`carrier` text NOT NULL,
	`description` text,
	`photo_path` text,
	`received_at` integer NOT NULL,
	`received_by` text,
	`picked_up_at` integer,
	`picked_up_by` text,
	`pickup_recorded_by` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`unit_id`) REFERENCES `units`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`received_by`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`pickup_recorded_by`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_packages_org_pending` ON `packages` (`org_id`,`picked_up_at`);--> statement-breakpoint
CREATE INDEX `idx_packages_unit` ON `packages` (`unit_id`);--> statement-breakpoint
ALTER TABLE `notification_preferences` ADD `packages_email` integer DEFAULT true NOT NULL;