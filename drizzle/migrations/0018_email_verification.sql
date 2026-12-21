CREATE TABLE `email_codes` (
	`id` text PRIMARY KEY NOT NULL,
	`purpose` text NOT NULL,
	`email` text NOT NULL,
	`user_id` text,
	`code_hash` text NOT NULL,
	`payload` text,
	`attempts` integer DEFAULT 0 NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_email_codes_purpose_email` ON `email_codes` (`purpose`,`email`);--> statement-breakpoint
CREATE INDEX `idx_email_codes_expires_at` ON `email_codes` (`expires_at`);--> statement-breakpoint
CREATE TABLE `user_affiliations` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`verified_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_user_affiliations_email` ON `user_affiliations` (`email`);--> statement-breakpoint
CREATE INDEX `idx_user_affiliations_user_id` ON `user_affiliations` (`user_id`);--> statement-breakpoint
ALTER TABLE `users` ADD `email_verified_at` integer;