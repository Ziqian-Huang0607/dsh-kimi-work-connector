import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const MEM_STATUS = {
  ok: true,
  kimi: { available: true, vaultDir: '/tmp/vault', cap: 6000, profileChars: 320, hasDeepseekSection: true, sourceItemCount: 5, syncItemCount: 2, sections: [] },
  deepseek: { path: '/tmp/.dsh/AGENTS.md', exists: true, chars: 200, sourceItemCount: 3, syncBlockItemCount: 4, syncBlockPresent: true },
  autoSync: { enabled: false, intervalMinutes: 30, direction: 'kimi-to-dsh' },
  lastSync: null,
  lastError: null
};

const SETTINGS_PAYLOAD = {
  settings: {
    defaultWorkspace: '', model: '', thinkingLevel: '', sessionKey: 'agent:main:main', turnTimeoutMs: 600000,
    continueConversations: true, permissionMode: '', llmToolMode: 'auto', swarmConcurrency: 4,
    dailyTokenBudget: 0, swarmTokenBudget: 0, shareDir: '', agentId: '', wsUrl: '', tokenConfigured: false
  }
};

const USAGE_PAYLOAD = { ok: true, usage: null, credits: { ok: false, warnings: [] }, status: { connected: true, models: [] }, activeSwarms: [] };

function makeHookReact() {
  const states = [];
  let index = 0;
  let pendingEffects = [];
  const effectsMeta = [];
  const fakeReact = {
    createElement: (type, props, ...children) => ({ type, props: { ...(props || {}), children: children.flat(Infinity) } }),
    useState(initial) {
      const i = index++;
      if (!(i in states)) states[i] = typeof initial === 'function' ? initial() : initial;
      const setState = (next) => { states[i] = typeof next === 'function' ? next(states[i]) : next; };
      return [states[i], setState];
    },
    useEffect(fn, deps) {
      const i = index++;
      pendingEffects.push({ fn, deps, slot: i });
    },
    useCallback(fn, deps) {
      const i = index++;
      const prev = states[i];
      if (prev && Array.isArray(prev.deps) && Array.isArray(deps) && deps.length === prev.deps.length && deps.every((d, k) => Object.is(d, prev.deps[k]))) return prev.value;
      states[i] = { value: fn, deps: deps || [] };
      return fn;
    }
  };
  return {
    fakeReact,
    reset() { index = 0; pendingEffects = []; },
    runEffects() {
      const list = pendingEffects;
      pendingEffects = [];
      for (const ef of list) {
        const prev = effectsMeta[ef.slot];
        const same = prev && Array.isArray(ef.deps) && prev.deps && ef.deps.length === prev.deps.length && ef.deps.every((d, k) => Object.is(d, prev.deps[k]));
        if (same) continue;
        if (prev && typeof prev.cleanup === 'function') { try { prev.cleanup(); } catch {} }
        const cleanup = ef.fn();
        effectsMeta[ef.slot] = { deps: ef.deps, cleanup: typeof cleanup === 'function' ? cleanup : null };
      }
    },
    unmount() { for (const m of effectsMeta) if (m && typeof m.cleanup === 'function') { try { m.cleanup(); } catch {} } }
  };
}

function loadClient(fetchImpl) {
  let modExports = null;
  const reactApi = makeHookReact();
  const sandbox = {
    window: { __ModuleLoader__: { load(entry) { modExports = entry.factory(() => reactApi.fakeReact); } } },
    console: { warn() {}, error() {}, log() {} },
    URL, Date, JSON, String, Number, Array, Object, Boolean, Promise, Math, setTimeout, clearTimeout, setInterval, clearInterval,
    fetch: fetchImpl
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'lib/client.js'), 'utf8'), sandbox, { filename: 'client.js' });
  const slotsRegistered = [];
  const ctx = {
    effect(fn) { fn(); },
    locale: { register() {}, bind() { return (k) => k; } },
    slots: {
      inject(name, factoryFn) { return factoryFn(); },
      register(desc, comp) { slotsRegistered.push({ name: desc.name, desc, comp }); return () => {}; }
    }
  };
  modExports.apply(ctx);
  function resolveTree(node) {
    if (node === null || node === undefined || typeof node !== 'object') return node;
    if (Array.isArray(node)) return node.map(resolveTree);
    if (typeof node.type === 'function') return resolveTree(node.type(node.props));
    return { type: node.type, props: { ...node.props, children: resolveTree(node.props && node.props.children) } };
  }
  async function renderComponent(comp, props) {
    let tree = null;
    for (let i = 0; i < 8; i++) {
      reactApi.reset();
      tree = resolveTree(comp(props));
      reactApi.runEffects();
      await new Promise((r) => setTimeout(r, 5));
    }
    reactApi.reset();
    tree = resolveTree(comp(props));
    reactApi.runEffects();
    return tree;
  }
  return { slotsRegistered, renderComponent, unmount: () => reactApi.unmount() };
}

function textOf(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join(' ');
  return textOf(node.props && node.props.children);
}

function walk(node, out = []) {
  if (node === null || node === undefined || typeof node !== 'object') return out;
  if (Array.isArray(node)) { for (const c of node) walk(c, out); return out; }
  out.push(node);
  walk(node.props && node.props.children, out);
  return out;
}

test('Memory Sync card renders in Settings and right sidebar and triggers sync/preview routes', async () => {
  const posts = [];
  const h = loadClient(async (url, opts) => {
    const u = String(url);
    if (opts && opts.method === 'POST') {
      posts.push({ url: u, body: JSON.parse(opts.body) });
      if (u.endsWith('/memory/sync')) {
        return { ok: true, json: async () => ({ ok: true, direction: 'kimi-to-dsh', steps: [{ kind: 'kimi-to-dsh', stats: { addedItems: 5, blockItems: 5 } }], previewLines: ['- Ada'] }) };
      }
      return { ok: true, json: async () => SETTINGS_PAYLOAD };
    }
    if (u.includes('/memory/status')) return { ok: true, json: async () => MEM_STATUS };
    if (u.includes('/settings')) return { ok: true, json: async () => SETTINGS_PAYLOAD };
    return { ok: true, json: async () => USAGE_PAYLOAD };
  });
  try {
    const settingsSlot = h.slotsRegistered.find((s) => s.name === 'settings.section');
    assert.ok(settingsSlot, 'settings slot present');
    const settingsTree = await h.renderComponent(settingsSlot.comp, {});
    assert.ok(textOf(settingsTree).includes('Memory sync (Kimi ↔ DeepSeek)'), 'memory card title rendered in settings');
    assert.ok(textOf(settingsTree).includes('320/6000'), 'kimi profile chars rendered');

    const memCard = walk(settingsTree).find((n) => n.props && n.props['data-kimi-memory-card'] === '1');
    assert.ok(memCard, 'data-kimi-memory-card present');
    const buttons = walk(memCard).filter((n) => n.type === 'button' && typeof n.props.onClick === 'function');
    const previewBtn = buttons.find((b) => textOf(b).includes('Preview'));
    assert.ok(previewBtn, 'preview button found');
    await previewBtn.props.onClick();
    await new Promise((r) => setTimeout(r, 15));
    assert.ok(posts.some((p) => p.url.includes('/memory/sync') && p.body.dryRun === true && p.body.direction === 'kimi-to-dsh'));

    const sideSlot = h.slotsRegistered.find((s) => s.name === 'sidebar.right.pane.tab');
    const sideTree = await h.renderComponent(sideSlot.comp, { t: undefined });
    assert.ok(textOf(sideTree).includes('Memory sync (Kimi ↔ DeepSeek)'), 'memory section rendered in right sidebar panel');
    assert.ok(walk(sideTree).some((n) => n.props && n.props['data-panel-section'] === 'memory-sync'), 'memory panel section key present');
  } finally {
    h.unmount();
  }
});
