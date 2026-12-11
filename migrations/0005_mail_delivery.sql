-- Keep prior daily usage. A pending external request consumes one slot until there is
-- affirmative evidence of rejection; an expired dispatch becomes an uncertain charge.
ALTER TABLE mail_quota ADD COLUMN reserved INTEGER NOT NULL DEFAULT 0;
ALTER TABLE mail_quota ADD COLUMN blocked INTEGER NOT NULL DEFAULT 0;
ALTER TABLE trees ADD COLUMN digest_generation INTEGER NOT NULL DEFAULT 0;
ALTER TABLE mail_jobs ADD COLUMN claim_token TEXT;
ALTER TABLE mail_jobs ADD COLUMN email_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE mail_jobs ADD COLUMN generation INTEGER NOT NULL DEFAULT 0;
ALTER TABLE mail_jobs ADD COLUMN range_start INTEGER;
ALTER TABLE mail_jobs ADD COLUMN range_end INTEGER;
ALTER TABLE mail_jobs ADD COLUMN uncertain_count INTEGER NOT NULL DEFAULT 0;

-- Legacy senders have no durable handoff marker. Stop the old application before migration.
INSERT INTO mail_quota(day,uncertain)
SELECT date(updated_at/1000,'unixepoch','+8 hours'), count(*) FROM mail_jobs
WHERE status='sending' GROUP BY 1
ON CONFLICT(day) DO UPDATE SET uncertain=uncertain+excluded.uncertain;
UPDATE mail_jobs SET status='uncertain', last_error='LegacyInFlight', locked_until=NULL,
 uncertain_count=1 WHERE status='sending';
UPDATE mail_jobs SET status='skipped', last_error='WindowMigrated'
 WHERE kind='digest' AND status='pending';
UPDATE trees SET last_digest_at=MAX(COALESCE(last_digest_at,0),(
 SELECT MAX(updated_at) FROM mail_jobs WHERE tree_id=trees.id AND kind='digest' AND last_error='LegacyInFlight'))
 WHERE EXISTS(SELECT 1 FROM mail_jobs WHERE tree_id=trees.id AND kind='digest' AND last_error='LegacyInFlight');

CREATE UNIQUE INDEX idx_active_digest ON mail_jobs(tree_id)
 WHERE kind='digest' AND status IN ('pending','leased','sending');
CREATE INDEX idx_jobs_due_kind ON mail_jobs(kind,not_before,id) WHERE status='pending';
CREATE INDEX idx_jobs_due_all ON mail_jobs(not_before,id) WHERE status='pending';
CREATE INDEX idx_jobs_expiry ON mail_jobs(locked_until) WHERE status='leased';

-- The message and its outbox marker share one SQLite transaction. Cron can reconstruct
-- the job without touching private content. One indexed marker covers each dirty tree.
CREATE TABLE mail_digest_dirty(
 tree_id TEXT PRIMARY KEY REFERENCES trees(id) ON DELETE CASCADE,
 due INTEGER NOT NULL, queued INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_digest_discovery ON mail_digest_dirty(due,tree_id) WHERE queued=0;
INSERT INTO mail_digest_dirty(tree_id,due)
SELECT t.id, MAX(MIN(m.created_at)+1800000,COALESCE(t.last_digest_at,0)+1800000)
FROM trees t JOIN messages m ON m.tree_id=t.id AND m.id>t.digest_cursor
WHERE t.email_verified_at IS NOT NULL AND t.email IS NOT NULL AND t.notify_realtime=1
GROUP BY t.id;
CREATE TRIGGER message_digest_outbox AFTER INSERT ON messages BEGIN
 INSERT INTO mail_digest_dirty(tree_id,due)
 SELECT id, MAX(NEW.created_at+1800000,COALESCE(last_digest_at,0)+1800000)
 FROM trees WHERE id=NEW.tree_id AND email_verified_at IS NOT NULL AND email IS NOT NULL AND notify_realtime=1
 ON CONFLICT(tree_id) DO NOTHING;
END;
CREATE TRIGGER digest_preferences AFTER UPDATE OF email_version,notify_realtime ON trees
 WHEN OLD.email_version!=NEW.email_version OR OLD.notify_realtime!=NEW.notify_realtime BEGIN
 UPDATE trees SET digest_generation=digest_generation+1,
 digest_cursor=MAX(digest_cursor,COALESCE((SELECT MAX(id) FROM messages WHERE tree_id=NEW.id),0))
 WHERE id=NEW.id;
 DELETE FROM mail_digest_dirty WHERE tree_id=NEW.id;
 UPDATE mail_jobs SET status='skipped',claim_token=NULL,locked_until=NULL,last_error='ConsentChanged'
 WHERE tree_id=NEW.id AND kind='digest' AND status IN ('pending','leased');
END;
CREATE TRIGGER christmas_preferences AFTER UPDATE OF email_version,notify ON trees
 WHEN OLD.email_version!=NEW.email_version OR NEW.notify=0 BEGIN
 UPDATE mail_jobs SET status='skipped',claim_token=NULL,locked_until=NULL,last_error='ConsentChanged'
 WHERE tree_id=NEW.id AND kind='christmas' AND status IN ('pending','leased');
END;
CREATE TRIGGER digest_job_queued AFTER INSERT ON mail_jobs WHEN NEW.kind='digest' BEGIN
 UPDATE mail_digest_dirty SET queued=1 WHERE tree_id=NEW.tree_id;
END;
CREATE TRIGGER digest_job_removed AFTER DELETE ON mail_jobs WHEN OLD.kind='digest' BEGIN
 UPDATE mail_digest_dirty SET queued=0 WHERE tree_id=OLD.tree_id;
END;

CREATE TABLE mail_scan_state(singleton INTEGER PRIMARY KEY CHECK(singleton=1), after_id TEXT NOT NULL);
INSERT INTO mail_scan_state VALUES(1,'');
CREATE TABLE mail_attempts(
 id TEXT PRIMARY KEY, day TEXT NOT NULL, kind TEXT NOT NULL, job_id INTEGER,
 state TEXT NOT NULL CHECK(state IN ('reserved','dispatching','accepted','uncertain','released')),
 started_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
 result TEXT, error_code TEXT, retry_at INTEGER, provider_ref TEXT, late_outcome TEXT
);
CREATE INDEX idx_attempt_expiry ON mail_attempts(expires_at) WHERE state IN ('reserved','dispatching');
CREATE INDEX idx_attempt_day ON mail_attempts(day,state);
CREATE TRIGGER attempt_reserved AFTER INSERT ON mail_attempts BEGIN
 INSERT INTO mail_quota(day,reserved) VALUES(NEW.day,1)
 ON CONFLICT(day) DO UPDATE SET reserved=reserved+1;
END;
CREATE TRIGGER attempt_dispatch AFTER UPDATE OF state ON mail_attempts WHEN NEW.state='dispatching' BEGIN
 UPDATE mail_jobs SET status='sending',locked_until=NEW.expires_at
 WHERE id=NEW.job_id AND claim_token=NEW.id AND status='leased';
END;
CREATE TRIGGER attempt_finished AFTER UPDATE OF state ON mail_attempts
 WHEN OLD.state IN ('reserved','dispatching') AND NEW.state IN ('accepted','uncertain','released') BEGIN
 UPDATE mail_quota SET reserved=reserved-1, sent=sent+(NEW.state='accepted'),
 uncertain=uncertain+(NEW.state='uncertain'), blocked=MAX(blocked,NEW.result='provider_quota')
 WHERE day=NEW.day;

 -- Quota, cursor and task settlement commit atomically. A superseded claim cannot
 -- move a cursor or update a new task. A late provider reply cannot reopen an attempt.
 UPDATE trees SET digest_cursor=MAX(digest_cursor,(
 SELECT range_end FROM mail_jobs WHERE id=NEW.job_id))
 WHERE EXISTS(SELECT 1 FROM mail_jobs j WHERE j.id=NEW.job_id AND j.claim_token=NEW.id
 AND j.tree_id=trees.id AND j.kind='digest' AND j.status='sending' AND j.range_end IS NOT NULL
 AND j.generation=trees.digest_generation AND j.email_version=trees.email_version)
 AND NEW.result IN ('sent','uncertain','failed');

 -- Even if the recipient changed consent after dispatch, the tree's next
 -- handoff must observe the last possibly accepted send. Its new cursor stays intact.
 UPDATE trees SET last_digest_at=MAX(COALESCE(last_digest_at,0),NEW.updated_at)
 WHERE NEW.state IN ('accepted','uncertain') AND EXISTS(
 SELECT 1 FROM mail_jobs j WHERE j.id=NEW.job_id AND j.claim_token=NEW.id
 AND j.tree_id=trees.id AND j.kind='digest' AND j.status='sending');

 UPDATE mail_jobs SET status=CASE
 WHEN NEW.result='sent' THEN 'sent'
 WHEN NEW.result='uncertain' AND kind='christmas' AND uncertain_count=0 THEN 'pending'
 WHEN NEW.result='uncertain' THEN 'uncertain'
 WHEN NEW.result='failed' THEN 'failed'
 WHEN NEW.result='ineligible' THEN 'skipped'
 ELSE 'pending' END,
 uncertain_count=uncertain_count+(NEW.state='uncertain'),
 attempts=MAX(0,attempts-CASE WHEN NEW.result IN ('provider_quota','reserved_expired') THEN 1 ELSE 0 END),
 claim_token=NULL,locked_until=NULL,updated_at=NEW.updated_at,last_error=NEW.error_code,
 not_before=COALESCE(NEW.retry_at,not_before),
 provider_ref=COALESCE(NEW.provider_ref,provider_ref),
 sent_at=CASE WHEN NEW.state='accepted' THEN NEW.updated_at ELSE sent_at END
 WHERE id=NEW.job_id AND claim_token=NEW.id AND status IN ('leased','sending');
END;

-- Rebuild the next window from the first still-pending letter. This also captures
-- messages that arrived during a provider request and ranges longer than one page.
CREATE TRIGGER digest_finished AFTER UPDATE OF status ON mail_jobs
 WHEN NEW.kind='digest' AND OLD.status IN ('leased','sending','pending')
 AND NEW.status IN ('sent','uncertain','failed','skipped') BEGIN
 DELETE FROM mail_digest_dirty WHERE tree_id=NEW.tree_id AND NEW.status!='failed' AND EXISTS(
 SELECT 1 FROM trees WHERE id=NEW.tree_id AND digest_generation=NEW.generation);
 INSERT INTO mail_digest_dirty(tree_id,due)
 SELECT t.id, MAX((SELECT m.created_at FROM messages m WHERE m.tree_id=t.id AND m.id>t.digest_cursor
 ORDER BY m.id LIMIT 1)+1800000,COALESCE(t.last_digest_at,0)+1800000)
 FROM trees t WHERE t.id=NEW.tree_id AND t.notify_realtime=1 AND t.email IS NOT NULL
 AND t.email_verified_at IS NOT NULL AND t.digest_generation=NEW.generation
 AND NEW.status!='failed' AND EXISTS(SELECT 1 FROM messages m WHERE m.tree_id=t.id AND m.id>t.digest_cursor)
 ON CONFLICT(tree_id) DO UPDATE SET queued=0,due=excluded.due;
END;
