import { countChars } from "../../public/text.js";

// Only privileged maintenance reads the original text. The initial migration builds this bounded worklist.
export async function repairLegacyLengths(db) {
  const batch = await db.all(`SELECT m.id, m.content FROM legacy_lengths l JOIN messages m ON m.id=l.message_id
    ORDER BY l.message_id LIMIT 12`);
  if (!batch.length) return 0;
  await db.batch(batch.flatMap(row => [
    db.stmt("UPDATE messages SET char_count=? WHERE id=?", countChars(row.content), row.id),
    db.stmt("DELETE FROM legacy_lengths WHERE message_id=?", row.id),
  ]));
  return batch.length;
}
