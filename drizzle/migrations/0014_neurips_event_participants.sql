CREATE TABLE `event_handoffs` (
	`code_hash` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_event_handoffs_expires_at` ON `event_handoffs` (`expires_at`);--> statement-breakpoint
CREATE TABLE `event_participants` (
	`user_id` text PRIMARY KEY NOT NULL,
	`event_slug` text NOT NULL,
	`email` text NOT NULL,
	`email_digest` text NOT NULL,
	`affiliation` text NOT NULL,
	`source` text NOT NULL,
	`follow_up_opt_in` integer DEFAULT 0 NOT NULL,
	`consented_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_event_participants_digest` ON `event_participants` (`event_slug`,`email_digest`);--> statement-breakpoint
ALTER TABLE `users` ADD `kind` text DEFAULT 'member' NOT NULL;