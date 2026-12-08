CREATE TABLE `access_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`contract_id` text,
	`tenant_id` text,
	`unit_id` text,
	`method` text NOT NULL,
	`result` text NOT NULL,
	`reason` text,
	`scanned_by` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`contract_id`) REFERENCES `contracts`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`unit_id`) REFERENCES `units`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`scanned_by`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "access_entries_method_check" CHECK(method IN ('qr')),
	CONSTRAINT "access_entries_result_check" CHECK(result IN ('granted', 'denied'))
);
--> statement-breakpoint
CREATE INDEX `idx_access_entries_org_created` ON `access_entries` (`org_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_access_entries_contract` ON `access_entries` (`contract_id`);