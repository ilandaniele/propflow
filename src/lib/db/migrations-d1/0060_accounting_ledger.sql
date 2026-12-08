CREATE TABLE `chart_accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`type` text NOT NULL,
	`posting_role` text,
	`active` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "chart_accounts_type_check" CHECK(type IN ('asset','liability','equity','income','expense')),
	CONSTRAINT "chart_accounts_role_check" CHECK(posting_role IS NULL OR posting_role IN ('cash','bank','income','expense'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `chart_accounts_org_code_uniq` ON `chart_accounts` (`org_id`,`code`);--> statement-breakpoint
CREATE UNIQUE INDEX `chart_accounts_org_role_uniq` ON `chart_accounts` (`org_id`,`posting_role`);--> statement-breakpoint
CREATE TABLE `journal_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`entry_date` text NOT NULL,
	`period` text NOT NULL,
	`source_type` text NOT NULL,
	`source_id` text,
	`fingerprint` text,
	`description` text NOT NULL,
	`currency` text DEFAULT 'PEN' NOT NULL,
	`created_by` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "journal_entries_source_check" CHECK(source_type IN ('payment','expense','manual'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `journal_entries_org_source_uniq` ON `journal_entries` (`org_id`,`source_type`,`source_id`);--> statement-breakpoint
CREATE INDEX `idx_journal_entries_org_period` ON `journal_entries` (`org_id`,`period`,`entry_date`);--> statement-breakpoint
CREATE TABLE `journal_lines` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`entry_id` text NOT NULL,
	`account_id` text NOT NULL,
	`line_no` integer NOT NULL,
	`debit_cents` integer DEFAULT 0 NOT NULL,
	`credit_cents` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`entry_id`) REFERENCES `journal_entries`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`account_id`) REFERENCES `chart_accounts`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "journal_lines_amount_check" CHECK(debit_cents >= 0 AND credit_cents >= 0 AND (debit_cents = 0) <> (credit_cents = 0))
);
--> statement-breakpoint
CREATE INDEX `idx_journal_lines_entry` ON `journal_lines` (`entry_id`);--> statement-breakpoint
CREATE INDEX `idx_journal_lines_org_account` ON `journal_lines` (`org_id`,`account_id`);