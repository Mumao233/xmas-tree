-- 0002：正式上线前的增量改造
-- 只做 ADD COLUMN / CREATE，不删表、不改旧列，旧数据全部保留。
-- 执行：npx wrangler d1 migrations apply xmas-tree --remote（先备份，见 DEPLOY.md）

-- ---------- trees ----------
-- 邮箱验证。旧版没有验证流程，迁移后已有的 email 一律视为「未验证」，不会再收到任何邮件，
-- 直到主人在页面上重新验证一次。
ALTER TABLE trees ADD COLUMN email_verified_at INTEGER;
-- 新来信提醒开关（只在邮箱已验证时生效）。旧列 notify 继续表示「平安夜拆信邮件」的同意。
ALTER TABLE trees ADD COLUMN notify_realtime INTEGER NOT NULL DEFAULT 1;
-- 新来信提醒：已经通知到的最后一条留言 id，以及上一次发提醒的时间（30 分钟合并一封）
ALTER TABLE trees ADD COLUMN digest_cursor INTEGER NOT NULL DEFAULT 0;
ALTER TABLE trees ADD COLUMN last_digest_at INTEGER;
-- 建树时的匿名会话（只存哈希，用来限流）
ALTER TABLE trees ADD COLUMN session_hash TEXT;

-- ---------- messages ----------
-- 字数（Unicode 字素簇），由后端按保存的正文计算
ALTER TABLE messages ADD COLUMN char_count INTEGER;
ALTER TABLE messages ADD COLUMN anonymous INTEGER NOT NULL DEFAULT 0;
-- 客户端生成的请求 id，用来让重复提交只落一条
ALTER TABLE messages ADD COLUMN request_id TEXT;
ALTER TABLE messages ADD COLUMN session_hash TEXT;

-- 回填旧留言字数。SQLite 的 length() 按码点计，旧留言里的组合 Emoji 可能比新规则多算几个字；
-- 旧版上限是 300 字且上线前只有测试数据，接受这点误差。
UPDATE messages SET char_count = length(content) WHERE char_count IS NULL;

-- SQLite 的唯一索引里 NULL 互不相等，旧留言 request_id 为 NULL 不会冲突
CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_request ON messages(tree_id, request_id);
-- 旧版已经新建 messages(tree_id, id) 索引，这里不重复

-- ---------- 邮箱验证码 ----------
-- 每棵树同时最多一个待验证邮箱。只存验证码的哈希。
CREATE TABLE IF NOT EXISTS email_verifications (
  tree_id           TEXT PRIMARY KEY REFERENCES trees(id),
  email             TEXT NOT NULL,
  code_hash         TEXT NOT NULL,
  want_christmas    INTEGER NOT NULL DEFAULT 1,
  want_realtime     INTEGER NOT NULL DEFAULT 1,
  attempts          INTEGER NOT NULL DEFAULT 0,
  expires_at        INTEGER NOT NULL,
  last_sent_at      INTEGER NOT NULL,
  created_at        INTEGER NOT NULL
);

-- ---------- 邮件任务队列 ----------
-- kind: digest（新来信提醒）/ christmas（平安夜拆信）
-- status: pending → sending → sent | failed | uncertain | skipped
-- 收件地址不存在任务里，发送时现查 trees，主人中途关通知或解绑邮箱都会立刻生效。
CREATE TABLE IF NOT EXISTS mail_jobs (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  kind         TEXT NOT NULL,
  tree_id      TEXT NOT NULL REFERENCES trees(id),
  dedupe_key   TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'pending',
  priority     INTEGER NOT NULL DEFAULT 0,
  attempts     INTEGER NOT NULL DEFAULT 0,
  not_before   INTEGER NOT NULL,
  locked_until INTEGER,
  last_error   TEXT,
  provider_ref TEXT,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,
  sent_at      INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_mail_jobs_dedupe ON mail_jobs(dedupe_key);
CREATE INDEX IF NOT EXISTS idx_mail_jobs_ready ON mail_jobs(status, priority, not_before);

-- 按北京时间自然日统计发信量（含结果不确定的，服务商可能已经计费）
CREATE TABLE IF NOT EXISTS mail_quota (
  day       TEXT PRIMARY KEY,
  sent      INTEGER NOT NULL DEFAULT 0,
  uncertain INTEGER NOT NULL DEFAULT 0
);

-- 通用限流计数（固定窗口）
CREATE TABLE IF NOT EXISTS rate_limits (
  key          TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count        INTEGER NOT NULL
);
