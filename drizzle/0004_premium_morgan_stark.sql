CREATE TABLE `documents` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`sha256` text NOT NULL,
	`file_name` text NOT NULL,
	`mime_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`stored_path` text NOT NULL,
	`type` text DEFAULT 'autre' NOT NULL,
	`status` text DEFAULT 'recu' NOT NULL,
	`control_status` text,
	`institution` text,
	`account_id` integer,
	`period_start` text,
	`period_end` text,
	`document_date` text,
	`extraction` text,
	`reader` text,
	`error` text,
	`note` text,
	`uploaded_at` text DEFAULT (datetime('now')) NOT NULL,
	`integrated_at` text,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `documents_sha256_unique` ON `documents` (`sha256`);--> statement-breakpoint
CREATE INDEX `documents_type` ON `documents` (`type`);--> statement-breakpoint
CREATE INDEX `documents_period` ON `documents` (`period_start`);--> statement-breakpoint
ALTER TABLE `balance_snapshots` ADD `document_id` integer REFERENCES documents(id);--> statement-breakpoint
ALTER TABLE `loan_snapshots` ADD `document_id` integer REFERENCES documents(id);--> statement-breakpoint
ALTER TABLE `transactions` ADD `document_id` integer REFERENCES documents(id);