/** Delete a bounded, expiry-indexed slice in a single statement. Reissued codes have a new deadline. */
export async function cleanupExpiredVerifications(db, now) {
  const result = await db.run(
    `DELETE FROM email_verifications WHERE expires_at <= ? AND tree_id IN (
       SELECT tree_id FROM email_verifications WHERE expires_at <= ?
       ORDER BY expires_at, tree_id LIMIT 100
     ) RETURNING tree_id`,
    now, now,
  );
  return result.results.length;
}
