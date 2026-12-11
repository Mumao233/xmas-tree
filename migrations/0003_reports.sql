-- 0003：站内「联系 / 举报」
-- 只新增一张表，不改动已有数据。
-- tree_id / message_id 不加外键：被举报的内容删除后，举报记录仍要保留以便核对处理结果。
CREATE TABLE IF NOT EXISTS reports (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  category    TEXT NOT NULL,              -- illegal / harassment / privacy / other / contact
  tree_id     TEXT,
  message_id  INTEGER,
  detail      TEXT,
  contact     TEXT,                       -- 选填，举报人留的联系方式
  status      TEXT NOT NULL DEFAULT 'open', -- open / resolved
  note        TEXT,                       -- 处理备注
  ip_hash     TEXT,
  created_at  INTEGER NOT NULL,
  handled_at  INTEGER
);
CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status, created_at);
