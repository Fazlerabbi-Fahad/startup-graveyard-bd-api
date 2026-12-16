import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';
import { fullCaseStudy } from './fixtures.js';

let ctx;
let admin;
before(async () => {
  ctx = await setup();
  admin = await ctx.loginAgent();
});
after(() => ctx.teardown());

// Fictional text only. The Bangla strings are placeholders, not real translations.
const bangla = {
  name_bn: 'টেস্ট স্টার্টআপ আলফা',
  tagline_bn: 'কেবল পরীক্ষার জন্য একটি কাল্পনিক অ্যাপ।',
  translationStatus: 'machine-draft',
  sections: {
    executiveSummary: 'word '.repeat(300).trim(),
    whatWentWrong: 'word '.repeat(200).trim(),
    executiveSummary_bn: 'সারসংক্ষেপ (পরীক্ষা)',
    whatWentWrong_bn: 'বিশ্লেষণ (পরীক্ষা)',
  },
  failureReasons: [{ category: 'Unit economics / cash burn', summary: 'Burned cash.', summary_bn: 'নগদ পুড়েছে।' }],
  timeline: [{ year: 2016, month: 3, event: 'Founded', event_bn: 'প্রতিষ্ঠিত' }],
  lessons: ['Know your contribution margin.', 'Watch the cash.'],
  lessons_bn: ['আপনার মার্জিন জানুন।', ''],
};

const hasBangla = (value) => JSON.stringify(value).match(/_bn"|translationStatus/);

describe('Bangla fields', () => {
  let id;
  let slug;

  it('defaults translationStatus to "none" and stores empty Bangla fields', async () => {
    const res = await admin.post('/api/admin/case-studies').send(fullCaseStudy());
    assert.equal(res.status, 201);
    id = res.body._id;
    slug = res.body.slug;
    assert.equal(res.body.translationStatus, 'none');
    assert.equal(res.body.name_bn, '');
    assert.deepEqual(res.body.lessons_bn, []);
  });

  it('saves and returns the Bangla companions for the admin', async () => {
    const res = await admin.put(`/api/admin/case-studies/${id}`).send({ ...fullCaseStudy(), ...bangla });
    assert.equal(res.status, 200);
    const doc = (await admin.get(`/api/admin/case-studies/${id}`)).body;
    assert.equal(doc.name_bn, bangla.name_bn);
    assert.equal(doc.translationStatus, 'machine-draft');
    assert.equal(doc.sections.executiveSummary_bn, bangla.sections.executiveSummary_bn);
    assert.equal(doc.failureReasons[0].summary_bn, 'নগদ পুড়েছে।');
    assert.equal(doc.timeline[0].event_bn, 'প্রতিষ্ঠিত');
    assert.deepEqual(doc.lessons_bn, ['আপনার মার্জিন জানুন।', '']);
    assert.equal(doc.name, 'Test Startup Alpha', 'English stays the source of truth');
  });

  it('rejects an unknown translation status', async () => {
    const res = await admin.put(`/api/admin/case-studies/${id}`).send({ translationStatus: 'approved' });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, 'VALIDATION_ERROR');
  });

  it('does not change publication state when Bangla is saved', async () => {
    const before = (await admin.get(`/api/admin/case-studies/${id}`)).body;
    assert.equal(before.status, 'draft');
    await admin.put(`/api/admin/case-studies/${id}`).send({ name_bn: 'আরেকটি নাম' });
    const after = (await admin.get(`/api/admin/case-studies/${id}`)).body;
    assert.equal(after.status, 'draft');
    assert.equal(after.publishedAt, null);
  });

  it('never exposes Bangla fields or translationStatus on the public API, even for published entries', async () => {
    const pub = await admin.post(`/api/admin/case-studies/${id}/publish`);
    assert.equal(pub.status, 200);

    const detail = await ctx.request.get(`/api/public/case-studies/${slug}`);
    assert.equal(detail.status, 200);
    assert.equal(hasBangla(detail.body), null, `public detail leaked: ${JSON.stringify(detail.body).match(/"[a-zA-Z]*_bn"/g)}`);
    assert.equal(detail.body.name, 'Test Startup Alpha');
    assert.equal(detail.body.lessons.length, 2);

    const list = await ctx.request.get('/api/public/case-studies');
    assert.equal(list.status, 200);
    assert.ok(list.body.items.length >= 1);
    assert.equal(hasBangla(list.body), null, 'public list leaked a Bangla field');

    // The admin still sees everything.
    const adminDoc = (await admin.get(`/api/admin/case-studies/${id}`)).body;
    assert.ok(adminDoc.name_bn);
  });
});

describe('public API with ?lang=bn', () => {
  let published;
  let draft;

  before(async () => {
    const pub = await admin.post('/api/admin/case-studies').send(fullCaseStudy({ name: 'Lang Published', ...bangla }));
    published = pub.body;
    assert.equal((await admin.post(`/api/admin/case-studies/${published._id}/publish`)).status, 200);
    const dr = await admin.post('/api/admin/case-studies').send(fullCaseStudy({ name: 'Lang Hidden Draft', ...bangla }));
    draft = dr.body; // stays a draft
  });

  const setStatus = (translationStatus) => admin.put(`/api/admin/case-studies/${published._id}`).send({ translationStatus });

  it('returns English only when no language is asked for', async () => {
    const res = await ctx.request.get(`/api/public/case-studies/${published.slug}`);
    assert.equal(res.status, 200);
    assert.equal(hasBangla(res.body), null);
    // The only hint is a yes/no flag, with no text.
    assert.equal(typeof res.body.bnAvailable, 'boolean');
  });

  it('flags whether a Bangla version exists, without exposing it', async () => {
    await setStatus('machine-draft');
    assert.equal((await ctx.request.get(`/api/public/case-studies/${published.slug}`)).body.bnAvailable, true);
    await setStatus('none');
    assert.equal((await ctx.request.get(`/api/public/case-studies/${published.slug}`)).body.bnAvailable, false);
  });

  it('returns the Bangla text and the status for a machine draft and for a reviewed translation', async () => {
    for (const status of ['machine-draft', 'reviewed']) {
      await setStatus(status);
      const res = await ctx.request.get(`/api/public/case-studies/${published.slug}?lang=bn`);
      assert.equal(res.status, 200);
      assert.equal(res.body.translationStatus, status);
      assert.equal(res.body.name_bn, bangla.name_bn);
      assert.equal(res.body.sections.executiveSummary_bn, bangla.sections.executiveSummary_bn);
      assert.equal(res.body.failureReasons[0].summary_bn, 'নগদ পুড়েছে।');
      assert.equal(res.body.name, 'Lang Published', 'English is still there');

      const list = await ctx.request.get('/api/public/case-studies?lang=bn');
      const item = list.body.items.find((i) => i.slug === published.slug);
      assert.equal(item.name_bn, bangla.name_bn);
      assert.equal(item.translationStatus, status);
    }
  });

  it('returns no Bangla text when the status is "none", but says so', async () => {
    await setStatus('none');
    const res = await ctx.request.get(`/api/public/case-studies/${published.slug}?lang=bn`);
    assert.equal(res.status, 200);
    assert.equal(res.body.translationStatus, 'none');
    assert.equal(JSON.stringify(res.body).match(/_bn"/), null, 'no Bangla field may be returned for status none');
    const list = await ctx.request.get('/api/public/case-studies?lang=bn');
    const item = list.body.items.find((i) => i.slug === published.slug);
    assert.equal(item.translationStatus, 'none');
    assert.equal(JSON.stringify(item).match(/"[a-zA-Z]*_bn"/), null, 'list item for status none must carry no Bangla');
  });

  it('never returns a draft, in either language', async () => {
    await setStatus('machine-draft');
    for (const query of ['', '?lang=bn']) {
      const detail = await ctx.request.get(`/api/public/case-studies/${draft.slug}${query}`);
      assert.equal(detail.status, 404, `draft detail ${query} must be 404`);
      const list = await ctx.request.get(`/api/public/case-studies${query}`);
      assert.equal(list.body.items.some((i) => i.slug === draft.slug), false, `draft in list ${query}`);
      assert.equal(JSON.stringify(list.body).includes('Lang Hidden Draft'), false);
    }
    assert.equal((await admin.get(`/api/admin/case-studies/${draft._id}`)).body.status, 'draft');
  });

  it('searches Bangla text on Bangla requests only, never hidden Bangla, never drafts, and treats input literally', async () => {
    const find = async (query) => (await ctx.request.get(`/api/public/case-studies?${query}`)).body.items.map((i) => i.slug);

    await setStatus('machine-draft');
    assert.ok((await find('lang=bn&q=' + encodeURIComponent('আলফা'))).includes(published.slug), 'Bangla word finds the case study');
    assert.ok((await find('lang=bn&q=' + encodeURIComponent('স্টার্টআপ'))).includes(published.slug), 'a part of the name matches');
    assert.equal((await find('q=' + encodeURIComponent('আলফা'))).includes(published.slug), false, 'English requests do not search Bangla');

    // Input is matched literally: regex characters do not turn into a pattern that matches everything.
    assert.deepEqual(await find('lang=bn&q=' + encodeURIComponent('আলফা.*')), []);
    assert.deepEqual(await find('lang=bn&q=' + encodeURIComponent('আ[')), []);

    // The draft has the same Bangla name but must never be returned.
    assert.equal((await find('lang=bn&q=' + encodeURIComponent('আলফা'))).includes(draft.slug), false);

    // Status "none": its Bangla is not public, so it cannot be found either.
    await setStatus('none');
    assert.equal((await find('lang=bn&q=' + encodeURIComponent('আলফা'))).includes(published.slug), false);

    // An English name that already contains Bangla is public text and stays searchable; the hidden Bangla does not.
    const mixed = await admin.post('/api/admin/case-studies').send(fullCaseStudy({ name: 'Mixed Name (মিশ্র)', name_bn: 'গোপনশব্দ', translationStatus: 'none' }));
    assert.equal((await admin.post(`/api/admin/case-studies/${mixed.body._id}/publish`)).status, 200);
    assert.ok((await find('lang=bn&q=' + encodeURIComponent('মিশ্র'))).includes(mixed.body.slug));
    assert.equal((await find('lang=bn&q=' + encodeURIComponent('গোপনশব্দ'))).includes(mixed.body.slug), false, 'hidden Bangla is not searchable');
  });

  it('rejects an unknown language', async () => {
    const res = await ctx.request.get(`/api/public/case-studies/${published.slug}?lang=fr`);
    assert.equal(res.status, 400);
  });
});

describe('migration 001: add translationStatus', () => {
  it('is additive: only adds translationStatus, changes nothing else, is idempotent, dry run writes nothing', async () => {
    const { migrate } = await import('../scripts/migrations/001-add-translation-status.js');
    const col = ctx.mongoose.connection.collection('casestudies');

    // Documents as they existed before this feature: no translationStatus, one published and one draft.
    const stamp = new Date('2026-01-02T03:04:05Z');
    const legacy = [
      { slug: 'legacy-published', name: 'Legacy Published', status: 'published', publishedAt: stamp, createdAt: stamp, updatedAt: stamp, lessons: ['a'] },
      { slug: 'legacy-draft', name: 'Legacy Draft', status: 'draft', publishedAt: null, createdAt: stamp, updatedAt: stamp, lessons: [] },
    ];
    await col.insertMany(legacy);
    const snapshot = async () => (await col.find({ slug: { $in: ['legacy-published', 'legacy-draft'] } }).sort({ slug: 1 }).toArray());
    const before = await snapshot();

    const dry = await migrate(col);
    assert.equal(dry.applied, false);
    assert.equal(dry.modified, 0);
    assert.ok(dry.missing >= 2);
    assert.deepEqual(await snapshot(), before, 'a dry run must write nothing');

    const run = await migrate(col, { apply: true });
    assert.equal(run.applied, true);
    assert.ok(run.modified >= 2);

    const after = await snapshot();
    for (let i = 0; i < before.length; i += 1) {
      const { translationStatus, ...rest } = after[i];
      assert.equal(translationStatus, 'none');
      assert.deepEqual(rest, before[i], 'every existing field must be unchanged (including status and updatedAt)');
    }
    assert.equal(after.find((d) => d.slug === 'legacy-draft').status, 'draft', 'drafts stay drafts');

    const again = await migrate(col, { apply: true });
    assert.equal(again.modified, 0, 'running twice changes nothing');
  });
});
