// Migration 001: give existing case studies `translationStatus: "none"`.
//
// ADDITIVE ONLY. It sets one new field on documents that do not have it yet. It never changes or deletes any
// existing value. It does not touch `status`, `publishedAt`, `updatedAt` or any content, and it uses the raw
// collection so Mongoose does not bump `updatedAt`. The new Bangla text fields are left absent (= empty).
// Safe to run more than once: documents that already have the field are skipped.
//
// Usage: node scripts/migrations/001-add-translation-status.js            -> dry run, writes nothing
//        node scripts/migrations/001-add-translation-status.js --apply    -> performs the update
import { pathToFileURL } from 'node:url';

export async function migrate(collection, { apply = false } = {}) {
  const filter = { translationStatus: { $exists: false } };
  const total = await collection.countDocuments({});
  const missing = await collection.countDocuments(filter);
  if (!apply) return { total, missing, modified: 0, applied: false };

  const res = await collection.updateMany(filter, { $set: { translationStatus: 'none' } });
  return { total, missing, modified: res.modifiedCount, applied: true };
}

// Only run when executed directly, so tests can import `migrate` without touching a database.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { config } = await import('../../src/config/env.js');
  const { connectDb, disconnectDb } = await import('../../src/config/db.js');
  const mongoose = (await import('mongoose')).default;

  const apply = process.argv.includes('--apply');
  await connectDb(config.MONGODB_URI);
  const result = await migrate(mongoose.connection.collection('casestudies'), { apply });

  console.log(`${result.total} case studies, ${result.missing} without translationStatus`);
  console.log(
    result.applied
      ? `Applied: added translationStatus="none" to ${result.modified} documents.`
      : 'Dry run: nothing was written. Re-run with --apply to perform the update.',
  );
  await disconnectDb();
}
