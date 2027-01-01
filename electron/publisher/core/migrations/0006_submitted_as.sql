-- How a video was handed to Facebook (now, schedule or draft), so a later check never takes a private
-- draft for a scheduled post; and when Meta first answered that a post doesn't exist (checked again for
-- a while before the post counts as lost).
ALTER TABLE `videos` ADD `submitted_as` text;
--> statement-breakpoint
ALTER TABLE `videos` ADD `missing_since` text;
--> statement-breakpoint
ALTER TABLE `platform_posts` ADD `missing_since` text;
