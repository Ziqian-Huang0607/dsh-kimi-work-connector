import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import {
  MemorySyncManager,
  parseFrontmatter,
  serializeFrontmatter,
  extractMemoryItems,
  readKimiMemory,
  readDshMemory,
  ensureSectionInYaml,
  DSH_KIMI_BLOCK_START,
  DSH_KIMI_BLOCK_END,
  KIMI_SYNC_SECTION_ID
} from '../lib/memory-sync.js';
import { createMemorySyncTool } from '../lib/memory-tools.js';
import { registerConnectorRoutes, ROUTE_PREFIX } from '../lib/routes.js';

function makeFixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kwc-mem-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const vaultDir = path.join(root, 'vault');
  fs.mkdirSync(path.join(vaultDir, 'sections'), { recursive: true });
  fs.writeFileSync(path.join(vaultDir, 'sections.yaml'), `# Vault config
sections:
  - personal_context
  - work_context
  - this_month

inject_char_cap: 6000

# comment preserved
strip_comments_on_assemble: true
`);
  fs.writeFileSync(path.join(vaultDir, 'sections', 'personal_context.md'), '## Personal Context\n\n%%\nTemplate hint: only stable facts.\n%%\n- User name is Ada Lovelace\n- Lives in London\n');
  fs.writeFileSync(path.join(vaultDir, 'sections', 'work_context.md'), '## Work Context\n\n- Building a compiler in TypeScript\n');
  fs.writeFileSync(path.join(vaultDir, 'sections', 'this_month.md'), '## This Month\n');
  fs.writeFileSync(
    path.join(vaultDir, 'about_user.md'),
    '---\ncreated: 2026-11-24\nlast_dream: 2026-11-24\nlast_avatar: never\nchars: 80\nsections:\n  - personal_context\n  - work_context\ntags:\n  - user-profile\n---\n## Personal Context\n\n- User name is Ada Lovelace\n- Lives in London\n\n## Work Context\n\n- Building a compiler in TypeScript\n'
  );

  const dshHome = path.join(root, 'dsh-home');
  fs.mkdirSync(dshHome, { recursive: true });
  const agentsFile = path.join(dshHome, 'AGENTS.md');
  fs.writeFileSync(agentsFile, '# Team rules\n\n- Always run tests before committing\n- Prefer TypeScript\n');

  const settings = { kimiVaultDir: vaultDir, memoryAutoSync: false };
  const store = {
    dir: path.join(root, 'connector-state'),
    get: () => ({ ...settings })
  };
  const mgr = new MemorySyncManager({ store, env: { DSH_HOME: dshHome }, home: root });
  t.after(() => mgr.dispose());
  return { root, vaultDir, dshHome, agentsFile, settings, store, mgr };
}

test('frontmatter round-trip and memory item extraction strip template hints and placeholders', () => {
  const text = serializeFrontmatter({ created: '2026-11-24', chars: 42, sections: ['a', 'b'], tags: ['user-profile'], last_avatar: 'never' });
  const parsed = parseFrontmatter(`${text}## H\n\nbody\n`);
  assert.equal(parsed.props.created, '2026-11-24');
  assert.equal(parsed.props.chars, 42);
  assert.deepEqual(parsed.props.sections, ['a', 'b']);
  assert.equal(parsed.props.last_avatar, 'never');
  assert.equal(parsed.body.trim(), '## H\n\nbody');

  const items = extractMemoryItems('## Title\n\n%%\nsecret template hint\n%%\n- Fact one\n*(no entities yet)*\n  indented continuation\n1. Second fact\n');
  assert.deepEqual(items, ['Fact one indented continuation', 'Second fact']);
  const yaml = ensureSectionInYaml(ensureSectionInYaml('sections:\n  - a\n\ninject_char_cap: 6000\n', KIMI_SYNC_SECTION_ID), KIMI_SYNC_SECTION_ID);
  assert.equal((yaml.match(/deepseek_sync/g) || []).length, 1);
});

test('Kimi → DeepSeek sync writes managed block, preserves AGENTS.md, and backs up originals', (t) => {
  const f = makeFixture(t);
  const res = f.mgr.sync('kimi-to-dsh');
  assert.equal(res.ok, true);
  const agents = fs.readFileSync(f.agentsFile, 'utf8');
  assert.ok(agents.includes('# Team rules'));
  assert.ok(agents.includes('Always run tests before committing'));
  assert.ok(agents.includes(DSH_KIMI_BLOCK_START) && agents.includes(DSH_KIMI_BLOCK_END));
  assert.match(agents, /User name is Ada Lovelace/);
  assert.match(agents, /Building a compiler in TypeScript/);
  assert.ok(res.backupDir && fs.existsSync(path.join(res.backupDir, 'DSH.AGENTS.md')), 'backup created');

  // Re-running is idempotent (no duplicate items).
  const again = f.mgr.sync('kimi-to-dsh');
  const agents2 = fs.readFileSync(f.agentsFile, 'utf8');
  assert.equal(agents, agents2, 'second sync produces byte-identical AGENTS.md');
  assert.equal(again.steps[0].stats.blockItems, 3);

  // DSH reading excludes the synced block (loop guard).
  const d = readDshMemory(f.agentsFile);
  assert.equal(d.syncBlockItems.length, 3);
  assert.deepEqual(d.sourceItems, ['Always run tests before committing', 'Prefer TypeScript']);
});

test('DeepSeek → Kimi sync writes deepseek_sync section and reassembles about_user.md natively', (t) => {
  const f = makeFixture(t);
  const res = f.mgr.sync('dsh-to-kimi');
  assert.equal(res.ok, true);
  const yaml = fs.readFileSync(path.join(f.vaultDir, 'sections.yaml'), 'utf8');
  assert.ok(yaml.includes('  - deepseek_sync'));
  assert.ok(yaml.includes('# comment preserved'), 'yaml comments preserved');

  const sec = fs.readFileSync(path.join(f.vaultDir, 'sections', `${KIMI_SYNC_SECTION_ID}.md`), 'utf8');
  assert.match(sec, /## DeepSeek Memory\n\n- Always run tests before committing\n- Prefer TypeScript/);

  const aboutRaw = fs.readFileSync(path.join(f.vaultDir, 'about_user.md'), 'utf8');
  const { props, body } = parseFrontmatter(aboutRaw);
  assert.equal(props.chars, body.trim().length);
  assert.ok(props.sections.includes(KIMI_SYNC_SECTION_ID));
  assert.ok(props.sections.includes('personal_context'));
  assert.ok(!body.includes('%%'), 'template comments stripped');
  assert.match(body, /Ada Lovelace/);
  assert.match(body, /Always run tests before committing/);
  assert.equal(props.created, '2026-11-24', 'created preserved');

  // Untouched native section files and loop-free round trip.
  assert.ok(fs.readFileSync(path.join(f.vaultDir, 'sections', 'personal_context.md'), 'utf8').includes('Template hint'));
  const k = readKimiMemory(f.vaultDir);
  assert.ok(!k.sourceItems.some((i) => i.includes('Always run tests')), 'deepseek_sync excluded from Kimi source items');

  // Round-trip both ways twice never grows item counts unboundedly.
  f.mgr.sync('both');
  const before = fs.readFileSync(f.agentsFile, 'utf8');
  f.mgr.sync('both');
  const after = fs.readFileSync(f.agentsFile, 'utf8');
  assert.equal(before, after, 'bidirectional sync reaches a fixed point without echo growth');
});

test('Kimi sync section budget respects inject_char_cap and remember() targets both sides', (t) => {
  const f = makeFixture(t);
  // Shrink cap so DeepSeek section must trim.
  fs.writeFileSync(path.join(f.vaultDir, 'sections.yaml'), 'sections:\n  - personal_context\n\ninject_char_cap: 650\n');
  fs.writeFileSync(f.agentsFile, '## Facts\n\n' + Array.from({ length: 40 }, (_, i) => `- Fact number ${i} with a reasonably long description of user preference ${i}`).join('\n') + '\n');

  const r = f.mgr.remember('kimi', ['User prefers dark mode in every editor']);
  assert.equal(r.ok, true);
  assert.equal(r.added, 1);
  const k = readKimiMemory(f.vaultDir);
  assert.ok(k.profileChars <= k.cap + 200, `profile stays near cap (${k.profileChars}/${k.cap})`);
  assert.ok(k.sourceItems.some((i) => i.includes('dark mode')), 'remember(kimi) writes to a source section');
  assert.ok(!k.syncSectionItems.some((i) => i.includes('dark mode')), 'remember(kimi) never writes into deepseek_sync');

  // Remembered Kimi facts flow Kimi -> DeepSeek on sync_both and do not echo back into deepseek_sync.
  f.mgr.sync('both');
  const dAfterFirst = readDshMemory(f.agentsFile);
  assert.ok(dAfterFirst.syncBlockItems.some((i) => i.includes('dark mode')), 'remembered Kimi fact synced into DSH block');
  f.mgr.sync('both');
  const dAfterSecond = readDshMemory(f.agentsFile);
  assert.equal(dAfterSecond.syncBlockItems.filter((i) => i.includes('dark mode')).length, 1);
  const kAfterSecond = readKimiMemory(f.vaultDir);
  assert.ok(!kAfterSecond.syncSectionItems.some((i) => i.includes('dark mode')), 'no echo of Kimi saved fact into deepseek_sync');

  const r2 = f.mgr.remember('deepseek', ['User timezone is Asia/Shanghai']);
  assert.equal(r2.added, 1);
  const d = readDshMemory(f.agentsFile);
  assert.ok(d.sourceItems.some((i) => i.includes('Asia/Shanghai')));
  assert.throws(() => f.mgr.remember('bad', ['valid fact']), /target must be/);
  assert.throws(() => f.mgr.remember('kimi', []), /non-empty array/);
});

test('memory tool actions and HTTP routes work end-to-end on fixture dirs', async (t) => {
  const f = makeFixture(t);
  const tool = createMemorySyncTool({ memory: f.mgr });
  assert.equal(tool.name, 'kimi_memory_sync');
  const prev = await tool.execute({ action: 'preview_kimi_to_deepseek' });
  assert.equal(prev.dryRun, true);
  assert.equal(fs.readFileSync(f.agentsFile, 'utf8').includes('Ada Lovelace'), false, 'dry run wrote nothing');

  const done = await tool.execute({ action: 'sync_kimi_to_deepseek' });
  assert.equal(done.ok, true);
  const rendered = tool.output.render({}, done);
  assert.ok(Array.isArray(rendered) && rendered[0].type === 'text' && rendered[0].text.includes('Kimi Work → DeepSeek'), 'render returns DSH content block array');

  const bad = await tool.execute({ action: 'remember_in_kimi' });
  assert.equal(bad.ok, false);
  const statusRes = await tool.execute({ action: 'status' });
  assert.equal(statusRes.status.kimi.available, true);

  const routes = new Map();
  const webCtx = {
    effect(fn) { fn(); },
    webServer: { register(entry) { routes.set(entry.path, entry); return () => {}; } }
  };
  registerConnectorRoutes(webCtx, { memory: f.mgr, bridge: {}, store: f.store });

  const callRoute = (suffix, method, body) => new Promise((resolve) => {
    const entry = routes.get(`${ROUTE_PREFIX}${suffix}`);
    const req = new EventEmitter();
    req.method = method;
    req.url = `${ROUTE_PREFIX}${suffix}`;
    req.headers = { host: '127.0.0.1:3080' };
    const res = {
      writableEnded: false,
      writeHead(s) { this.status = s; },
      end(data) { this.writableEnded = true; resolve({ status: this.status, json: JSON.parse(data || '{}') }); }
    };
    const p = entry.handler(req, res);
    if (body !== undefined) req.emit('data', Buffer.from(JSON.stringify(body)));
    req.emit('end');
    return p;
  });

  const st = await callRoute('/memory/status', 'GET');
  assert.equal(st.status, 200);
  assert.equal(st.json.ok, true);
  assert.equal(st.json.kimi.available, true);

  const prevHttp = await callRoute('/memory/sync', 'POST', { direction: 'dsh-to-kimi', dryRun: true });
  assert.equal(prevHttp.status, 200);
  assert.equal(prevHttp.json.dryRun, true);

  const badHttp = await callRoute('/memory/sync', 'POST', { direction: 'sideways' });
  assert.equal(badHttp.status, 400);
  assert.match(badHttp.json.error, /direction must be/);
});
