ALTER TABLE `activity_events` ADD `module` text DEFAULT 'general' NOT NULL;--> statement-breakpoint
CREATE INDEX `idx_activity_events_org_module_created` ON `activity_events` (`org_id`,`module`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_activity_events_org_actor_created` ON `activity_events` (`org_id`,`actor_id`,`created_at`);--> statement-breakpoint
UPDATE `activity_events` SET `module` = CASE `action`
  WHEN 'announcement_published' THEN 'community'
  WHEN 'expense_recorded' THEN 'expenses'
  WHEN 'incident_resolved' THEN 'incidents'
  WHEN 'cleaning_scheduled' THEN 'operations'
  ELSE `module` END;--> statement-breakpoint
CREATE TRIGGER `activity_events_no_update`
BEFORE UPDATE OF `id`, `org_id`, `action`, `module`, `resource_type`, `resource_id`, `summary`, `created_at` ON `activity_events`
BEGIN
  SELECT RAISE(ABORT, 'activity_events_append_only');
END;--> statement-breakpoint
CREATE TRIGGER `activity_events_no_actor_rewrite`
BEFORE UPDATE OF `actor_id` ON `activity_events`
WHEN NEW.`actor_id` IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'activity_events_append_only');
END;--> statement-breakpoint
CREATE TRIGGER `activity_events_no_delete`
BEFORE DELETE ON `activity_events`
WHEN EXISTS (SELECT 1 FROM `organizations` WHERE `id` = OLD.`org_id`)
BEGIN
  SELECT RAISE(ABORT, 'activity_events_append_only');
END;
