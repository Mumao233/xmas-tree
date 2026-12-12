-- Legacy challenges expire after ten minutes and use the previous verifier.
-- Require a new code at cutover. Verified mailboxes and preferences remain valid.
ALTER TABLE trees ADD COLUMN email_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE trees ADD COLUMN confirm_last_at INTEGER;
ALTER TABLE email_verifications ADD COLUMN email_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE email_verifications ADD COLUMN challenge_id TEXT;
UPDATE email_verifications SET expires_at = 0, last_sent_at = 0 WHERE challenge_id IS NULL;

-- Binding, replacing or unlinking an address and invalidating its pending code
-- commit as a single D1 statement, including concurrent verify/resend requests.
CREATE TRIGGER expire_previous_email_challenge
AFTER UPDATE OF email_version ON trees
WHEN OLD.email_version <> NEW.email_version
BEGIN
  DELETE FROM email_verifications
    WHERE tree_id = NEW.id AND email_version <> NEW.email_version;
END;
