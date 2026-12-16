import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { setup } from './helpers.js';
import { fullCaseStudy } from './fixtures.js';
import { migrate } from '../scripts/migrations/002-add-risk-checker.js';
import { readSeedFile, seedRiskChecker } from '../scripts/seed-risk-checker.js';

const json = readSeedFile();
// The database calls some sectors differently from the old hand-kept file.
const SECTORS = { 'Food delivery': 'Food Delivery', 'Social app': 'Other', Services: 'Other', Classifieds: 'Online classifieds', Search: 'Internet search' };
const sectorOf = (c) => SECTORS[c.sector] ?? c.sector;

let ctx;
let admin;
let hook; // stands in for bdgy-web
let calls = [];
const ids = {};

const getPublic = async () => (await ctx.request.get('/api/public/risk-checker').expect(200)).body;
const getConfig = async () => (await admin.get('/api/admin/risk-checker').expect(200)).body;
const putCase = (slug, body) => admin.put(`/api/admin/case-studies/${ids[slug]}`).send(body);
async function waitForCalls(n) {
  for (let i = 0; i < 100 && calls.length < n; i += 1) await new Promise((r) => setTimeout(r, 10));
  return calls;
}

before(async () => {
  hook = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      calls.push({ path: req.url, body: JSON.parse(body) });
      res.end('{}');
    });
  });
  await new Promise((r) => hook.listen(0, '127.0.0.1', r));
  ctx = await setup({ NEXT_REVALIDATE_URL: `http://127.0.0.1:${hook.address().port}/api/revalidate`, REVALIDATE_SECRET: 'test-secret' });
  admin = await ctx.loginAgent();

  const { CaseStudy } = await import('../src/models/CaseStudy.js');
  for (const [i, c] of json.cases.entries()) {
    const [from, to = from] = c.years.split('–');
    const doc = await CaseStudy.create({
      ...fullCaseStudy({ name: c.name, atAGlance: { sector: sectorOf(c), foundedYear: from || null, shutDownYear: to || null, outcome: c.outcome } }),
      slug: c.slug,
      sources: [{ title: 'Another source', url: 'https://news.example/other' }, c.mainSource],
      status: 'published',
      publishedAt: new Date(2026, 0, 31 - i), // newest first, like the file
    });
    ids[c.slug] = doc.id;
  }
});
after(async () => {
  await ctx.teardown();
  hook.close();
});

describe('risk checker: migration 002 and seed', () => {
  it('returns an empty but valid shape before the seed has run', async () => {
    assert.deepEqual(await getPublic(), { inputs: {}, themes: {}, dependencyToTheme: {}, cases: [] });
    assert.equal((await getConfig()).config, null);
  });

  it('migration is additive, idempotent, and writes nothing on a dry run', async () => {
    const col = ctx.mongoose.connection.collection('casestudies');
    await col.updateMany({}, { $unset: { riskChecker: 1 } });
    const before = await col.find({}).toArray();
    assert.deepEqual(await migrate(col), { total: 19, missing: 19, modified: 0, applied: false });
    assert.deepEqual(await col.find({}).toArray(), before);
    assert.equal((await migrate(col, { apply: true })).modified, 19);
    assert.equal((await migrate(col, { apply: true })).modified, 0);
    const after = await col.find({}).toArray();
    assert.deepEqual(after.map(({ riskChecker, ...rest }) => rest), before);
  });

  it('a dry run reports but writes nothing', async () => {
    const r = await seedRiskChecker(json);
    assert.equal(r.seeded.length, 19);
    assert.equal((await getConfig()).config, null);
  });

  it('reports missing slugs and invalid tags, themes and sources, and stores none of them', async () => {
    const bad = structuredClone(json);
    bad.cases = bad.cases.slice(0, 2);
    bad.cases[0].tags.industry.push('spaceships');
    bad.cases[0].risks[0].theme = 'nope';
    bad.cases[1].mainSource.url = 'https://elsewhere.example/';
    bad.cases.push({ ...json.cases[2], slug: 'no-such-case' });
    const r = await seedRiskChecker(bad, { apply: true });
    assert.deepEqual(r.missingSlugs, ['no-such-case']);
    assert.equal(r.invalid.length, 3);
    assert.match(r.invalid[0], /"spaceships" is not an option of "industry"/);
    assert.match(r.invalid[1], /Theme "nope" does not exist/);
    assert.match(r.invalid[2], /is not one of its sources/);
    const data = await getPublic();
    const first = data.cases.find((c) => c.slug === bad.cases[0].slug);
    assert.deepEqual(first.tags.industry, json.cases[0].tags.industry);
    assert.equal(first.risks.length, json.cases[0].risks.length - 1);

    // Start clean for the real seed.
    await ctx.mongoose.connection.collection('casestudies').updateMany({}, { $unset: { riskChecker: 1 } });
    await ctx.mongoose.connection.collection('riskcheckerconfigs').deleteMany({});
  });

  it('seeds everything once; a second run changes nothing', async () => {
    const r = await seedRiskChecker(json, { apply: true });
    assert.deepEqual([r.configCreated, r.seeded.length, r.missingSlugs, r.invalid], [true, 19, [], []]);
    const dump = async () => [
      await ctx.mongoose.connection.collection('casestudies').find({}).toArray(),
      await ctx.mongoose.connection.collection('riskcheckerconfigs').find({}).toArray(),
    ];
    const before = await dump();
    const again = await seedRiskChecker(json, { apply: true });
    assert.deepEqual([again.configCreated, again.seeded.length, again.alreadyTagged.length], [false, 0, 19]);
    assert.deepEqual(await dump(), before);
  });

  it('the public endpoint returns exactly what risk-tags.json held, in the same order', async () => {
    const data = await getPublic();
    const { $schema, _comment, ...expected } = json;
    assert.deepEqual(data.inputs, expected.inputs);
    assert.deepEqual(data.themes, expected.themes);
    assert.deepEqual(data.dependencyToTheme, expected.dependencyToTheme);
    const full = (tags) => ({ industry: [], model: [], customer: [], revenue: [], acquisition: [], dependencies: [], ...tags });
    assert.deepEqual(data.cases, expected.cases.map((c) => ({ ...c, sector: sectorOf(c), tags: full(c.tags) })));
    // Option order decides chip order on the page.
    for (const k of Object.keys(expected.inputs)) {
      assert.deepEqual(Object.keys(data.inputs[k].options), Object.keys(expected.inputs[k].options));
    }
  });
});

describe('risk checker: public data', () => {
  it('an unpublished case never appears', async () => {
    await admin.post(`/api/admin/case-studies/${ids['alesha-mart']}/unpublish`).expect(200);
    assert.ok(!(await getPublic()).cases.some((c) => c.slug === 'alesha-mart'));
    await admin.post(`/api/admin/case-studies/${ids['alesha-mart']}/publish`).expect(200);
    assert.ok((await getPublic()).cases.some((c) => c.slug === 'alesha-mart'));
  });

  it('leaves out inactive options and themes; a case tagged only with them still comes through', async () => {
    const { config } = await getConfig();
    const edited = structuredClone(config);
    edited.inputs.find((i) => i.key === 'industry').options.find((o) => o.key === 'ecom').active = false;
    edited.themes.find((t) => t.key === 'advance').active = false;
    const saved = (await admin.put('/api/admin/risk-checker').send(edited).expect(200)).body.config;

    const data = await getPublic();
    assert.equal('ecom' in data.inputs.industry.options, false);
    assert.equal('advance' in data.themes, false);
    assert.ok(!Object.values(data.dependencyToTheme).includes('advance'));
    const alesha = data.cases.find((c) => c.slug === 'alesha-mart');
    assert.deepEqual(alesha.tags.industry, []);
    assert.ok(alesha.risks.every((r) => r.theme !== 'advance'));
    assert.equal(data.cases.length, 19);

    await admin.put('/api/admin/risk-checker').send({ ...config, updatedAt: saved.updatedAt }).expect(200);
    assert.ok('ecom' in (await getPublic()).inputs.industry.options);
  });

  it('checker fields stay out of the other public endpoints', async () => {
    const list = await ctx.request.get('/api/public/case-studies').expect(200);
    assert.ok(list.body.items.every((i) => !('riskChecker' in i)));
    const one = await ctx.request.get('/api/public/case-studies/alesha-mart').expect(200);
    assert.equal('riskChecker' in one.body, false);
  });
});

describe('risk checker: admin', () => {
  it('needs a login', async () => {
    await ctx.request.get('/api/admin/risk-checker').expect(401);
    await ctx.request.put('/api/admin/risk-checker').send({}).expect(401);
  });

  it('blocks deleting an option or theme that is in use, and allows deleting an unused one', async () => {
    const { config, usage } = await getConfig();
    const without = (edit) => {
      const c = structuredClone(config);
      edit(c);
      return c;
    };
    const opt = await admin.put('/api/admin/risk-checker').send(
      without((c) => {
        const i = c.inputs.find((x) => x.key === 'industry');
        i.options = i.options.filter((o) => o.key !== 'ecom');
      }),
    );
    assert.equal(opt.status, 409);
    assert.equal(opt.body.error.code, 'IN_USE');

    const usedTheme = Object.keys(usage.themes)[0];
    const theme = await admin.put('/api/admin/risk-checker').send(
      without((c) => {
        c.themes = c.themes.filter((t) => t.key !== usedTheme);
        for (const o of c.inputs.find((x) => x.key === 'dependencies').options) if (o.theme === usedTheme) o.theme = '';
      }),
    );
    assert.equal(theme.status, 409);

    const add = without((c) => c.inputs.find((x) => x.key === 'industry').options.push({ key: 'space', label: 'Space', active: true, theme: '' }));
    const added = await admin.put('/api/admin/risk-checker').send(add).expect(200);
    const removed = await admin.put('/api/admin/risk-checker').send({ ...config, updatedAt: added.body.config.updatedAt }).expect(200);
    assert.deepEqual(removed.body.config.inputs, config.inputs);
  });

  it('rejects duplicates, unknown themes, a missing question and a stale version', async () => {
    const { config } = await getConfig();
    const send = (edit) => {
      const c = structuredClone(config);
      edit(c);
      return admin.put('/api/admin/risk-checker').send(c);
    };
    assert.equal((await send((c) => c.inputs[0].options.push({ ...c.inputs[0].options[0] }))).status, 400);
    assert.equal((await send((c) => c.themes.push({ ...c.themes[0] }))).status, 400);
    assert.equal((await send((c) => (c.inputs.find((i) => i.key === 'dependencies').options[0].theme = 'nope'))).status, 400);
    assert.equal((await send((c) => c.inputs.pop())).status, 400);
    const stale = await send((c) => (c.updatedAt = '2020-01-01T00:00:00.000Z'));
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error.code, 'STALE');
  });

  it('validates tags, risks and the main source on a case study', async () => {
    const bad = async (riskChecker, path) => {
      const res = await putCase('alesha-mart', { riskChecker });
      assert.equal(res.status, 400, JSON.stringify(res.body));
      assert.equal(res.body.error.details[0].path, path);
    };
    await bad({ tags: { industry: ['spaceships'] } }, 'riskChecker.tags.industry.0');
    await bad({ risks: [{ text: 'A risk', theme: 'nope' }] }, 'riskChecker.risks.0.theme');
    await bad({ mainSourceUrl: 'https://elsewhere.example/' }, 'riskChecker.mainSourceUrl');
  });

  it('updates only the fields sent, and forgets a main source that was removed', async () => {
    const before = (await admin.get(`/api/admin/case-studies/${ids.qcoom ?? ids['qcoom-qcoom-com']}`)).body;
    const res = await putCase('qcoom-qcoom-com', { riskChecker: { causesInferred: !before.riskChecker.causesInferred } });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.riskChecker.tags, before.riskChecker.tags);
    const cut = await putCase('qcoom-qcoom-com', { sources: [before.sources[0]] });
    assert.equal(cut.status, 200);
    assert.equal(cut.body.riskChecker.mainSourceUrl, '');
    const pub = (await getPublic()).cases.find((c) => c.slug === 'qcoom-qcoom-com');
    assert.equal(pub.mainSource.url, before.sources[0].url);
  });

  it('lists published cases with no tags', async () => {
    assert.deepEqual((await getConfig()).untaggedPublished, []);
    const empty = { industry: [], model: [], customer: [], revenue: [], acquisition: [], dependencies: [] };
    await putCase('umbrii', { riskChecker: { tags: empty } }).expect(200);
    assert.deepEqual((await getConfig()).untaggedPublished.map((c) => c.name), ['Umbrii']);
  });

  it('refreshes /risk-checker after a config save, and the case page after a published case save', async () => {
    await new Promise((r) => setTimeout(r, 100));
    calls = [];
    const { config } = await getConfig();
    await admin.put('/api/admin/risk-checker').send(config).expect(200);
    assert.deepEqual(await waitForCalls(1), [{ path: '/api/revalidate-risk-checker', body: { secret: 'test-secret' } }]);
    calls = [];
    await putCase('alesha-mart', { riskChecker: { causesInferred: true } }).expect(200);
    assert.deepEqual(await waitForCalls(1), [{ path: '/api/revalidate', body: { secret: 'test-secret', slug: 'alesha-mart' } }]);
  });
});
