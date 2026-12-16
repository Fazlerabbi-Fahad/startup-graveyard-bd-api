import { PUBLIC_TRANSLATION_STATUSES } from '../constants/taxonomies.js';

/**
 * Removes every Bangla field (and translationStatus) from a case study document.
 * This is what a public response looks like when the reader did not ask for Bangla.
 * The only trace left is `bnAvailable` (a yes/no flag, no text), so the English page can offer the language
 * toggle and a correct hreflang link only when a Bangla version really exists.
 */
export function omitBangla(doc) {
  if (!doc) return doc;
  // eslint-disable-next-line no-unused-vars
  const { name_bn, tagline_bn, lessons_bn, translationStatus, ...rest } = doc;
  const out = { ...rest, bnAvailable: PUBLIC_TRANSLATION_STATUSES.includes(translationStatus) };
  if (out.sections) {
    out.sections = Object.fromEntries(Object.entries(out.sections).filter(([key]) => !key.endsWith('_bn')));
  }
  if (out.failureReasons) {
    // eslint-disable-next-line no-unused-vars
    out.failureReasons = out.failureReasons.map(({ summary_bn, ...reason }) => reason);
  }
  if (out.timeline) {
    // eslint-disable-next-line no-unused-vars
    out.timeline = out.timeline.map(({ event_bn, ...entry }) => entry);
  }
  return out;
}

const BENGALI_LETTERS = /[ঀ-৿]/;
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Does this search text contain Bangla letters? */
export const hasBengali = (q) => BENGALI_LETTERS.test(q);

/**
 * Filter for a Bangla search. MongoDB allows one text index per collection and ours covers the English fields, so
 * Bangla is matched as plain text (a literal substring, escaped: the reader's input is never used as a pattern).
 * The public English name and tagline are always searchable (some names already contain Bangla, such as
 * "Pipilika (পিপীলিকা)"). The Bangla fields are searchable only when the Bangla is public (machine-draft or
 * reviewed), so hidden Bangla can never be found. The caller still combines this with `status: 'published'`.
 */
export function banglaSearchFilter(q) {
  const rx = new RegExp(escapeRegex(q.trim()), 'i');
  return {
    $or: [
      { name: rx },
      { tagline: rx },
      {
        translationStatus: { $in: PUBLIC_TRANSLATION_STATUSES },
        $or: [{ name_bn: rx }, { tagline_bn: rx }, { 'sections.executiveSummary_bn': rx }],
      },
    ],
  };
}

/**
 * What the public API returns for a case study.
 *
 * - No `lang`: English only, exactly as before (no Bangla field and no translationStatus).
 * - `lang=bn`: always includes `translationStatus` so the site can say what the Bangla is. The Bangla text itself is
 *   included only when the status is `machine-draft` or `reviewed`; the site must label machine drafts as unreviewed.
 *   With status `none` (or none recorded) no Bangla text is returned.
 *
 * This only shapes a document that was already selected with `status: 'published'`; it never widens that filter.
 */
export function publicView(doc, lang) {
  if (!doc) return doc;
  if (lang !== 'bn') return omitBangla(doc);
  const status = doc.translationStatus || 'none';
  if (PUBLIC_TRANSLATION_STATUSES.includes(status)) return { ...doc, translationStatus: status };
  return { ...omitBangla(doc), translationStatus: 'none' };
}
