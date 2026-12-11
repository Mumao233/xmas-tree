-- Reports can also concern an already-removed item. Keep the time that a
-- linked item was removed without retaining a pointer to private content.
ALTER TABLE reports ADD COLUMN content_removed_at INTEGER;
CREATE INDEX idx_reports_tree ON reports(tree_id) WHERE tree_id IS NOT NULL;
CREATE INDEX idx_reports_message ON reports(message_id) WHERE message_id IS NOT NULL;
