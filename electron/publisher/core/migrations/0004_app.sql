-- Reel Studio's own tables (on top of reel-cli's four migrations).
-- Where a video came from when Reel Studio exported it: project folder (relative to the workspace root),
-- export run id, part number and total, and whether its encoding already meets Instagram's specs.
ALTER TABLE `videos` ADD `source_project` text;--> statement-breakpoint
ALTER TABLE `videos` ADD `source_run` text;--> statement-breakpoint
ALTER TABLE `videos` ADD `source_part` integer;--> statement-breakpoint
ALTER TABLE `videos` ADD `source_total` integer;--> statement-breakpoint
ALTER TABLE `videos` ADD `source_label` text;--> statement-breakpoint
ALTER TABLE `videos` ADD `instagram_ready` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX `videos_source_idx` ON `videos` (`source_project`,`source_run`);--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);--> statement-breakpoint
CREATE TABLE `jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`status` text NOT NULL,
	`started_by` text NOT NULL,
	`params` text,
	`progress` text,
	`result` text,
	`error` text,
	`idempotency_key` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`started_at` text,
	`finished_at` text,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX `jobs_idempotency_idx` ON `jobs` (`idempotency_key`);--> statement-breakpoint
CREATE INDEX `jobs_status_idx` ON `jobs` (`status`,`created_at`);--> statement-breakpoint
CREATE TABLE `job_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`job_id` text NOT NULL,
	`at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`level` text NOT NULL,
	`message` text NOT NULL,
	`video_id` integer,
	FOREIGN KEY (`job_id`) REFERENCES `jobs`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE INDEX `job_events_job_idx` ON `job_events` (`job_id`,`id`);--> statement-breakpoint
CREATE TABLE `events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`type` text NOT NULL,
	`data` text
);--> statement-breakpoint
CREATE TABLE `audit_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`actor` text NOT NULL,
	`action` text NOT NULL,
	`video_id` integer,
	`platform` text,
	`message` text NOT NULL
);--> statement-breakpoint
CREATE INDEX `audit_events_video_idx` ON `audit_events` (`video_id`,`id`);--> statement-breakpoint
CREATE TABLE `post_metrics` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`video_id` integer NOT NULL,
	`platform` text NOT NULL,
	`captured_at` text NOT NULL,
	`metrics` text NOT NULL,
	FOREIGN KEY (`video_id`) REFERENCES `videos`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE INDEX `post_metrics_video_idx` ON `post_metrics` (`video_id`,`platform`,`captured_at`);--> statement-breakpoint
CREATE TABLE `account_metrics` (
	`platform` text NOT NULL,
	`day` text NOT NULL,
	`metrics` text NOT NULL,
	PRIMARY KEY(`platform`, `day`)
);--> statement-breakpoint
CREATE TABLE `caption_templates` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`caption` text NOT NULL,
	`hashtags` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);--> statement-breakpoint
CREATE TABLE `hashtag_sets` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`hashtags` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL
);
