CREATE TABLE `common_charges` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`property_id` text NOT NULL,
	`description` text NOT NULL,
	`total_amount` text NOT NULL,
	`method` text NOT NULL,
	`period` text NOT NULL,
	`due_date` text NOT NULL,
	`created_by` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`property_id`) REFERENCES `properties`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "common_charges_method_check" CHECK(method IN ('equal', 'area')),
	CONSTRAINT "common_charges_total_check" CHECK(CAST(total_amount AS REAL) > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_common_charges_property_period_description` ON `common_charges` (`org_id`,`property_id`,`period`,`description`);--> statement-breakpoint
ALTER TABLE `charges` ADD `common_charge_id` text REFERENCES common_charges(id) ON DELETE set null;--> statement-breakpoint
CREATE INDEX `idx_charges_common_charge` ON `charges` (`common_charge_id`);