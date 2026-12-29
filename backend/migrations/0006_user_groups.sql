CREATE TABLE `user_group_grants` (
	`user_group_id` text NOT NULL,
	`group_id` text NOT NULL,
	PRIMARY KEY(`user_group_id`, `group_id`),
	FOREIGN KEY (`user_group_id`) REFERENCES `user_groups`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`group_id`) REFERENCES `device_groups`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `user_group_members` (
	`user_group_id` text NOT NULL,
	`user_id` text NOT NULL,
	PRIMARY KEY(`user_group_id`, `user_id`),
	FOREIGN KEY (`user_group_id`) REFERENCES `user_groups`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `user_group_members_user_idx` ON `user_group_members` (`user_id`);--> statement-breakpoint
CREATE TABLE `user_groups` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_groups_name_unique` ON `user_groups` (`name`);--> statement-breakpoint
-- ADR-0015: "Everyone" keeps what members could do before: every existing member, every existing
-- device group. New device groups and new accounts are not added automatically.
INSERT INTO `user_groups` (`id`, `name`, `description`, `created_at`, `updated_at`)
VALUES ('ugr_00000000000000000000000001', 'Everyone', 'Members from before user groups existed', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
--> statement-breakpoint
INSERT INTO `user_group_members` (`user_group_id`, `user_id`)
SELECT 'ugr_00000000000000000000000001', `id` FROM `users` WHERE `role` = 'member';
--> statement-breakpoint
INSERT INTO `user_group_grants` (`user_group_id`, `group_id`)
SELECT 'ugr_00000000000000000000000001', `id` FROM `device_groups`;
