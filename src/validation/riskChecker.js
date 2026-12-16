import { z } from 'zod';
import { RISK_INPUT_KEYS, RISK_KEY_PATTERN } from '../constants/riskChecker.js';

const key = z.string().trim().regex(RISK_KEY_PATTERN, 'Use lowercase letters, numbers and hyphens, starting with a letter');
const text = (max) => z.string().trim().min(1, 'Required').max(max);

const option = z.object({ key, label: text(120), active: z.boolean().default(true), theme: z.string().trim().max(40).default('') });
const input = z.object({ key: z.enum(RISK_INPUT_KEYS), label: text(80), weight: z.number().min(0.1).max(100), options: z.array(option).max(60) });
const theme = z.object({ key, label: text(120), question: text(600), active: z.boolean().default(true) });

function reportDuplicates(items, path, ctx) {
  const seen = new Set();
  items.forEach((item, i) => {
    if (seen.has(item.key)) ctx.addIssue({ code: 'custom', path: [...path, i, 'key'], message: `"${item.key}" is used twice` });
    seen.add(item.key);
  });
}

/** The whole config is saved at once; array order is display order. */
export const riskConfigSchema = z
  .object({
    inputs: z.array(input),
    themes: z.array(theme).max(100),
    // updatedAt of the version being edited, so two open tabs can't silently overwrite each other.
    updatedAt: z.string().nullish(),
  })
  .superRefine((v, ctx) => {
    reportDuplicates(v.inputs, ['inputs'], ctx);
    reportDuplicates(v.themes, ['themes'], ctx);
    for (const k of RISK_INPUT_KEYS) {
      if (!v.inputs.some((i) => i.key === k)) ctx.addIssue({ code: 'custom', path: ['inputs'], message: `The "${k}" question is missing` });
    }
    const themes = new Set(v.themes.map((t) => t.key));
    v.inputs.forEach((inp, i) => {
      reportDuplicates(inp.options, ['inputs', i, 'options'], ctx);
      inp.options.forEach((o, j) => {
        if (!o.theme) return;
        const path = ['inputs', i, 'options', j, 'theme'];
        if (inp.key !== 'dependencies') ctx.addIssue({ code: 'custom', path, message: 'Only dependency options can point at a theme' });
        else if (!themes.has(o.theme)) ctx.addIssue({ code: 'custom', path, message: `Theme "${o.theme}" does not exist` });
      });
    });
  });

const tagList = z
  .array(z.string().trim().min(1).max(40))
  .max(60)
  .transform((v) => [...new Set(v)]);

/** `riskChecker` on a case study. That keys exist is checked against the config (services/riskChecker.js). */
export const caseRiskInput = z
  .object({
    causesInferred: z.boolean(),
    mainSourceUrl: z.string().trim().max(2000),
    tags: z.strictObject(Object.fromEntries(RISK_INPUT_KEYS.map((k) => [k, tagList.default([])]))),
    risks: z.array(z.object({ text: text(300), theme: z.string().trim().min(1, 'Pick a theme').max(40) })).max(20),
  })
  .partial();
