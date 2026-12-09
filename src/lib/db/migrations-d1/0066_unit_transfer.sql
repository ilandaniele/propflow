CREATE TABLE `unit_transfers` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`unit_id` text NOT NULL,
	`from_contract_id` text NOT NULL,
	`to_contract_id` text NOT NULL,
	`from_tenant_id` text NOT NULL,
	`to_tenant_id` text NOT NULL,
	`delivery_date` text NOT NULL,
	`created_by` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`unit_id`) REFERENCES `units`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`from_contract_id`) REFERENCES `contracts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`to_contract_id`) REFERENCES `contracts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`from_tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`to_tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `unit_transfers_from_contract_uniq` ON `unit_transfers` (`from_contract_id`);--> statement-breakpoint
CREATE INDEX `idx_unit_transfers_org_unit` ON `unit_transfers` (`org_id`,`unit_id`);--> statement-breakpoint
CREATE INDEX `idx_unit_transfers_org_from_tenant` ON `unit_transfers` (`org_id`,`from_tenant_id`);--> statement-breakpoint
ALTER TABLE `tenants` ADD `is_developer` integer DEFAULT false NOT NULL;