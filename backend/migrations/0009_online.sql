CREATE TABLE `bridges` (
	`id` text PRIMARY KEY NOT NULL,
	`network_id` text NOT NULL,
	`name` text NOT NULL,
	`token_hash` text NOT NULL,
	`created_by` text,
	`created_at` text NOT NULL,
	`last_seen_at` text,
	`revoked_at` text,
	FOREIGN KEY (`network_id`) REFERENCES `networks`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `bridges_token_hash_unique` ON `bridges` (`token_hash`);--> statement-breakpoint
CREATE INDEX `bridges_network_idx` ON `bridges` (`network_id`);--> statement-breakpoint
ALTER TABLE `account_tokens` ADD `email` text;--> statement-breakpoint
ALTER TABLE `commands` ADD `actor_id` text;--> statement-breakpoint
ALTER TABLE `device_events` ADD `actor_id` text;--> statement-breakpoint
ALTER TABLE `network_members` ADD `can_see_activity` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `networks` ADD `activity_access` text DEFAULT 'members' NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `pending_email` text;