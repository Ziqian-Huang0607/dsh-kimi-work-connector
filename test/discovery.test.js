import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { assertLoopbackWsUrl, discoverEndpoint, KimiDiscoveryError } from '../lib/discovery.js';

async function makeTempShare() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'kwc-disc-'));
  await fs.mkdir(path.join(root, 'agents', 'main'), { recursive: true });
  await fs.writeFile(path.join(root, 'config.json'), JSON.stringify({ agents: { default: 'main' } }));
  return root;
}

test('assertLoopbackWsUrl allows loopback ws and rejects non-loopback or non-ws URLs', () => {
  assert.equal(assertLoopbackWsUrl('ws://127.0.0.1:50518/control'), 'ws://127.0.0.1:50518/control');
  assert.equal(assertLoopbackWsUrl('ws://localhost:50518/control'), 'ws://localhost:50518/control');
  assert.throws(() => assertLoopbackWsUrl('http://127.0.0.1:50518/control'), KimiDiscoveryError);
  assert.throws(() => assertLoopbackWsUrl('ws://192.168.1.50:50518/control'), (err) => err.code === 'KIMI_NON_LOOPBACK');
  assert.throws(() => assertLoopbackWsUrl('ws://evil.example.com/control'), (err) => err.code === 'KIMI_NON_LOOPBACK');
  assert.throws(() => assertLoopbackWsUrl('ws://user:pass@127.0.0.1:1/control'), (err) => err.code === 'KIMI_BAD_ENDPOINT');
});

test('discoverEndpoint reads state-root.lock for default agent without leaking token on error', async () => {
  const root = await makeTempShare();
  const lock = {
    pid: process.pid,
    controlEndpoint: { url: 'ws://127.0.0.1:50518/control', host: '127.0.0.1', port: 50518, pid: process.pid, auth: { mode: 'loopback-dev-token', token: 'secret-token-123456' } }
  };
  await fs.writeFile(path.join(root, 'agents', 'main', 'state-root.lock'), JSON.stringify(lock));

  const found = await discoverEndpoint({ shareDir: root, checkPid: true });
  assert.equal(found.url, 'ws://127.0.0.1:50518/control');
  assert.equal(found.token, 'secret-token-123456');
  assert.equal(found.agentId, 'main');
  assert.equal(found.source, 'state-root.lock');

  // Non-loopback URL in lock file must be refused, never connected to.
  lock.controlEndpoint.url = 'ws://10.0.0.9:50518/control';
  await fs.writeFile(path.join(root, 'agents', 'main', 'state-root.lock'), JSON.stringify(lock));
  await assert.rejects(discoverEndpoint({ shareDir: root }), (err) => {
    assert.equal(err.message.includes('secret-token-123456'), false);
    return true;
  });
});

test('discoverEndpoint skips stale PIDs and falls back to runner.state.json or manual settings', async () => {
  const root = await makeTempShare();
  const deadPid = 999999;
  await fs.writeFile(
    path.join(root, 'agents', 'main', 'state-root.lock'),
    JSON.stringify({ controlEndpoint: { url: 'ws://127.0.0.1:1111/control', pid: deadPid, auth: { token: 'tok-stale-0001' } } })
  );
  await assert.rejects(discoverEndpoint({ shareDir: root }), (err) => {
    assert.equal(err.code, 'KIMI_NOT_RUNNING');
    assert.equal(err.message.includes('tok-stale-0001'), false);
    return true;
  });

  await fs.writeFile(
    path.join(root, 'agents', 'main', 'runner.state.json'),
    JSON.stringify({ controlEndpoint: { url: 'ws://127.0.0.1:2222/control', pid: process.pid, auth: { token: 'tok-runner-2222' } } })
  );
  const found = await discoverEndpoint({ shareDir: root });
  assert.equal(found.url, 'ws://127.0.0.1:2222/control');
  assert.equal(found.token, 'tok-runner-2222');

  const manual = await discoverEndpoint({ wsUrl: 'ws://127.0.0.1:3333/control', token: 'manual-tok-3333' });
  assert.equal(manual.source, 'manual');
  await assert.rejects(discoverEndpoint({ wsUrl: 'ws://example.com:3333/control', token: 'manual-tok-3333' }), /non-loopback/i);
});

test('discoverEndpoint accepts parent kimi-desktop folder layout and reports missing cleanly', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'kwc-share-'));
  const share = path.join(root, 'daimon-share', 'daimon');
  await fs.mkdir(path.join(share, 'agents', 'custom'), { recursive: true });
  await fs.writeFile(path.join(share, 'config.json'), JSON.stringify({ agents: { default: 'custom' } }));
  await fs.writeFile(
    path.join(share, 'agents', 'custom', 'state-root.lock'),
    JSON.stringify({ controlEndpoint: { url: 'ws://127.0.0.1:4444/control', pid: process.pid, auth: { token: 'tok-4444' } } })
  );
  const found = await discoverEndpoint({ shareDir: root });
  assert.equal(found.shareDir, share);
  assert.equal(found.agentId, 'custom');

  await assert.rejects(discoverEndpoint({ shareDir: path.join(root, 'does-not-exist') }), (err) => err.code === 'KIMI_NOT_FOUND');
});
