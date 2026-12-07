CREATE TABLE `category_rules` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`pattern` text NOT NULL,
	`category_id` integer,
	`type` text,
	`origin` text DEFAULT 'utilisateur' NOT NULL,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `category_rules_pattern_unique` ON `category_rules` (`pattern`);--> statement-breakpoint
ALTER TABLE `accounts` ADD `iban` text;--> statement-breakpoint
ALTER TABLE `accounts` ADD `account_number` text;--> statement-breakpoint
CREATE UNIQUE INDEX `accounts_iban_unique` ON `accounts` (`iban`);--> statement-breakpoint
ALTER TABLE `profile` ADD `assistant_model` text;--> statement-breakpoint
ALTER TABLE `profile` ADD `vision_model` text;