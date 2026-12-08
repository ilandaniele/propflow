ALTER TABLE `amenities` ADD `fee` text DEFAULT '0.00' NOT NULL;--> statement-breakpoint
ALTER TABLE `amenities` ADD `deposit` text DEFAULT '0.00' NOT NULL;--> statement-breakpoint
ALTER TABLE `amenities` ADD `cancel_hours` integer DEFAULT 24 NOT NULL;--> statement-breakpoint
ALTER TABLE `amenities` ADD `monthly_limit` integer;--> statement-breakpoint
ALTER TABLE `amenity_bookings` ADD `unit_id` text REFERENCES units(id) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE `amenity_bookings` ADD `charge_id` text REFERENCES charges(id) ON DELETE SET NULL;--> statement-breakpoint
CREATE INDEX `idx_amenity_bookings_unit_date` ON `amenity_bookings` (`unit_id`,`booked_on`);