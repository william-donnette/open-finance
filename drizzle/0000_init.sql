CREATE TABLE `accounts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`key` text NOT NULL,
	`name` text NOT NULL,
	`institution_id` integer NOT NULL,
	`asset_class_id` integer NOT NULL,
	`envelope` text NOT NULL,
	`annual_rate` real,
	`currency` text DEFAULT 'EUR' NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`manual` integer DEFAULT false NOT NULL,
	`maybe_id` text,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	FOREIGN KEY (`institution_id`) REFERENCES `institutions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`asset_class_id`) REFERENCES `asset_classes`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `accounts_key_unique` ON `accounts` (`key`);--> statement-breakpoint
CREATE UNIQUE INDEX `accounts_maybe_id_unique` ON `accounts` (`maybe_id`);--> statement-breakpoint
CREATE TABLE `asset_classes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text NOT NULL,
	`label` text NOT NULL,
	`tax_rate` real DEFAULT 0 NOT NULL,
	`risk` integer DEFAULT 0 NOT NULL,
	`expected_net_return` real DEFAULT 0 NOT NULL,
	`value_average_window` text DEFAULT 'depuis_investissement_serieux' NOT NULL,
	`gain_average_window` text DEFAULT 'depuis_investissement_serieux' NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `asset_classes_code_unique` ON `asset_classes` (`code`);--> statement-breakpoint
CREATE TABLE `balance_snapshots` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`account_id` integer NOT NULL,
	`date` text NOT NULL,
	`value_cents` integer NOT NULL,
	`source` text NOT NULL,
	`source_rank` integer NOT NULL,
	`source_id` text NOT NULL,
	`imported_at` text DEFAULT (datetime('now')) NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `balance_snapshots_account_date` ON `balance_snapshots` (`account_id`,`date`);--> statement-breakpoint
CREATE UNIQUE INDEX `balance_snapshots_source_id` ON `balance_snapshots` (`source_id`);--> statement-breakpoint
CREATE TABLE `budget_actuals` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`month` text NOT NULL,
	`category_id` integer NOT NULL,
	`actual_cents` integer NOT NULL,
	`source` text NOT NULL,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `budget_actuals_month_category` ON `budget_actuals` (`month`,`category_id`);--> statement-breakpoint
CREATE TABLE `budget_plans` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`month` text NOT NULL,
	`category_id` integer NOT NULL,
	`planned_cents` integer NOT NULL,
	`source` text DEFAULT 'saisie' NOT NULL,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `budget_plans_month_category` ON `budget_plans` (`month`,`category_id`);--> statement-breakpoint
CREATE TABLE `categories` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`group` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `categories_name_unique` ON `categories` (`name`);--> statement-breakpoint
CREATE TABLE `chat_messages` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`mode` text NOT NULL,
	`role` text NOT NULL,
	`content` text NOT NULL,
	`tool_calls` text,
	`tool_name` text,
	`created_at` text DEFAULT (datetime('now')) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `chat_messages_mode` ON `chat_messages` (`mode`);--> statement-breakpoint
CREATE TABLE `control_values` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`kind` text NOT NULL,
	`key` text NOT NULL,
	`month` text NOT NULL,
	`value_cents` integer NOT NULL,
	`source` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `control_values_kind_key_month` ON `control_values` (`kind`,`key`,`month`);--> statement-breakpoint
CREATE TABLE `data_alerts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`key` text NOT NULL,
	`check` text NOT NULL,
	`severity` text NOT NULL,
	`message` text NOT NULL,
	`account_id` integer,
	`month` text,
	`status` text DEFAULT 'ouverte' NOT NULL,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `data_alerts_key_unique` ON `data_alerts` (`key`);--> statement-breakpoint
CREATE TABLE `goals` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`type` text NOT NULL,
	`description` text,
	`target_cents` integer,
	`target_date` text NOT NULL,
	`allocated_cents` integer DEFAULT 0 NOT NULL,
	`account_ids` text DEFAULT '[]' NOT NULL,
	`priority` integer DEFAULT 3 NOT NULL,
	`assumed_return` real DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'actif' NOT NULL,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `institutions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `institutions_name_unique` ON `institutions` (`name`);--> statement-breakpoint
CREATE TABLE `loan_snapshots` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`loan_id` integer NOT NULL,
	`date` text NOT NULL,
	`outstanding_cents` integer NOT NULL,
	`projection` integer DEFAULT false NOT NULL,
	`source` text NOT NULL,
	`source_rank` integer NOT NULL,
	`source_id` text NOT NULL,
	`imported_at` text DEFAULT (datetime('now')) NOT NULL,
	FOREIGN KEY (`loan_id`) REFERENCES `loans`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `loan_snapshots_loan_date` ON `loan_snapshots` (`loan_id`,`date`);--> statement-breakpoint
CREATE UNIQUE INDEX `loan_snapshots_source_id` ON `loan_snapshots` (`source_id`);--> statement-breakpoint
CREATE TABLE `loans` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`key` text NOT NULL,
	`name` text NOT NULL,
	`monthly_payment_cents` integer,
	`maybe_id` text,
	`created_at` text DEFAULT (datetime('now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `loans_key_unique` ON `loans` (`key`);--> statement-breakpoint
CREATE UNIQUE INDEX `loans_maybe_id_unique` ON `loans` (`maybe_id`);--> statement-breakpoint
CREATE TABLE `monthly_reports` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`month` text NOT NULL,
	`html` text NOT NULL,
	`advice` text,
	`created_at` text DEFAULT (datetime('now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `monthly_reports_month_unique` ON `monthly_reports` (`month`);--> statement-breakpoint
CREATE TABLE `monthly_summaries` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`month` text NOT NULL,
	`salary_cents` integer NOT NULL,
	`outflows_cents` integer NOT NULL,
	`inflows_cents` integer NOT NULL,
	`saved_cents` integer NOT NULL,
	`repaid_cents` integer NOT NULL,
	`source` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `monthly_summaries_month_unique` ON `monthly_summaries` (`month`);--> statement-breakpoint
CREATE TABLE `performance_snapshots` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`asset_class_id` integer NOT NULL,
	`account_id` integer,
	`month` text NOT NULL,
	`gain_cents` integer NOT NULL,
	`source` text NOT NULL,
	`source_rank` integer NOT NULL,
	`source_id` text NOT NULL,
	`imported_at` text DEFAULT (datetime('now')) NOT NULL,
	FOREIGN KEY (`asset_class_id`) REFERENCES `asset_classes`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `performance_snapshots_source_id` ON `performance_snapshots` (`source_id`);--> statement-breakpoint
CREATE INDEX `performance_snapshots_month` ON `performance_snapshots` (`month`);--> statement-breakpoint
CREATE TABLE `profile` (
	`id` integer PRIMARY KEY NOT NULL,
	`birth_year` integer,
	`situation` text,
	`net_monthly_income_cents` integer,
	`risk_tolerance` text DEFAULT 'equilibre' NOT NULL,
	`retirement_age` integer,
	`fi_withdrawal_rate` real DEFAULT 0.04 NOT NULL,
	`fi_definition` text DEFAULT 'salaire_excel' NOT NULL,
	`fi_assumed_return` real DEFAULT 0.05 NOT NULL,
	`serious_investment_start` text DEFAULT '2024-05-01' NOT NULL,
	`similar_salary_start` text DEFAULT '2024-12-01' NOT NULL,
	`year_start` text DEFAULT '2026-01-01' NOT NULL,
	`reference_rate` real DEFAULT 0.017 NOT NULL,
	`emergency_target_months` integer DEFAULT 3 NOT NULL,
	`short_term_months` integer DEFAULT 24 NOT NULL,
	`medium_term_months` integer DEFAULT 60 NOT NULL,
	`split_needs` real DEFAULT 0.5 NOT NULL,
	`split_wants` real DEFAULT 0.3 NOT NULL,
	`split_savings` real DEFAULT 0.2 NOT NULL,
	`interview_done` integer DEFAULT false NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sync_runs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`connector` text NOT NULL,
	`started_at` text NOT NULL,
	`finished_at` text,
	`status` text NOT NULL,
	`summary` text,
	`error` text
);
--> statement-breakpoint
CREATE TABLE `transactions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`account_id` integer NOT NULL,
	`date` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`label` text NOT NULL,
	`category_id` integer,
	`type` text NOT NULL,
	`external_id` text,
	`quarantined` integer DEFAULT false NOT NULL,
	`source` text NOT NULL,
	`source_rank` integer NOT NULL,
	`source_id` text NOT NULL,
	`imported_at` text DEFAULT (datetime('now')) NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `transactions_source_id` ON `transactions` (`source_id`);--> statement-breakpoint
CREATE INDEX `transactions_date` ON `transactions` (`date`);