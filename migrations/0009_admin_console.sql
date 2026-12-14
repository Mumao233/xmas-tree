-- No user records are copied. All three controls initially defer to Wrangler.
CREATE TABLE admin_state (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  version INTEGER NOT NULL DEFAULT 0,
  trees INTEGER NOT NULL DEFAULT 0 CHECK (trees IN (0, 1)),
  messages INTEGER NOT NULL DEFAULT 0 CHECK (messages IN (0, 1)),
  notifications INTEGER NOT NULL DEFAULT 0 CHECK (notifications IN (0, 1)),
  last_cron INTEGER
);
INSERT INTO admin_state(singleton) VALUES (1);

-- A random session is never persisted in plaintext, even in the audit trail.
CREATE TABLE admin_sessions (
  digest TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);
CREATE INDEX idx_admin_sessions_expiry ON admin_sessions(expires_at);
CREATE TABLE admin_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at INTEGER NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT
);
CREATE INDEX idx_admin_audit_time ON admin_audit(created_at);

-- One aggregate per Beijing day, no URL, IP address, cookie or user identifier.
CREATE TABLE admin_days (day TEXT PRIMARY KEY, views INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_admin_tree_time ON trees(created_at, id);
CREATE INDEX IF NOT EXISTS idx_admin_message_time ON messages(created_at, id);
