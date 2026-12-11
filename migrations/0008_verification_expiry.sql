CREATE INDEX idx_verification_expiry ON email_verifications(expires_at, tree_id);
