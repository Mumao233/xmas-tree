CREATE INDEX idx_verification_expiry ON email_verifications(expires_at, tree_id);

CREATE INDEX idx_rate_limit_expiry ON rate_limits(window_start);
