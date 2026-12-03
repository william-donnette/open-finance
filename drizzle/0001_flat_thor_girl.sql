CREATE TABLE `account_links` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`provider` text NOT NULL,
	`connection_id` integer,
	`external_id` text NOT NULL,
	`external_name` text NOT NULL,
	`iban` text,
	`currency` text DEFAULT 'EUR' NOT NULL,
	`account_type` text,
	`account_id` integer,
	`sync_enabled` integer DEFAULT true NOT NULL,
	`last_synced_at` text,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	FOREIGN KEY (`connection_id`) REFERENCES `bank_connections`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `account_links_provider_external` ON `account_links` (`provider`,`external_id`);--> statement-breakpoint
CREATE TABLE `bank_connections` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`provider` text NOT NULL,
	`session_id` text NOT NULL,
	`institution_name` text NOT NULL,
	`country` text,
	`status` text DEFAULT 'active' NOT NULL,
	`valid_until` text,
	`last_synced_at` text,
	`last_error` text,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `bank_connections_session_id_unique` ON `bank_connections` (`session_id`);--> statement-breakpoint
CREATE TABLE `budget_templates` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`category_id` integer NOT NULL,
	`planned_cents` integer NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `budget_templates_category_id_unique` ON `budget_templates` (`category_id`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_profile` (
	`id` integer PRIMARY KEY NOT NULL,
	`birth_year` integer,
	`situation` text,
	`net_monthly_income_cents` integer,
	`risk_tolerance` text DEFAULT 'equilibre' NOT NULL,
	`retirement_age` integer,
	`fi_withdrawal_rate` real DEFAULT 0.04 NOT NULL,
	`fi_definition` text DEFAULT 'regle_4_pourcent' NOT NULL,
	`fi_assumed_return` real DEFAULT 0.05 NOT NULL,
	`serious_investment_start` text DEFAULT '2025-01-01' NOT NULL,
	`similar_salary_start` text DEFAULT '2025-01-01' NOT NULL,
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
INSERT INTO `__new_profile`("id", "birth_year", "situation", "net_monthly_income_cents", "risk_tolerance", "retirement_age", "fi_withdrawal_rate", "fi_definition", "fi_assumed_return", "serious_investment_start", "similar_salary_start", "year_start", "reference_rate", "emergency_target_months", "short_term_months", "medium_term_months", "split_needs", "split_wants", "split_savings", "interview_done", "updated_at") SELECT "id", "birth_year", "situation", "net_monthly_income_cents", "risk_tolerance", "retirement_age", "fi_withdrawal_rate", "fi_definition", "fi_assumed_return", "serious_investment_start", "similar_salary_start", "year_start", "reference_rate", "emergency_target_months", "short_term_months", "medium_term_months", "split_needs", "split_wants", "split_savings", "interview_done", "updated_at" FROM `profile`;--> statement-breakpoint
DROP TABLE `profile`;--> statement-breakpoint
ALTER TABLE `__new_profile` RENAME TO `profile`;--> statement-breakpoint
PRAGMA foreign_keys=ON;