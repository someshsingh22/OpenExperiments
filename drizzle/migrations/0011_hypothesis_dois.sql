CREATE TABLE `hypothesis_dois` (
	`id` text PRIMARY KEY NOT NULL,
	`hypothesis_id` text NOT NULL,
	`version` integer NOT NULL,
	`status` text NOT NULL,
	`requested_by` text NOT NULL,
	`snapshot` text NOT NULL,
	`deposition_id` integer,
	`doi` text,
	`concept_doi` text,
	`record_url` text,
	`attempts` integer DEFAULT 0 NOT NULL,
	`last_error` text,
	`locked_until` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`published_at` integer,
	FOREIGN KEY (`hypothesis_id`) REFERENCES `hypotheses`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`requested_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_hypothesis_dois_hypothesis_version` ON `hypothesis_dois` (`hypothesis_id`,`version`);