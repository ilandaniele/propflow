PRAGMA defer_foreign_keys = ON;--> statement-breakpoint
CREATE TABLE `__new_reminders` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`type` text NOT NULL,
	`target_type` text NOT NULL,
	`target_id` text NOT NULL,
	`channel` text DEFAULT 'both' NOT NULL,
	`scheduled_for` text NOT NULL,
	`sent_at` integer,
	`status` text DEFAULT 'scheduled' NOT NULL,
	`message_preview` text,
	`error` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "reminders_type_check" CHECK(type IN ('lease_renewal','payment_due','custom','task_reminder')),
	CONSTRAINT "reminders_target_type_check" CHECK(target_type IN ('contract','charge','tenant','tenant_task')),
	CONSTRAINT "reminders_channel_check" CHECK(channel IN ('email','in_app','both','whatsapp')),
	CONSTRAINT "reminders_status_check" CHECK(status IN ('scheduled','sent','failed','skipped'))
);
--> statement-breakpoint
INSERT INTO `__new_reminders`("id", "org_id", "type", "target_type", "target_id", "channel", "scheduled_for", "sent_at", "status", "message_preview", "error", "created_at", "updated_at") SELECT "id", "org_id", "type", "target_type", "target_id", "channel", "scheduled_for", "sent_at", "status", "message_preview", "error", "created_at", "updated_at" FROM `reminders`;--> statement-breakpoint
DROP TABLE `reminders`;--> statement-breakpoint
ALTER TABLE `__new_reminders` RENAME TO `reminders`;--> statement-breakpoint
CREATE INDEX `idx_reminders_org` ON `reminders` (`org_id`);--> statement-breakpoint
CREATE INDEX `idx_reminders_org_date_status` ON `reminders` (`org_id`,`scheduled_for`,`status`);--> statement-breakpoint
CREATE INDEX `idx_reminders_target` ON `reminders` (`target_type`,`target_id`);