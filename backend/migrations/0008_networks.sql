CREATE TABLE `access_codes` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`network_id` text,
	`code_mac` text NOT NULL,
	`created_by` text,
	`created_at` text NOT NULL,
	`expires_at` text,
	`max_uses` integer,
	`uses` integer DEFAULT 0 NOT NULL,
	`revoked_at` text,
	FOREIGN KEY (`network_id`) REFERENCES `networks`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "access_codes_network_check" CHECK(("kind" = 'join') = ("network_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `access_codes_code_mac_unique` ON `access_codes` (`code_mac`);--> statement-breakpoint
CREATE INDEX `access_codes_network_idx` ON `access_codes` (`network_id`);--> statement-breakpoint
CREATE TABLE `network_members` (
	`network_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text NOT NULL,
	`status` text NOT NULL,
	`joined_at` text NOT NULL,
	PRIMARY KEY(`network_id`, `user_id`),
	FOREIGN KEY (`network_id`) REFERENCES `networks`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `network_members_user_idx` ON `network_members` (`user_id`);--> statement-breakpoint
CREATE TABLE `networks` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`approve_joins` integer DEFAULT false NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
DROP INDEX `device_groups_name_unique`;--> statement-breakpoint
ALTER TABLE `device_groups` ADD `network_id` text REFERENCES networks(id);--> statement-breakpoint
CREATE UNIQUE INDEX `device_groups_network_name_uq` ON `device_groups` (`network_id`,`name`);--> statement-breakpoint
DROP INDEX `user_groups_name_unique`;--> statement-breakpoint
ALTER TABLE `user_groups` ADD `network_id` text REFERENCES networks(id);--> statement-breakpoint
ALTER TABLE `user_groups` ADD `auto_add_members` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `user_groups` ADD `auto_grant_groups` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `user_groups_network_name_uq` ON `user_groups` (`network_id`,`name`);--> statement-breakpoint
ALTER TABLE `account_events` ADD `network_id` text REFERENCES networks(id) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `commands` ADD `network_id` text REFERENCES networks(id) ON DELETE cascade;--> statement-breakpoint
ALTER TABLE `device_events` ADD `network_id` text REFERENCES networks(id) ON DELETE cascade;--> statement-breakpoint
CREATE INDEX `device_events_network_idx` ON `device_events` (`network_id`,`id`);--> statement-breakpoint
ALTER TABLE `devices` ADD `network_id` text REFERENCES networks(id);--> statement-breakpoint
ALTER TABLE `users` ADD `unused_expires_at` text;--> statement-breakpoint
-- Networks (0008). Everything that exists moves into "Home", which is also made on a new hub.
INSERT INTO `networks` (`id`, `name`, `approve_joins`, `created_at`, `updated_at`)
VALUES ('net_00000000000000000000000001', 'Home', 0, strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now'));--> statement-breakpoint
UPDATE `devices` SET `network_id` = 'net_00000000000000000000000001';--> statement-breakpoint
UPDATE `device_groups` SET `network_id` = 'net_00000000000000000000000001';--> statement-breakpoint
UPDATE `user_groups` SET `network_id` = 'net_00000000000000000000000001';--> statement-breakpoint
UPDATE `device_events` SET `network_id` = 'net_00000000000000000000000001';--> statement-breakpoint
UPDATE `commands` SET `network_id` = 'net_00000000000000000000000001';--> statement-breakpoint
UPDATE `account_events` SET `network_id` = 'net_00000000000000000000000001';--> statement-breakpoint
-- Active and invited hub admins administer it; every other account is a member.
INSERT INTO `network_members` (`network_id`, `user_id`, `role`, `status`, `joined_at`)
SELECT 'net_00000000000000000000000001', `id`,
       CASE WHEN `role` = 'admin' AND `status` IN ('active', 'invited') THEN 'admin' ELSE 'member' END,
       'active', `created_at`
FROM `users`;--> statement-breakpoint
CREATE TRIGGER `devices_network_required` BEFORE INSERT ON `devices`
WHEN NEW.`network_id` IS NULL
BEGIN SELECT RAISE(ABORT, 'devices: a network is required'); END;--> statement-breakpoint
CREATE TRIGGER `devices_network_fixed` BEFORE UPDATE OF `network_id` ON `devices`
WHEN NEW.`network_id` IS NOT OLD.`network_id`
BEGIN SELECT RAISE(ABORT, 'devices: the network cannot change'); END;--> statement-breakpoint
CREATE TRIGGER `device_groups_network_required` BEFORE INSERT ON `device_groups`
WHEN NEW.`network_id` IS NULL
BEGIN SELECT RAISE(ABORT, 'device_groups: a network is required'); END;--> statement-breakpoint
CREATE TRIGGER `device_groups_network_fixed` BEFORE UPDATE OF `network_id` ON `device_groups`
WHEN NEW.`network_id` IS NOT OLD.`network_id`
BEGIN SELECT RAISE(ABORT, 'device_groups: the network cannot change'); END;--> statement-breakpoint
CREATE TRIGGER `user_groups_network_required` BEFORE INSERT ON `user_groups`
WHEN NEW.`network_id` IS NULL
BEGIN SELECT RAISE(ABORT, 'user_groups: a network is required'); END;--> statement-breakpoint
CREATE TRIGGER `user_groups_network_fixed` BEFORE UPDATE OF `network_id` ON `user_groups`
WHEN NEW.`network_id` IS NOT OLD.`network_id`
BEGIN SELECT RAISE(ABORT, 'user_groups: the network cannot change'); END;--> statement-breakpoint
CREATE TRIGGER `device_group_members_same_network_insert` BEFORE INSERT ON `device_group_members`
WHEN (SELECT `network_id` FROM `device_groups` WHERE `id` = NEW.`group_id`)
     IS NOT (SELECT `network_id` FROM `devices` WHERE `id` = NEW.`device_id`)
BEGIN SELECT RAISE(ABORT, 'device_group_members: both sides must be in the same network'); END;--> statement-breakpoint
CREATE TRIGGER `device_group_members_same_network_update` BEFORE UPDATE ON `device_group_members`
WHEN (SELECT `network_id` FROM `device_groups` WHERE `id` = NEW.`group_id`)
     IS NOT (SELECT `network_id` FROM `devices` WHERE `id` = NEW.`device_id`)
BEGIN SELECT RAISE(ABORT, 'device_group_members: both sides must be in the same network'); END;--> statement-breakpoint
CREATE TRIGGER `user_group_grants_same_network_insert` BEFORE INSERT ON `user_group_grants`
WHEN (SELECT `network_id` FROM `user_groups` WHERE `id` = NEW.`user_group_id`)
     IS NOT (SELECT `network_id` FROM `device_groups` WHERE `id` = NEW.`group_id`)
BEGIN SELECT RAISE(ABORT, 'user_group_grants: both sides must be in the same network'); END;--> statement-breakpoint
CREATE TRIGGER `user_group_grants_same_network_update` BEFORE UPDATE ON `user_group_grants`
WHEN (SELECT `network_id` FROM `user_groups` WHERE `id` = NEW.`user_group_id`)
     IS NOT (SELECT `network_id` FROM `device_groups` WHERE `id` = NEW.`group_id`)
BEGIN SELECT RAISE(ABORT, 'user_group_grants: both sides must be in the same network'); END;
