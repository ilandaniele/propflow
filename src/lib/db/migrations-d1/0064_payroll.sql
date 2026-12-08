CREATE TABLE `payroll_collaborators` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`property_id` text NOT NULL,
	`full_name` text NOT NULL,
	`position` text NOT NULL,
	`document_number` text,
	`start_date` text NOT NULL,
	`base_salary` text NOT NULL,
	`currency` text DEFAULT 'PEN' NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`property_id`) REFERENCES `properties`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "payroll_collaborators_salary_check" CHECK(CAST(base_salary AS REAL) > 0),
	CONSTRAINT "payroll_collaborators_currency_check" CHECK(currency IN ('PEN','USD','EUR'))
);
--> statement-breakpoint
CREATE INDEX `idx_payroll_collaborators_org_property` ON `payroll_collaborators` (`org_id`,`property_id`);--> statement-breakpoint
CREATE TABLE `payroll_records` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`collaborator_id` text NOT NULL,
	`period` text NOT NULL,
	`gross_amount` text NOT NULL,
	`bonuses` text DEFAULT '0.00' NOT NULL,
	`deductions` text DEFAULT '0.00' NOT NULL,
	`total_amount` text NOT NULL,
	`currency` text DEFAULT 'PEN' NOT NULL,
	`paid_on` text,
	`document_id` text,
	`expense_id` text,
	`created_by` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`collaborator_id`) REFERENCES `payroll_collaborators`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`expense_id`) REFERENCES `expenses`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by`) REFERENCES `profiles`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "payroll_records_gross_check" CHECK(CAST(gross_amount AS REAL) > 0),
	CONSTRAINT "payroll_records_bonuses_check" CHECK(CAST(bonuses AS REAL) >= 0),
	CONSTRAINT "payroll_records_deductions_check" CHECK(CAST(deductions AS REAL) >= 0),
	CONSTRAINT "payroll_records_total_check" CHECK(CAST(total_amount AS REAL) > 0),
	CONSTRAINT "payroll_records_currency_check" CHECK(currency IN ('PEN','USD','EUR'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_payroll_records_collaborator_period` ON `payroll_records` (`collaborator_id`,`period`);--> statement-breakpoint
CREATE INDEX `idx_payroll_records_org_period` ON `payroll_records` (`org_id`,`period`);--> statement-breakpoint
ALTER TABLE `common_charges` ADD `payroll_cents` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `uq_common_charges_payroll_property_period` ON `common_charges` (`org_id`,`property_id`,`period`) WHERE payroll_cents > 0;