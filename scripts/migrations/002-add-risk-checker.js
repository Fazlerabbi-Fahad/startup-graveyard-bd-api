// Migration 002: give existing case studies an empty `riskChecker` object (no tags, no risks).
//
// ADDITIVE ONLY. It sets one new field on documents that do not have it yet. It never changes or deletes any
// existing value, and it uses the raw collection so Mongoose does not bump `updatedAt`.
// Safe to run more than once: documents that already have the field are skipped.
// The questions, options and themes live in the new `riskcheckerconfigs` collection, filled by seed-risk-checker.js.
//
// Usage: node scripts/migrations/002-add-risk-checker.js            -> dry run, writes nothing
//        node scripts/migrations/002-add-risk-checker.js --apply    -> performs the update
import { pathToFileURL } from 'node:url';
import { RISK_INPUT_KEYS } from '../../src/constants/riskChecker.js';

export async function migrate(collection, { apply = false } = {}) {
  const filter = { riskChecker: { $exists: false } };
  const total = await collection.countDocuments({});
  const missing = await collection.countDocuments(filter);
  if (!apply) return { total, missing, modified: 0, applied: false };

  const empty = { causesInferred: false, mainSourceUrl: '', tags: Object.fromEntries(RISK_INPUT_KEYS.map((k) => [k, []])), risks: [] };
  const res = await collection.updateMany(filter, { $set: { riskChecker: empty } });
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

  console.log(`${result.total} case studies, ${result.missing} without riskChecker`);
  console.log(
    result.applied
      ? `Applied: added an empty riskChecker to ${result.modified} documents.`
      : 'Dry run: nothing was written. Re-run with --apply to perform the update.',
  );
  await disconnectDb();
}
