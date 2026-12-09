CREATE TABLE `einvoice_credentials` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`provider` text NOT NULL,
	`environment` text DEFAULT 'sandbox' NOT NULL,
	`tax_treatment` text DEFAULT 'exento' NOT NULL,
	`api_key_enc` text NOT NULL,
	`emisor_rut` text NOT NULL,
	`emisor_name` text NOT NULL,
	`emisor_giro` text NOT NULL,
	`emisor_acteco` text NOT NULL,
	`emisor_address` text NOT NULL,
	`emisor_comuna` text NOT NULL,
	`emisor_sucursal` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "einvoice_credentials_provider_check" CHECK(provider IN ('openfactura')),
	CONSTRAINT "einvoice_credentials_environment_check" CHECK(environment IN ('sandbox','production')),
	CONSTRAINT "einvoice_credentials_tax_treatment_check" CHECK(tax_treatment IN ('exento','afecto'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `einvoice_credentials_org_provider_uniq` ON `einvoice_credentials` (`org_id`,`provider`);--> statement-breakpoint
PRAGMA defer_foreign_keys = ON;--> statement-breakpoint
CREATE TABLE `__new_einvoice_series` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`doc_type` text NOT NULL,
	`series` text NOT NULL,
	`next_number` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "einvoice_series_doc_type_check" CHECK(doc_type IN ('boleta','factura','boleta_exenta','factura_exenta','nota_credito')),
	CONSTRAINT "einvoice_series_next_number_check" CHECK(next_number >= 1)
);
--> statement-breakpoint
INSERT INTO `__new_einvoice_series`("id", "org_id", "doc_type", "series", "next_number", "created_at") SELECT "id", "org_id", "doc_type", "series", "next_number", "created_at" FROM `einvoice_series`;--> statement-breakpoint
DROP TABLE `einvoice_series`;--> statement-breakpoint
ALTER TABLE `__new_einvoice_series` RENAME TO `einvoice_series`;--> statement-breakpoint
CREATE UNIQUE INDEX `einvoice_series_org_type_series_uniq` ON `einvoice_series` (`org_id`,`doc_type`,`series`);--> statement-breakpoint
CREATE TABLE `__new_einvoices` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`charge_id` text NOT NULL,
	`doc_type` text NOT NULL,
	`series` text NOT NULL,
	`number` integer NOT NULL,
	`customer_doc_type` text NOT NULL,
	`customer_doc_number` text,
	`customer_name` text NOT NULL,
	`customer_details` text,
	`total` text NOT NULL,
	`base` text NOT NULL,
	`igv` text NOT NULL,
	`currency` text DEFAULT 'PEN' NOT NULL,
	`provider` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`provider_response` text,
	`provider_token` text,
	`folio` integer,
	`pdf_url` text,
	`pdf_key` text,
	`xml_key` text,
	`references_id` text,
	`error` text,
	`environment` text,
	`issue_date` text,
	`status_checks` integer DEFAULT 0 NOT NULL,
	`voided_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`charge_id`) REFERENCES `charges`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "einvoices_doc_type_check" CHECK(doc_type IN ('boleta','factura','boleta_exenta','factura_exenta','nota_credito')),
	CONSTRAINT "einvoices_customer_doc_type_check" CHECK(customer_doc_type IN ('dni','ruc','rut','none')),
	CONSTRAINT "einvoices_provider_check" CHECK(provider IN ('sandbox','nubefact','openfactura')),
	CONSTRAINT "einvoices_status_check" CHECK(status IN ('pending','accepted_sandbox','sent','accepted','rejected','error')),
	CONSTRAINT "einvoices_environment_check" CHECK(environment IS NULL OR environment IN ('sandbox','production'))
);
--> statement-breakpoint
INSERT INTO `__new_einvoices`("id", "org_id", "charge_id", "doc_type", "series", "number", "customer_doc_type", "customer_doc_number", "customer_name", "total", "base", "igv", "currency", "provider", "status", "provider_response", "pdf_url", "error", "created_at", "updated_at") SELECT "id", "org_id", "charge_id", "doc_type", "series", "number", "customer_doc_type", "customer_doc_number", "customer_name", "total", "base", "igv", "currency", "provider", "status", "provider_response", "pdf_url", "error", "created_at", "updated_at" FROM `einvoices`;--> statement-breakpoint
DROP TABLE `einvoices`;--> statement-breakpoint
ALTER TABLE `__new_einvoices` RENAME TO `einvoices`;--> statement-breakpoint
CREATE UNIQUE INDEX `einvoices_org_series_number_uniq` ON `einvoices` (`org_id`,`series`,`number`);--> statement-breakpoint
CREATE UNIQUE INDEX `einvoices_charge_uniq` ON `einvoices` (`charge_id`) WHERE doc_type <> 'nota_credito' AND voided_at IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `einvoices_references_uniq` ON `einvoices` (`references_id`);--> statement-breakpoint
CREATE INDEX `idx_einvoices_org_created` ON `einvoices` (`org_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_einvoices_status_provider` ON `einvoices` (`status`,`provider`);--> statement-breakpoint
ALTER TABLE `organizations` ADD `country` text DEFAULT 'PE' NOT NULL CONSTRAINT "organizations_country_check" CHECK(country IN ('PE','CL'));