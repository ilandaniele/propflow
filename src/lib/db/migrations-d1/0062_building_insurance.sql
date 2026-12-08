CREATE TABLE `building_insurance_policies` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`property_id` text NOT NULL,
	`insurer` text NOT NULL,
	`coverage_type` text NOT NULL,
	`coverage_description` text,
	`policy_number` text NOT NULL,
	`start_date` text NOT NULL,
	`end_date` text NOT NULL,
	`premium_amount` text NOT NULL,
	`currency` text DEFAULT 'PEN' NOT NULL,
	`document_id` text,
	`expiry_notified_for` text,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`property_id`) REFERENCES `properties`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "building_insurance_coverage_type_check" CHECK(coverage_type IN ('fire','earthquake','all_risk','liability','other')),
	CONSTRAINT "building_insurance_dates_check" CHECK(end_date >= start_date)
);
--> statement-breakpoint
CREATE INDEX `idx_building_insurance_org_end` ON `building_insurance_policies` (`org_id`,`archived_at`,`end_date`);--> statement-breakpoint
CREATE INDEX `idx_building_insurance_property` ON `building_insurance_policies` (`property_id`);