import { countChars } from "../../public/text.js";

// Only privileged maintenance reads the original text. The initial migration builds this bounded worklist.
export async function repairLegacyLengths(db) {
  const batch = await db.all(`SELECT m.id, m.content FROM legacy_lengths l JOIN messages m ON m.id=l.message_id
    ORDER BY l.message_id LIMIT 12`);
  if (!batch.length) return 0;
  const ids = batch.map(row => row.id);
  const placeholders = ids.map(() => "?").join(",");
  const cases = ids.map(() => "WHEN ? THEN ?").join(" ");
  const values = batch.flatMap(row => [row.id, countChars(row.content)]);
  await db.batch([
    db.stmt(`UPDATE messages SET char_count=CASE id ${cases} END WHERE id IN (${placeholders})`, ...values, ...ids),
    db.stmt(`DELETE FROM legacy_lengths WHERE message_id IN (${placeholders})`, ...ids),
  ]);
  return batch.length;
}
