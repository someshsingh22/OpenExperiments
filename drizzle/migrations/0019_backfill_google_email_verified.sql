-- Custom SQL migration file, put your code below! --
-- Google-backed accounts were the only email-verified accounts before email_verified_at
-- existed, so they keep that trust.
UPDATE `users` SET `email_verified_at` = `updated_at` WHERE `google_id` IS NOT NULL AND `email` IS NOT NULL AND `email_verified_at` IS NULL;
