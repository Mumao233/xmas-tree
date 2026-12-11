-- Polls need only one indexed tree lookup when its visible state hasn't changed.
ALTER TABLE trees ADD COLUMN activity_revision INTEGER NOT NULL DEFAULT 0;
CREATE TRIGGER activity_message_added AFTER INSERT ON messages BEGIN
  UPDATE trees SET activity_revision = activity_revision + 1 WHERE id = NEW.tree_id;
END;
CREATE TRIGGER activity_message_removed AFTER DELETE ON messages BEGIN
  UPDATE trees SET activity_revision = activity_revision + 1 WHERE id = OLD.tree_id;
END;
CREATE TRIGGER activity_length_updated AFTER UPDATE OF char_count ON messages
WHEN OLD.char_count IS NOT NEW.char_count BEGIN
  UPDATE trees SET activity_revision = activity_revision + 1 WHERE id = NEW.tree_id;
END;

-- The original schema had no session or grapheme count. SQL length counted code points.
CREATE TABLE legacy_lengths (
  message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE
);
INSERT INTO legacy_lengths SELECT id FROM messages WHERE session_hash IS NULL;
