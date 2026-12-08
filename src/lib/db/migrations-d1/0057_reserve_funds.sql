CREATE TABLE `fund_billings` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`fund_id` text NOT NULL,
	`kind` text NOT NULL,
	`description` text NOT NULL,
	`period` text NOT NULL,
	`installments` integer DEFAULT 1 NOT NULL,
	`total_cents` integer NOT NULL,
	`method` text,
	`created_by` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`fund_id`) REFERENCES `funds`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`created_by`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "fund_billings_kind_check" CHECK(kind IN ('contribution', 'fee')),
	CONSTRAINT "fund_billings_installments_check" CHECK(installments BETWEEN 1 AND 60),
	CONSTRAINT "fund_billings_total_check" CHECK(total_cents > 0),
	CONSTRAINT "fund_billings_method_check" CHECK(method IS NULL OR method IN ('equal', 'area'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_fund_billings_fund_kind_period_description` ON `fund_billings` (`fund_id`,`kind`,`period`,`description`);--> statement-breakpoint
CREATE INDEX `idx_fund_billings_org` ON `fund_billings` (`org_id`);--> statement-breakpoint
CREATE TABLE `funds` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`property_id` text NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`rule` text NOT NULL,
	`percent_bp` integer,
	`created_by` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`property_id`) REFERENCES `properties`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "funds_kind_check" CHECK(kind IN ('reserve', 'works')),
	CONSTRAINT "funds_rule_check" CHECK(rule IN ('percent', 'installments')),
	CONSTRAINT "funds_percent_check" CHECK((rule = 'percent' AND percent_bp BETWEEN 1 AND 10000) OR (rule = 'installments' AND percent_bp IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_funds_org_property_name` ON `funds` (`org_id`,`property_id`,`name`);--> statement-breakpoint
CREATE INDEX `idx_funds_org_created` ON `funds` (`org_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `charges` ADD `fund_billing_id` text REFERENCES fund_billings(id) ON DELETE set null;--> statement-breakpoint
CREATE INDEX `idx_charges_fund_billing` ON `charges` (`fund_billing_id`);--> statement-breakpoint
ALTER TABLE `expenses` ADD `fund_id` text REFERENCES funds(id) ON DELETE set null;--> statement-breakpoint
CREATE INDEX `idx_expenses_fund` ON `expenses` (`fund_id`);