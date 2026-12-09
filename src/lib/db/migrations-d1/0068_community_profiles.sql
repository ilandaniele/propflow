CREATE TABLE `community_roles` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`tenant_id` text NOT NULL,
	`property_id` text NOT NULL,
	`role` text NOT NULL,
	`created_by` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tenant_id`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`property_id`) REFERENCES `properties`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "community_roles_role_check" CHECK(role IN ('committee'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `community_roles_tenant_property_role_uniq` ON `community_roles` (`tenant_id`,`property_id`,`role`);--> statement-breakpoint
CREATE INDEX `idx_community_roles_org_property` ON `community_roles` (`org_id`,`property_id`);