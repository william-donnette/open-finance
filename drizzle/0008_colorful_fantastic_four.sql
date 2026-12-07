CREATE TABLE `fx_rates` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`currency` text NOT NULL,
	`date` text NOT NULL,
	`per_eur` real NOT NULL,
	`source` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fx_rates_currency_date` ON `fx_rates` (`currency`,`date`);--> statement-breakpoint
CREATE TABLE `holdings` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`account_id` integer NOT NULL,
	`date` text NOT NULL,
	`instrument_id` integer NOT NULL,
	`quantity` real NOT NULL,
	`unit_price` real,
	`value_cents` integer NOT NULL,
	`unit_cost` real,
	`document_id` integer,
	`source` text NOT NULL,
	`source_rank` integer NOT NULL,
	`source_id` text NOT NULL,
	`imported_at` text DEFAULT (datetime('now')) NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`instrument_id`) REFERENCES `instruments`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `holdings_account_date_instrument` ON `holdings` (`account_id`,`date`,`instrument_id`);--> statement-breakpoint
CREATE INDEX `holdings_document` ON `holdings` (`document_id`);--> statement-breakpoint
CREATE TABLE `instrument_prices` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`instrument_id` integer NOT NULL,
	`date` text NOT NULL,
	`price` real NOT NULL,
	`currency` text NOT NULL,
	FOREIGN KEY (`instrument_id`) REFERENCES `instruments`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `instrument_prices_instrument_date` ON `instrument_prices` (`instrument_id`,`date`);--> statement-breakpoint
CREATE TABLE `instruments` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`key` text NOT NULL,
	`isin` text,
	`symbol` text,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`quote_symbol` text,
	`quote_unavailable` integer DEFAULT false NOT NULL,
	`currency` text,
	`last_price` real,
	`last_price_at` text,
	`created_at` text DEFAULT (datetime('now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `instruments_key_unique` ON `instruments` (`key`);--> statement-breakpoint
ALTER TABLE `profile` ADD `display_currency` text DEFAULT 'EUR' NOT NULL;--> statement-breakpoint
ALTER TABLE `profile` ADD `market_data_enabled` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `profile` ADD `market_data_at` text;