DROP INDEX `device_group_members_device_idx`;--> statement-breakpoint
-- ADR-0011: groups become exclusive. A device in several groups keeps only its membership in the
-- oldest group (smallest group id; ids are time-ordered ULIDs); the others are removed.
DELETE FROM `device_group_members` WHERE EXISTS (SELECT 1 FROM `device_group_members` AS `m2` WHERE `m2`.`device_id` = `device_group_members`.`device_id` AND `m2`.`group_id` < `device_group_members`.`group_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `device_group_members_device_uq` ON `device_group_members` (`device_id`);
