-- 0001：上线时已经用 schema.sql 手动导入过的初始结构，原样保留。
-- 全部用 IF NOT EXISTS，对已经初始化的生产库执行是空操作，只用来让 d1_migrations 记账。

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
