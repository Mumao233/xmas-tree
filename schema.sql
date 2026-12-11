-- 历史基线：上线前已经用它初始化过生产库。之后的结构变更都在 migrations/ 里，新环境请用 npm run db:migrate:local / db:migrate:remote。

CREATE TABLE IF NOT EXISTS trees (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  owner_hash  TEXT NOT NULL,
  email       TEXT,
  notify      INTEGER NOT NULL DEFAULT 0,
  notified_at INTEGER,
  ip_hash     TEXT,
  created_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  tree_id    TEXT NOT NULL REFERENCES trees(id),
  author     TEXT NOT NULL,
  content    TEXT NOT NULL,
  style      INTEGER NOT NULL DEFAULT 0,
  ip_hash    TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_messages_tree ON messages(tree_id, id);
CREATE INDEX IF NOT EXISTS idx_trees_notify ON trees(notify, notified_at);
CREATE INDEX IF NOT EXISTS idx_trees_ip ON trees(ip_hash, created_at);
