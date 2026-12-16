import { CaseStudy } from '../models/CaseStudy.js';
import { RiskCheckerConfig } from '../models/RiskCheckerConfig.js';
import { RISK_CONFIG_ID, RISK_INPUT_KEYS } from '../constants/riskChecker.js';
import { HttpError } from '../utils/errors.js';

export const loadRiskConfig = () => RiskCheckerConfig.findById(RISK_CONFIG_ID).lean();

const validationError = (details) => new HttpError(400, 'Validation failed', { code: 'VALIDATION_ERROR', details });

/** Problems with a case's tags and risks, checked against the config. Inactive options and themes are allowed. */
export function findCaseRiskProblems({ tags = {}, risks = [] }, config) {
  const problems = [];
  for (const [input, values] of Object.entries(tags)) {
    const known = new Set(config?.inputs.find((i) => i.key === input)?.options.map((o) => o.key));
    values.forEach((value, i) => {
      if (!known.has(value)) problems.push({ path: `riskChecker.tags.${input}.${i}`, message: `"${value}" is not an option of "${input}"`, input, value });
    });
  }
  const themes = new Set(config?.themes.map((t) => t.key));
  risks.forEach((r, i) => {
    if (!themes.has(r.theme)) problems.push({ path: `riskChecker.risks.${i}.theme`, message: `Theme "${r.theme}" does not exist`, risk: i });
  });
  return problems;
}

/** Stands in for foreign keys when a case study is saved. `input` is the validated `riskChecker` body, if any. */
export async function checkCaseRisk(doc, input) {
  if (input?.tags || input?.risks) {
    const problems = findCaseRiskProblems(input, await loadRiskConfig());
    if (problems.length) throw validationError(problems.map(({ path, message }) => ({ path, message })));
  }
  const main = doc.riskChecker.mainSourceUrl;
  if (main && !doc.sources.some((s) => s.url === main)) {
    if (input?.mainSourceUrl) throw validationError([{ path: 'riskChecker.mainSourceUrl', message: 'The main source must be one of this case study’s sources' }]);
    doc.riskChecker.mainSourceUrl = ''; // the source was removed
  }
}

/** How many case studies (drafts included) use each option and theme. */
export async function riskUsage() {
  const docs = await CaseStudy.find({}).select('riskChecker').lean();
  const options = Object.fromEntries(RISK_INPUT_KEYS.map((k) => [k, {}]));
  const themes = {};
  const add = (into, key) => {
    into[key] = (into[key] ?? 0) + 1;
  };
  for (const { riskChecker } of docs) {
    for (const k of RISK_INPUT_KEYS) for (const v of new Set(riskChecker?.tags?.[k] ?? [])) add(options[k], v);
    for (const t of new Set((riskChecker?.risks ?? []).map((r) => r.theme))) add(themes, t);
  }
  return { options, themes };
}

export const isTagged = (doc) => RISK_INPUT_KEYS.some((k) => doc.riskChecker?.tags?.[k]?.length > 0);

/** Everything the admin section needs in one response. `config` is null until the seed has run. */
export async function getAdminRiskChecker() {
  const [config, usage, published] = await Promise.all([
    loadRiskConfig(),
    riskUsage(),
    CaseStudy.find({ status: 'published' }).select('name riskChecker.tags').sort({ name: 1 }).lean(),
  ]);
  return {
    config: config && { inputs: config.inputs, themes: config.themes, updatedAt: config.updatedAt },
    usage,
    untaggedPublished: published.filter((d) => !isTagged(d)).map(({ _id, name }) => ({ _id, name })),
  };
}

export async function saveRiskConfig({ inputs, themes, updatedAt }) {
  const doc = (await RiskCheckerConfig.findById(RISK_CONFIG_ID)) ?? new RiskCheckerConfig();
  if (!doc.isNew && doc.updatedAt.toISOString() !== updatedAt) {
    throw new HttpError(409, 'The risk checker was changed somewhere else. Reload the page and try again.', { code: 'STALE' });
  }

  // Removing something a case still uses is blocked; deactivate it instead.
  const usage = await riskUsage();
  const details = [];
  const times = (n) => `${n} case ${n === 1 ? 'study' : 'studies'}`;
  for (const input of inputs) {
    const kept = new Set(input.options.map((o) => o.key));
    for (const [key, n] of Object.entries(usage.options[input.key])) {
      if (!kept.has(key)) details.push({ path: `inputs.${input.key}.${key}`, message: `Option "${key}" is used by ${times(n)}` });
    }
  }
  const keptThemes = new Set(themes.map((t) => t.key));
  for (const [key, n] of Object.entries(usage.themes)) {
    if (!keptThemes.has(key)) details.push({ path: `themes.${key}`, message: `Theme "${key}" is used by ${times(n)}` });
  }
  if (details.length) throw new HttpError(409, 'Still in use: deactivate it instead of deleting it', { code: 'IN_USE', details });

  doc.set({ inputs, themes });
  await doc.save();
}

function yearsLabel({ foundedYear, shutDownYear } = {}) {
  if (!foundedYear && !shutDownYear) return '';
  if (foundedYear === shutDownYear) return String(foundedYear);
  return `${foundedYear ?? ''}–${shutDownYear ?? ''}`;
}

/**
 * The data behind the public /risk-checker: { inputs, themes, dependencyToTheme, cases }.
 * Published cases only. Inactive options and themes are left out, together with the tags and risks that use them.
 */
export async function getPublicRiskData() {
  const [config, docs] = await Promise.all([
    loadRiskConfig(),
    CaseStudy.find({ status: 'published' })
      .select('slug name atAGlance sources riskChecker')
      .sort({ publishedAt: -1, _id: -1 }) // newest first, like the archive; equal matches keep this order
      .lean(),
  ]);
  if (!config) return { inputs: {}, themes: {}, dependencyToTheme: {}, cases: [] };

  const themes = Object.fromEntries(config.themes.filter((t) => t.active).map((t) => [t.key, { label: t.label, question: t.question }]));
  const active = Object.fromEntries(config.inputs.map((i) => [i.key, i.options.filter((o) => o.active)]));

  return {
    inputs: Object.fromEntries(
      config.inputs.map((i) => [i.key, { label: i.label, weight: i.weight, options: Object.fromEntries(active[i.key].map((o) => [o.key, o.label])) }]),
    ),
    themes,
    dependencyToTheme: Object.fromEntries(
      (active.dependencies ?? []).filter((o) => Object.hasOwn(themes, o.theme)).map((o) => [o.key, o.theme]),
    ),
    cases: docs.map((d) => {
      const r = d.riskChecker ?? {};
      const main = d.sources?.find((s) => s.url === r.mainSourceUrl) ?? d.sources?.[0];
      return {
        slug: d.slug,
        name: d.name,
        sector: d.atAGlance?.sector ?? '',
        years: yearsLabel(d.atAGlance),
        outcome: d.atAGlance?.outcome ?? '',
        causesInferred: Boolean(r.causesInferred),
        tags: Object.fromEntries(
          RISK_INPUT_KEYS.map((k) => [k, (r.tags?.[k] ?? []).filter((v) => active[k]?.some((o) => o.key === v))]),
        ),
        risks: (r.risks ?? []).filter((x) => Object.hasOwn(themes, x.theme)).map(({ text, theme }) => ({ text, theme })),
        mainSource: { title: main?.title ?? '', url: main?.url ?? '' },
      };
    }),
  };
}
