// Fills the risk checker from scripts/data/risk-tags.json, matching case studies by slug.
//
// Safe to run more than once, and it never overwrites work done in the admin:
// - the questions, options and themes are only written when none exist yet;
// - a case study that already has tags or risks is left alone.
// Invalid tags, risks and main sources are reported and skipped; the rest of that case is still seeded.
//
// Usage: node scripts/seed-risk-checker.js            -> dry run, writes nothing
//        node scripts/seed-risk-checker.js --apply    -> writes
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const readSeedFile = () => JSON.parse(readFileSync(new URL('./data/risk-tags.json', import.meta.url), 'utf8'));

/** risk-tags.json shape -> RiskCheckerConfig shape. */
function toConfig({ inputs, themes, dependencyToTheme }, inputKeys) {
  return {
    inputs: inputKeys.map((key) => ({
      key,
      label: inputs[key].label,
      weight: inputs[key].weight,
      options: Object.entries(inputs[key].options).map(([k, label]) => ({
        key: k,
        label,
        active: true,
        theme: key === 'dependencies' ? (dependencyToTheme[k] ?? '') : '',
      })),
    })),
    themes: Object.entries(themes).map(([key, t]) => ({ key, label: t.label, question: t.question, active: true })),
  };
}

export async function seedRiskChecker(data, { apply = false } = {}) {
  const { CaseStudy } = await import('../src/models/CaseStudy.js');
  const { RiskCheckerConfig } = await import('../src/models/RiskCheckerConfig.js');
  const { RISK_INPUT_KEYS } = await import('../src/constants/riskChecker.js');
  const { riskConfigSchema } = await import('../src/validation/riskChecker.js');
  const { findCaseRiskProblems, isTagged, loadRiskConfig } = await import('../src/services/riskChecker.js');

  const report = { applied: apply, configExisted: false, configCreated: false, seeded: [], alreadyTagged: [], missingSlugs: [], invalid: [] };

  let config = await loadRiskConfig();
  report.configExisted = Boolean(config);
  if (!config) {
    const parsed = riskConfigSchema.safeParse(toConfig(data, RISK_INPUT_KEYS));
    if (!parsed.success) {
      // Cases can't be checked without a valid config, so stop here.
      report.invalid.push(...parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
      return report;
    }
    config = { inputs: parsed.data.inputs, themes: parsed.data.themes };
    if (apply) await RiskCheckerConfig.create(config);
    report.configCreated = true;
  }

  for (const c of data.cases) {
    const doc = await CaseStudy.findOne({ slug: c.slug }).select('slug sources riskChecker').lean();
    if (!doc) {
      report.missingSlugs.push(c.slug);
      continue;
    }
    if (isTagged(doc) || doc.riskChecker?.risks?.length) {
      report.alreadyTagged.push(c.slug);
      continue;
    }

    const problems = findCaseRiskProblems(c, config);
    report.invalid.push(...problems.map((p) => `${c.slug}: ${p.message}`));
    const isBad = (input, value) => problems.some((p) => p.input === input && p.value === value);
    let mainSourceUrl = c.mainSource?.url ?? '';
    if (mainSourceUrl && !doc.sources?.some((s) => s.url === mainSourceUrl)) {
      report.invalid.push(`${c.slug}: main source ${mainSourceUrl} is not one of its sources`);
      mainSourceUrl = '';
    }
    const riskChecker = {
      causesInferred: Boolean(c.causesInferred),
      mainSourceUrl,
      tags: Object.fromEntries(RISK_INPUT_KEYS.map((k) => [k, [...new Set(c.tags?.[k] ?? [])].filter((v) => !isBad(k, v))])),
      risks: (c.risks ?? []).filter((_, i) => !problems.some((p) => p.risk === i)).map(({ text, theme }) => ({ text, theme })),
    };
    // Not an editorial change, so `updatedAt` stays as it is.
    if (apply) await CaseStudy.updateOne({ _id: doc._id }, { $set: { riskChecker } }, { timestamps: false });
    report.seeded.push(c.slug);
  }
  return report;
}

export function formatReport(r) {
  const list = (items) => (items.length ? `${items.length}\n${items.map((i) => `  - ${i}`).join('\n')}` : '0');
  const configLine = r.configExisted ? 'already there, left unchanged' : !r.configCreated ? 'INVALID, nothing was written' : r.applied ? 'created' : 'would be created';
  return [
    `Questions, options and themes: ${configLine}`,
    `Cases ${r.applied ? 'seeded' : 'that would be seeded'}: ${list(r.seeded)}`,
    `Cases already tagged, left unchanged: ${list(r.alreadyTagged)}`,
    `Slugs not found in the database: ${list(r.missingSlugs)}`,
    `Validation failures: ${list(r.invalid)}`,
    r.applied ? 'Applied.' : 'Dry run: nothing was written. Re-run with --apply to write.',
  ].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { config } = await import('../src/config/env.js');
  const { connectDb, disconnectDb } = await import('../src/config/db.js');
  const apply = process.argv.includes('--apply');
  if (!apply) {
    // Loading the models would otherwise create missing collections and indexes.
    const mongoose = (await import('mongoose')).default;
    mongoose.set('autoCreate', false);
    mongoose.set('autoIndex', false);
  }
  await connectDb(config.MONGODB_URI);
  const report = await seedRiskChecker(readSeedFile(), { apply });
  console.log(formatReport(report));
  await disconnectDb();
  if (report.invalid.length || report.missingSlugs.length) process.exitCode = 1;
}
