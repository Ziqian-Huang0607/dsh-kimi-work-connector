import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SettingsStore, sanitizeSettingsPatch, publicSettings, DEFAULT_SETTINGS } from '../lib/settings-store.js';

test('sanitizeSettingsPatch validates ranges, enums, and token update semantics', () => {
  const s1 = sanitizeSettingsPatch({ turnTimeoutMs: 100, thinkingLevel: 'extreme', token: 'secret-token-abc' });
  assert.equal(s1.turnTimeoutMs, 30000);
  assert.equal(s1.thinkingLevel, '');
  assert.equal(s1.token, 'secret-token-abc');

  const s2 = sanitizeSettingsPatch({ turnTimeoutMs: 99999999, thinkingLevel: 'high', token: '' }, s1);
  assert.equal(s2.turnTimeoutMs, 1800000);
  assert.equal(s2.thinkingLevel, 'high');
  assert.equal(s2.token, 'secret-token-abc'); // empty string keeps saved token

  const s3 = sanitizeSettingsPatch({ clearToken: true }, s2);
  assert.equal(s3.token, '');

  const pub = publicSettings(s1);
  assert.equal('token' in pub, false);
  assert.equal(pub.tokenConfigured, true);
});

test('SettingsStore persists settings with 0600 permissions and tracks session mappings', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kwc-store-'));
  const store = new SettingsStore({ dir });
  store.update({ model: 'k2d8-preview', token: 'tok-persist-me-123', continueConversations: false });

  const reloaded = new SettingsStore({ dir });
  assert.equal(reloaded.get().model, 'k2d8-preview');
  assert.equal(reloaded.get().token, 'tok-persist-me-123');
  assert.equal(reloaded.get().continueConversations, false);
  assert.equal(reloaded.public().tokenConfigured, true);
  assert.equal(JSON.stringify(reloaded.public()).includes('tok-persist-me-123'), false);

  const mode = fs.statSync(path.join(dir, 'settings.json')).mode & 0o777;
  assert.equal(mode, 0o600);

  store.setSessionConversation('dsh:1', 'agent:main:main:conversation:abc', '/tmp/ws');
  assert.equal(store.getSessionConversation('dsh:1'), 'agent:main:main:conversation:abc');
  assert.equal(store.getSessionConversation('dsh:other'), undefined);
  assert.equal(store.clearSessionConversation('dsh:1'), true);
  assert.equal(store.getSessionConversation('dsh:1'), undefined);

  fs.rmSync(dir, { recursive: true, force: true });
});

test('DEFAULT_SETTINGS has sensible defaults', () => {
  assert.equal(DEFAULT_SETTINGS.sessionKey, 'agent:main:main');
  assert.equal(DEFAULT_SETTINGS.continueConversations, true);
  assert.equal(DEFAULT_SETTINGS.llmToolMode, 'auto');
  assert.equal(sanitizeSettingsPatch({ llmToolMode: 'native' }).llmToolMode, 'native');
  assert.equal(sanitizeSettingsPatch({ llmToolMode: 'bogus' }).llmToolMode, 'auto');
});
