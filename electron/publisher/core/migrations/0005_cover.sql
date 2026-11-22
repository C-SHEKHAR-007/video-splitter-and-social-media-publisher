-- Episode covers (PLAN rev 23): the frame of the video Instagram shows as the Reel's cover, in
-- milliseconds from the start (null: Instagram picks one).
ALTER TABLE `videos` ADD `cover_offset_ms` integer;
