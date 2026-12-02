ALTER TABLE `experiments` ADD `registration_doi` text;--> statement-breakpoint
ALTER TABLE `experiments` ADD `authors` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `hypotheses` ADD `agent_model` text;--> statement-breakpoint
ALTER TABLE `hypotheses` ADD `authors` text DEFAULT '[]' NOT NULL;