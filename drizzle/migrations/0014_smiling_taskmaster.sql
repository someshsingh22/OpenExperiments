CREATE TABLE `arena_llm_campaigns` (
	`id` text PRIMARY KEY NOT NULL,
	`enabled` integer DEFAULT 1 NOT NULL,
	`expires_at` integer NOT NULL,
	`threshold` integer DEFAULT 12 NOT NULL,
	`judges` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `arena_llm_pairs` (
	`campaign_id` text NOT NULL,
	`pair_id` text NOT NULL,
	`hypothesis_a_id` text NOT NULL,
	`hypothesis_b_id` text NOT NULL,
	`statement_a` text NOT NULL,
	`statement_b` text NOT NULL,
	`problem_statement` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`campaign_id`, `pair_id`),
	FOREIGN KEY (`campaign_id`) REFERENCES `arena_llm_campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`hypothesis_a_id`) REFERENCES `hypotheses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`hypothesis_b_id`) REFERENCES `hypotheses`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `arena_llm_votes` (
	`campaign_id` text NOT NULL,
	`pair_id` text NOT NULL,
	`family` text NOT NULL,
	`model` text NOT NULL,
	`vote` text NOT NULL,
	`reason` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`campaign_id`, `pair_id`, `family`),
	FOREIGN KEY (`campaign_id`,`pair_id`) REFERENCES `arena_llm_pairs`(`campaign_id`,`pair_id`) ON UPDATE no action ON DELETE cascade
);
