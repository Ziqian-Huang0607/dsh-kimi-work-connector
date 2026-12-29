import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const FIXTURE = {
  ok: true,
  usage: {
    today: { turns: 4, totalTokens: 12300, inputTotal: 10000, output: 2300 },
    last7d: { turns: 20, totalTokens: 80000 },
    last30d: { turns: 50, totalTokens: 210000 },
    allTime: { turns: 90, totalTokens: 450000 },
    byModel: { 'k3-agent': { totalTokens: 300000 }, 'k2.5-turbo': { totalTokens: 150000 } },
    budgets: { dailyTokenBudget: 100000, swarmTokenBudget: 0, dailyBudgetUsedRatio: 0.123 }
  },
  credits: {
    ok: true,
    fromCache: false,
    fetchedAt: '2026-12-28T14:00:00.000Z',
    plan: {
      title: 'Allegro',
      membershipLevel: 'LEVEL_INTERMEDIATE',
      status: 'SUBSCRIPTION_STATUS_ACTIVE',
      subscribed: true,
      active: true,
      currentStartTime: '2026-12-01T00:00:00Z',
      currentEndTime: '2027-01-01T00:00:00Z',
      nextBillingTime: '2027-01-01T00:00:00Z',
      priceCents: 4900,
      currency: 'CNY'
    },
    credit: { unit: 'credit', remainingRatio: 0.68, remainingPercent: 68, usedRatio: 0.32, usedPercent: 32, kimiCodeUsedRatio: 0.25, expireTime: '2027-01-01T00:00:00Z' },
    rateLimit5h: { enabled: true, resetTime: '2026-12-28T18:00:00Z' },
    walletSummary: { currency: 'CNY', moneyLeftYuan: '12.34', monthlyUsedYuan: '20.00', monthlyChargeLimitYuan: '100.00' },
    commercialLimits: { concurrent: 5, secretToken: 'should-not-render', label: 'pro-tier' },
    deepseek: { configured: true, ok: true, isAvailable: true, balances: [{ currency: 'CNY', totalBalance: '88.50', grantedBalance: '10.00', toppedUpBalance: '78.50' }] }
  },
  status: {
    connected: true,
    connecting: false,
    endpoint: { url: 'ws://127.0.0.1:50518/control', pid: 12345, agentId: 'main', source: 'lock' },
    protocolVersion: 3,
    models: ['k3-agent', 'k2.5-turbo'],
    modelCount: 2,
    activeTurns: 1,
    mappedSessions: 4,
    lastError: null
  },
  activeSwarms: [{ runId: 'swarm-live-1', mode: 'debate', status: 'running', agents: [{ id: 'a' }, { id: 'b' }] }]
};

function makeHookReact() {
  let states = [];
  let index = 0;
  let pendingEffects = [];
  let effectsMeta = [];
  const fakeReact = {
    createElement: (type, props, ...children) => ({ type, props: { ...(props || {}), children: children.flat(Infinity) } }),
    useState(initial) {
      const i = index++;
      if (!(i in states)) states[i] = typeof initial === 'function' ? initial() : initial;
      const setState = (next) => {
        states[i] = typeof next === 'function' ? next(states[i]) : next;
      };
      return [states[i], setState];
    },
    useEffect(fn, deps) {
      const i = index++;
      pendingEffects.push({ fn, deps, slot: i });
    },
    useCallback(fn, deps) {
      const i = index++;
      const prev = states[i];
      if (prev && Array.isArray(deps) && deps.length === prev.deps.length && deps.every((d, k) => Object.is(d, prev.deps[k]))) {
        return prev.value;
      }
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
    unmount() {
      for (const m of effectsMeta) if (m && typeof m.cleanup === 'function') { try { m.cleanup(); } catch {} }
      effectsMeta = [];
      states = [];
      index = 0;
      pendingEffects = [];
    }
  };
}

function loadClient({ fetchImpl, withCtxInject = true }) {
  let modExports = null;
  const sandbox = {
    window: { __ModuleLoader__: { load(entry) { modExports = entry.factory(() => reactApi.fakeReact); } } },
    console: { warn() {}, error() {}, log() {} },
    URL, Date, JSON, String, Number, Array, Object, Boolean, Promise, Math, Number, isFinite, Object,
    setTimeout, clearTimeout, setInterval, clearInterval,
    fetch: fetchImpl
  };
  const reactApi = makeHookReact();
  vm.runInNewContext(fs.readFileSync(path.join(root, 'lib/client.js'), 'utf8'), sandbox, { filename: 'client.js' });

  const slotsRegistered = [];
  const tabRegistrations = [];
  const openedTabs = [];
  const disposedTabs = [];
  const intervals = new Set();
  // Intercept setInterval to track leaks cleanly per test
  sandbox.setInterval = (fn, ms) => { const id = setInterval(fn, ms); intervals.add(id); return id; };
  sandbox.clearInterval = (id) => { intervals.delete(id); clearInterval(id); };

  const ctx = {
    effect(fn) { fn(); },
    locale: { register() {}, bind() { return (k) => ({ signedIn: 'Signed in', connected: 'Connected', today: 'Today', remaining: 'remaining' }[k] || k); } },
    slots: {
      inject(name, factoryFn) { return factoryFn(); },
      register(desc, comp) { slotsRegistered.push({ name: desc.name, desc, comp }); return () => {}; }
    }
  };
  if (withCtxInject) {
    ctx.inject = (deps, fn) => {
      const cleanup = fn({
        sidebarRight: { openTab(kind) { openedTabs.push(kind); return true; } },
        sidebarRightTabs: {
          register(reg) {
            tabRegistrations.push(reg);
            return () => { disposedTabs.push(reg.id); };
          }
        }
      });
      return { dispose() { if (typeof cleanup === 'function') cleanup(); } };
    };
  }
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

  return {
    modExports, slotsRegistered, tabRegistrations, openedTabs, disposedTabs,
    renderComponent,
    unmount() { reactApi.unmount(); for (const id of intervals) clearInterval(id); intervals.clear(); }
  };
}

function textOf(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join(' ');
  return textOf(node.props && node.props.children);
}

function walk(node, visit, out = []) {
  if (node === null || node === undefined || typeof node !== 'object') return out;
  if (Array.isArray(node)) { for (const c of node) walk(c, visit, out); return out; }
  out.push(node);
  if (typeof visit === 'function') visit(node);
  walk(node.props && node.props.children, visit, out);
  return out;
}

test('v0.5.0 usage bars and right sidebar panel register cleanly and render live billing/usage/status data', async () => {
  const urls = [];
  const h = loadClient({
    fetchImpl: async (url) => {
      urls.push(String(url));
      return { ok: true, json: async () => FIXTURE };
    }
  });
  try {
    const slotNames = h.slotsRegistered.map((s) => s.name);
    assert.ok(slotNames.includes('sidebar.footer.action'), 'footer action slot registered');
    assert.ok(slotNames.includes('conversation.composer.dock'), 'composer dock slot registered');
    assert.ok(slotNames.includes('sidebar.right.pane.tab'), 'right sidebar tab body slot registered');
    assert.ok(slotNames.includes('sidebar.right.pane.tab.title'), 'right sidebar tab title slot registered');
    assert.ok(slotNames.includes('settings.section'), 'settings card preserved');
    assert.ok(slotNames.includes('tool.call.toolview'), 'swarm tool card preserved');

    assert.equal(h.tabRegistrations.length, 1);
    const tabReg = h.tabRegistrations[0];
    assert.equal(tabReg.id, 'kimi-work-usage');
    assert.equal(tabReg.kind, 'kimi-work-usage');
    assert.equal(typeof tabReg.guide[0].icon, 'function');
    assert.equal(typeof tabReg.guide[0].title(), 'string');
    assert.equal(typeof tabReg.guide[0].description(), 'string');

    const findSlot = (name) => h.slotsRegistered.find((s) => s.name === name);

    // Wide footer bar
    const footerWideDesc = findSlot('sidebar.footer.action').desc;
    const footerWideComp = findSlot('sidebar.footer.action').comp;
    const footerWideTree = await h.renderComponent(footerWideComp, { ...footerWideDesc.inject(), wide: true });
    assert.ok(textOf(footerWideTree).includes('Kimi 68%'));

    // Click footer bar -> opens right sidebar tab via sidebarRight.openTab
    const footerButtons = walk(footerWideTree, () => {}).filter((n) => typeof n.type === 'string' && n.type === 'button' && typeof n.props.onClick === 'function');
    assert.equal(footerButtons.length, 1);
    footerButtons[0].props.onClick();
    assert.deepEqual(h.openedTabs, ['kimi-work-usage']);

    // Narrow footer bar
    const footerNarrowTree = await h.renderComponent(footerWideComp, { ...footerWideDesc.inject(), wide: false });
    const narrowBtns = walk(footerNarrowTree, () => {}).filter((n) => n.props['data-kimi-usage-footer'] === 'narrow');
    assert.equal(narrowBtns.length, 1);
    narrowBtns[0].props.onClick();
    assert.deepEqual(h.openedTabs, ['kimi-work-usage', 'kimi-work-usage']);

    // Composer dock pill
    const composerDesc = findSlot('conversation.composer.dock').desc;
    const composerTree = await h.renderComponent(findSlot('conversation.composer.dock').comp, { ...composerDesc.inject() });
    const composerText = textOf(composerTree);
    assert.ok(composerText.includes('Kimi 68%'));
    const composerBtn = walk(composerTree, () => {}).find((n) => n.props['data-kimi-usage-composer'] === '1');
    assert.equal(composerBtn.props.style.whiteSpace, 'nowrap');
    assert.equal(composerBtn.props.style.flexShrink, 0);
    assert.ok(composerBtn.props.title.includes('12.3k'));
    const composerBtns = walk(composerTree, () => {}).filter((n) => typeof n.type === 'string' && n.type === 'button');
    composerBtns[0].props.onClick();
    assert.equal(h.openedTabs.length, 3);

    // Right sidebar Usage panel
    const panelSlot = findSlot('sidebar.right.pane.tab');
    const panelTree = await h.renderComponent(panelSlot.comp, { ...panelSlot.desc.inject() });
    const panelText = textOf(panelTree);
    for (const expected of ['Intermediate', 'Active', 'Allegro', '¥49.00', '¥12.34', '88.50', 'pro-tier', 'Signed in', 'ws://127.0.0.1:50518/control', 'k3-agent']) {
      assert.ok(panelText.includes(expected), `panel includes ${expected}`);
    }
    assert.equal(panelText.includes('should-not-render'), false, 'sensitive commercial keys filtered');
    assert.equal(/NaN|undefined/.test(panelText), false, 'no NaN or undefined rendered');

    // Sections and bars clamped to [0, 1]
    const sections = walk(panelTree, () => {}).filter((n) => n.props['data-panel-section']).map((n) => n.props['data-panel-section']);
    assert.deepEqual(sections, ['bars', 'billing', 'account', 'tokens', 'memory-sync']);
    const tracks = walk(panelTree, () => {}).filter((n) => n.props['data-usage-track']);
    assert.ok(tracks.length >= 7, 'multiple usage bars rendered');
    for (const track of tracks) {
      const r = Number(track.props['data-ratio']);
      assert.ok(r >= 0 && r <= 1, `ratio clamped: ${r}`);
    }
    const planTrack = tracks.find((t) => t.props['data-usage-track'] === 'plan-credit');
    assert.equal(planTrack.props['data-ratio'], '0.6800');

    assert.ok(urls.some((u) => u.includes('/plugins/dsh-kimi-work-connector/api/usage')));
  } finally {
    h.unmount();
  }
});

test('v0.5.0 client degrades gracefully when optional sidebar services or document are absent', async () => {
  const h = loadClient({
    withCtxInject: false,
    fetchImpl: async () => { throw new Error('offline'); }
  });
  try {
    assert.ok(h.slotsRegistered.some((s) => s.name === 'sidebar.right.pane.tab'));
    assert.equal(h.tabRegistrations.length, 0);
    // Panel still renders with null data without throwing
    const panelSlot = h.slotsRegistered.find((s) => s.name === 'sidebar.right.pane.tab');
    const tree = await h.renderComponent(panelSlot.comp, { ...panelSlot.desc.inject() });
    assert.ok(textOf(tree).length > 0);
  } finally {
    h.unmount();
  }
});
