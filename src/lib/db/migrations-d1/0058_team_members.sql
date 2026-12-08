CREATE TABLE `team_invitations` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`email` text NOT NULL,
	`role` text NOT NULL,
	`token_hash` text NOT NULL,
	`invited_by` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`expires_at` integer NOT NULL,
	`accepted_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`invited_by`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "team_invitations_role_check" CHECK(role IN ('admin', 'finance', 'operations', 'viewer')),
	CONSTRAINT "team_invitations_status_check" CHECK(status IN ('pending', 'accepted', 'revoked'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `team_invitations_token_hash_uidx` ON `team_invitations` (`token_hash`);--> statement-breakpoint
CREATE INDEX `idx_team_invitations_org_status` ON `team_invitations` (`org_id`,`status`);--> statement-breakpoint
CREATE INDEX `idx_team_invitations_email_status` ON `team_invitations` (`email`,`status`);--> statement-breakpoint
ALTER TABLE `profiles` ADD `deactivated_at` integer;