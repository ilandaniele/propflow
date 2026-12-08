CREATE TABLE `assemblies` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`property_id` text NOT NULL,
	`created_by` text,
	`title` text NOT NULL,
	`scheduled_at` integer NOT NULL,
	`meeting_url` text,
	`quorum_percent` integer DEFAULT 50 NOT NULL,
	`status` text DEFAULT 'scheduled' NOT NULL,
	`closed_at` integer,
	`total_weight` real,
	`minutes_document_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`property_id`) REFERENCES `properties`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`minutes_document_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "assemblies_status_check" CHECK(status IN ('scheduled', 'open', 'closed')),
	CONSTRAINT "assemblies_quorum_check" CHECK(quorum_percent BETWEEN 1 AND 100)
);
--> statement-breakpoint
CREATE INDEX `idx_assemblies_org_scheduled` ON `assemblies` (`org_id`,`scheduled_at`);--> statement-breakpoint
CREATE INDEX `idx_assemblies_property` ON `assemblies` (`property_id`);--> statement-breakpoint
CREATE TABLE `assembly_agenda_items` (
	`id` text PRIMARY KEY NOT NULL,
	`assembly_id` text NOT NULL,
	`position` integer NOT NULL,
	`title` text NOT NULL,
	FOREIGN KEY (`assembly_id`) REFERENCES `assemblies`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_assembly_agenda_items_assembly` ON `assembly_agenda_items` (`assembly_id`,`position`);--> statement-breakpoint
CREATE TABLE `assembly_attendance` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`assembly_id` text NOT NULL,
	`unit_id` text NOT NULL,
	`weight` real NOT NULL,
	`recorded_by` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`assembly_id`) REFERENCES `assemblies`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`unit_id`) REFERENCES `units`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`recorded_by`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_assembly_attendance_one_per_unit` ON `assembly_attendance` (`assembly_id`,`unit_id`);--> statement-breakpoint
CREATE TABLE `assembly_votes` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`agenda_item_id` text NOT NULL,
	`unit_id` text NOT NULL,
	`weight` real NOT NULL,
	`choice` text NOT NULL,
	`profile_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`agenda_item_id`) REFERENCES `assembly_agenda_items`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`unit_id`) REFERENCES `units`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`profile_id`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "assembly_votes_choice_check" CHECK(choice IN ('yes', 'no', 'abstain'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_assembly_votes_one_per_unit` ON `assembly_votes` (`agenda_item_id`,`unit_id`);--> statement-breakpoint
ALTER TABLE `units` ADD `coefficient` text;