import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dshHomeDir } from './settings-store.js';

export const DSH_KIMI_BLOCK_START = '<!-- kimi-memory-sync:start -->';
export const DSH_KIMI_BLOCK_END = '<!-- kimi-memory-sync:end -->';
export const KIMI_SYNC_SECTION_ID = 'deepseek_sync';
export const KIMI_SYNC_SECTION_TITLE = 'DeepSeek Memory';
export const KIMI_SAVED_SECTION_ID = 'kimi_saved_notes';
export const KIMI_SAVED_SECTION_TITLE = 'Saved Memory Notes';
export const MEMORY_DIRECTIONS = ['kimi-to-dsh', 'dsh-to-kimi', 'both'];

const ABOUT_USER_KEY_ORDER = ['user_id', 'created', 'last_dream', 'last_avatar', 'chars', 'language', 'sections', 'tags'];
const DEFAULT_INJECT_CAP = 6000;
const DEFAULT_MAX_DEEPSEEK_SECTION_CHARS = 2400;
const DEFAULT_MAX_DSH_BLOCK_CHARS = 8000;
const MAX_DSH_AGENTS_BYTES = 60000;
const PLACEHOLDER_RE = /^[_*(]*\s*(no (entities|memories|notes|items)?|none|empty|nothing|tbd|placeholder)\b/i;

function safeRead(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return undefined;
  }
}

function atomicWrite(filePath, content, mode = 0o600) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, content, { encoding: 'utf8', mode });
  fs.chmodSync(tmp, mode);
  fs.renameSync(tmp, filePath);
}

export function stripObsidianComments(text) {
  return String(text || '').replace(/%%[\s\S]*?%%/g, '');
}

export function stripHtmlComments(text) {
  return String(text || '').replace(/<!--[\s\S]*?-->/g, '');
}

function unquoteScalar(raw) {
  const v = String(raw || '').trim();
  if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) {
    try {
      return JSON.parse(v);
    } catch {
      return v.slice(1, -1);
    }
  }
  if (v.length >= 2 && v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replace(/''/g, "'");
  return v;
}

function formatScalar(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'boolean') return String(value);
  const s = String(value ?? '');
  if (s === '' || /[:#\[\]{},&*!|>'"%@`]|^\s|\s$/.test(s) || /^(true|false|null|~|never|-|\d)/i.test(s)) {
    // Plain ISO dates and plain words like `never` are fine unquoted; numbers-as-strings quoted.
    if (/^\d{4}-\d{2}-\d{2}$/.test(s) || s === 'never') return s;
    return JSON.stringify(s);
  }
  return s;
}

export function parseFrontmatter(raw) {
  const text = String(raw || '');
  if (!text.startsWith('---\n') && !text.startsWith('---\r\n')) {
    return { props: {}, body: text };
  }
  const lines = text.split(/\r?\n/);
  let endIdx = -1;
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i].trim() === '---') {
      endIdx = i;
      break;
    }
  }
  if (endIdx === -1) return { props: {}, body: text };
  const props = {};
  let currentListKey = null;
  for (let i = 1; i < endIdx; i += 1) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const listMatch = line.match(/^\s+-\s+(.*)$/);
    if (listMatch && currentListKey) {
      if (!Array.isArray(props[currentListKey])) props[currentListKey] = [];
      props[currentListKey].push(unquoteScalar(listMatch[1]));
      continue;
    }
    const kv = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (kv) {
      const key = kv[1];
      const val = kv[2].trim();
      if (val === '') {
        props[key] = '';
        currentListKey = key;
      } else if (val.startsWith('[') && val.endsWith(']')) {
        props[key] = val.slice(1, -1).split(',').map((x) => unquoteScalar(x.trim())).filter(Boolean);
        currentListKey = null;
      } else {
        if (/^-?\d+(\.\d+)?$/.test(val)) props[key] = Number(val);
        else props[key] = unquoteScalar(val);
        currentListKey = null;
      }
    }
  }
  const body = lines.slice(endIdx + 1).join('\n');
  return { props, body };
}

export function serializeFrontmatter(props) {
  const keys = [];
  for (const k of ABOUT_USER_KEY_ORDER) if (k in props && props[k] !== undefined) keys.push(k);
  for (const k of Object.keys(props)) if (!keys.includes(k) && props[k] !== undefined) keys.push(k);
  const lines = ['---'];
  for (const key of keys) {
    const val = props[key];
    if (Array.isArray(val)) {
      if (val.length === 0) {
        lines.push(`${key}: []`);
      } else {
        lines.push(`${key}:`);
        for (const item of val) lines.push(`  - ${formatScalar(item)}`);
      }
    } else {
      lines.push(`${key}: ${formatScalar(val)}`);
    }
  }
  lines.push('---', '');
  return lines.join('\n');
}

export function normalizeItemKey(item) {
  return String(item || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function dedupeItems(items) {
  const seen = new Set();
  const out = [];
  for (const raw of items || []) {
    const s = String(raw || '').replace(/\s+/g, ' ').trim();
    if (s.length < 2 || s.length > 1200) continue;
    if (PLACEHOLDER_RE.test(s)) continue;
    const key = normalizeItemKey(s);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  return out;
}

/**
 * Extract memory bullet/prose items from a Markdown fragment (ignores headings,
 * HTML comments, and Obsidian %%...%% template hints).
 */
export function extractMemoryItems(markdown) {
  const clean = stripHtmlComments(stripObsidianComments(String(markdown || '').replace(/^\uFEFF/, '')));
  const withoutFm = parseFrontmatter(clean).body;
  const items = [];
  for (const line of withoutFm.split(/\r?\n/)) {
    if (!line.trim() || /^#{1,6}\s/.test(line.trim())) continue;
    if (PLACEHOLDER_RE.test(line.trim().replace(/^[-*+]\s+/, ''))) continue;
    const bullet = line.match(/^\s*(?:[-*+]|\d+\.)\s+(.+)$/);
    if (bullet) {
      items.push(bullet[1].trim());
    } else if (/^\s{2,}\S/.test(line) && items.length > 0) {
      items[items.length - 1] = `${items[items.length - 1]} ${line.trim()}`;
    } else {
      items.push(line.trim());
    }
  }
  return dedupeItems(items);
}

export function defaultKimiVaultDir(env = process.env, home = os.homedir()) {
  const base = env.KIMI_DAIMON_SHARE_DIR || path.join(home, 'Library', 'Application Support', 'kimi-desktop', 'daimon-share');
  return path.join(base, 'daimon', 'agents', 'main', 'memory', 'vault');
}

export function resolveKimiVaultDir(settings = {}, options = {}) {
  if (options.vaultDir) return path.resolve(options.vaultDir);
  if (settings.kimiVaultDir && String(settings.kimiVaultDir).trim()) return path.resolve(String(settings.kimiVaultDir).trim());
  if (settings.shareDir && String(settings.shareDir).trim()) {
    const share = path.resolve(settings.shareDir);
    const agentId = String(settings.agentId || 'main').trim() || 'main';
    const candidates = [
      path.join(share, 'daimon', 'agents', agentId, 'memory', 'vault'),
      path.join(share, 'agents', agentId, 'memory', 'vault')
    ];
    for (const c of candidates) {
      if (fs.existsSync(path.join(c, 'sections.yaml'))) return c;
    }
  }
  return defaultKimiVaultDir(options.env, options.home);
}

export function dshAgentsFilePath(env = process.env, home = os.homedir()) {
  return path.join(dshHomeDir(env, home), 'AGENTS.md');
}

export function parseVaultConfig(yamlText) {
  const text = String(yamlText || '');
  const capMatch = text.match(/^\s*inject_char_cap:\s*(\d+)/m);
  const cap = capMatch ? Number(capMatch[1]) : DEFAULT_INJECT_CAP;
  const stripMatch = text.match(/^\s*strip_comments_on_assemble:\s*(true|false)/m);
  const stripComments = stripMatch ? stripMatch[1] === 'true' : true;
  const listMatch = text.match(/^sections:\s*\r?\n((?:[ \t]+-[ \t]+[^\r\n]+\r?\n?)+)/m);
  const order = [];
  if (listMatch) {
    for (const m of listMatch[1].matchAll(/^[ \t]+-[ \t]+([A-Za-z0-9_-]+)\s*$/gm)) {
      order.push(m[1]);
    }
  }
  return {
    cap: Number.isFinite(cap) && cap > 0 ? Math.floor(cap) : DEFAULT_INJECT_CAP,
    stripComments,
    sectionOrder: order.length ? order : ['personal_context', 'work_context', 'this_month', 'earlier_months', 'taste', 'memory_tips'],
    hasDeepseekSection: order.includes(KIMI_SYNC_SECTION_ID)
  };
}

export function ensureSectionInYaml(yamlText, sectionId = KIMI_SYNC_SECTION_ID) {
  const text = String(yamlText || '');
  const listRe = /(^sections:[ \t]*\r?\n(?:[ \t]+-[ \t]+[^\r\n]+\r?\n?)*)/m;
  const m = text.match(listRe);
  if (m) {
    const has = m[1].split(/\r?\n/).some((l) => l.replace(/^[ \t]+-[ \t]+/, '').trim() === sectionId);
    if (has) return text;
    const block = m[1].endsWith('\n') ? m[1] : `${m[1]}\n`;
    return text.replace(listRe, `${block}  - ${sectionId}\n`);
  }
  return `${text.replace(/\s+$/, '')}\n\nsections:\n  - ${sectionId}\n`;
}

function hasSectionContent(body) {
  return body.replace(/^#{1,6}\s.*$/gm, '').trim().length > 0;
}

/**
 * Read Kimi Work's local vault. `sourceItems` excludes the connector-managed
 * `deepseek_sync` section so DeepSeek-originated memories never loop back.
 */
export function readKimiMemory(vaultDir) {
  const yamlPath = path.join(vaultDir, 'sections.yaml');
  const yamlText = safeRead(yamlPath);
  if (yamlText === undefined) {
    return { available: false, vaultDir, error: `Kimi Work memory vault not found at ${vaultDir} (open Kimi.app once so its memory vault is initialized).` };
  }
  const config = parseVaultConfig(yamlText);
  const sectionsDir = path.join(vaultDir, 'sections');
  const knownIds = new Set(config.sectionOrder);
  let extraIds = [];
  try {
    extraIds = fs.readdirSync(sectionsDir)
      .filter((f) => f.endsWith('.md') && f !== 'README.md')
      .map((f) => f.slice(0, -3))
      .filter((id) => !knownIds.has(id))
      .sort();
  } catch {
    // sections dir missing is fine
  }
  const allIds = [...config.sectionOrder, ...extraIds];
  const sections = [];
  const sourceItems = [];
  let syncSectionItems = [];
  for (const id of allIds) {
    const raw = safeRead(path.join(sectionsDir, `${id}.md`));
    if (raw === undefined) continue;
    const body = parseFrontmatter(raw).body;
    const stripped = (config.stripComments ? stripObsidianComments(body) : body).trim();
    const items = extractMemoryItems(body);
    const headingMatch = body.trim().match(/^#{1,6}\s+(.+)$/m);
    sections.push({
      id,
      title: headingMatch ? headingMatch[1].trim() : id,
      body: stripped,
      hasContent: hasSectionContent(stripped),
      itemCount: items.length,
      isSyncSection: id === KIMI_SYNC_SECTION_ID
    });
    if (id === KIMI_SYNC_SECTION_ID) syncSectionItems = items;
    else sourceItems.push(...items);
  }
  const aboutRaw = safeRead(path.join(vaultDir, 'about_user.md'));
  const aboutBody = aboutRaw ? parseFrontmatter(aboutRaw).body.trim() : '';
  return {
    available: true,
    vaultDir,
    cap: config.cap,
    stripComments: config.stripComments,
    config,
    hasDeepseekSection: config.hasDeepseekSection,
    sections,
    sourceItems: dedupeItems(sourceItems),
    syncSectionItems,
    profileChars: aboutBody.length,
    lastModifiedMs: (() => {
      try {
        return fs.statSync(path.join(vaultDir, 'about_user.md')).mtimeMs;
      } catch {
        return null;
      }
    })()
  };
}

/**
 * Write DeepSeek-originated items into the managed `deepseek_sync` vault section
 * and reassemble `about_user.md` using Kimi Work's exact assembly rules.
 */
export function writeKimiDeepseekMemory(vaultDir, incomingItems, options = {}) {
  const k = readKimiMemory(vaultDir);
  if (!k.available) throw Object.assign(new Error(k.error), { statusCode: 400 });

  // 1. Merge into sync section (dedup, drop oldest overflow within budget).
  const mergedAll = dedupeItems([...k.syncSectionItems, ...incomingItems]);
  const otherBodyChars = k.sections
    .filter((s) => !s.isSyncSection && s.hasContent)
    .map((s) => s.body)
    .join('\n\n').length;
  const maxSectionChars = Number.isInteger(options.maxSectionChars) && options.maxSectionChars > 0
    ? options.maxSectionChars
    : DEFAULT_MAX_DEEPSEEK_SECTION_CHARS;
  const capBudget = k.cap - otherBodyChars - 80;
  const budget = Math.max(300, Math.min(maxSectionChars, capBudget));

  let items = mergedAll;
  let droppedCount = 0;
  const renderItems = (list) => list.map((i) => `- ${i}`).join('\n');
  while (items.length > 0 && renderItems(items).length > budget) {
    items = items.slice(1);
    droppedCount += 1;
  }
  while (items.length > 1 && renderItems(items).length > 0 && `## ${KIMI_SYNC_SECTION_TITLE}\n\n${renderItems(items)}`.length > k.cap - otherBodyChars - 20) {
    items = items.slice(1);
    droppedCount += 1;
  }

  // 2. Update sections.yaml (preserve all comments/other keys).
  const yamlPath = path.join(vaultDir, 'sections.yaml');
  const nextYaml = ensureSectionInYaml(safeRead(yamlPath), KIMI_SYNC_SECTION_ID);
  const nextConfig = parseVaultConfig(nextYaml);

  // 3. Reassemble about_user.md body in section order (exact native semantics).
  const orderedIds = nextConfig.sectionOrder;
  const parts = [];
  const presentIds = [];
  for (const id of orderedIds) {
    const body = id === KIMI_SYNC_SECTION_ID
      ? `## ${KIMI_SYNC_SECTION_TITLE}\n\n${renderItems(items)}`
      : (() => {
          const raw = safeRead(path.join(vaultDir, 'sections', `${id}.md`));
          if (raw === undefined) return '';
          const b = parseFrontmatter(raw).body;
          return (nextConfig.stripComments ? stripObsidianComments(b) : b).trim();
        })();
    if (body && hasSectionContent(body)) {
      parts.push(body);
      presentIds.push(id);
    }
  }
  const newProfileBody = parts.join('\n\n').trim();

  const aboutPath = path.join(vaultDir, 'about_user.md');
  const prevRaw = safeRead(aboutPath) || '';
  const prevProps = parseFrontmatter(prevRaw).props;
  const today = new Date().toISOString().slice(0, 10);
  const avatarPath = path.join(vaultDir, 'avatar.png');
  let avatarDate = prevProps.last_avatar || 'never';
  try {
    avatarDate = fs.statSync(avatarPath).mtime.toISOString().slice(0, 10);
  } catch {
    // keep previous last_avatar
  }
  const props = {
    ...prevProps,
    created: prevProps.created || today,
    last_dream: prevProps.last_dream || today,
    last_avatar: avatarDate,
    chars: newProfileBody.length,
    sections: presentIds,
    tags: Array.isArray(prevProps.tags) && prevProps.tags.length ? prevProps.tags : ['user-profile']
  };
  const nextAbout = `${serializeFrontmatter(props)}${newProfileBody ? `${newProfileBody}\n` : ''}`;

  const sectionPath = path.join(vaultDir, 'sections', `${KIMI_SYNC_SECTION_ID}.md`);
  const nextSectionText = items.length
    ? `## ${KIMI_SYNC_SECTION_TITLE}\n\n${renderItems(items)}\n`
    : `## ${KIMI_SYNC_SECTION_TITLE}\n`;

  return {
    backupFiles: [
      [yamlPath, nextYaml],
      [sectionPath, nextSectionText],
      [aboutPath, nextAbout]
    ],
    stats: {
      previousSyncItems: k.syncSectionItems.length,
      incomingItems: incomingItems.length,
      addedItems: Math.max(0, items.length - k.syncSectionItems.length),
      syncItems: items.length,
      droppedForCap: droppedCount,
      profileChars: newProfileBody.length,
      cap: k.cap,
      capExceeded: newProfileBody.length > k.cap,
      budgetChars: budget
    },
    previewLines: items.slice(-12).map((i) => `- ${i}`)
  };
}

function ensureSavedSectionBeforeSync(yamlText) {
  const withSaved = ensureSectionInYaml(yamlText, KIMI_SAVED_SECTION_ID);
  const syncRe = new RegExp(`^[ \\t]+- ${KIMI_SYNC_SECTION_ID}[ \\t]*\\r?\\n`, 'm');
  const m = withSaved.match(syncRe);
  if (!m || m.index === undefined) return withSaved;
  const withoutSync = withSaved.slice(0, m.index) + withSaved.slice(m.index + m[0].length);
  const listRe = /(^sections:[ \t]*\r?\n(?:[ \t]+-[ \t]+[^\r\n]+\r?\n?)*)/m;
  return withoutSync.replace(listRe, (block) => `${block}${block.endsWith('\n') ? '' : '\n'}  - ${KIMI_SYNC_SECTION_ID}\n`);
}

/**
 * Write direct facts intended for Kimi into a native Kimi SOURCE section
 * (`sections/kimi_saved_notes.md`, `## Saved Memory Notes`) rather than the
 * loop-excluded `deepseek_sync` section. Because it is a source section, Kimi
 * Work injects it through `about_user.md` AND Kimi -> DeepSeek sync includes it
 * (while DSH's synced-from-Kimi block stays excluded on the way back).
 */
export function writeKimiSavedNotes(vaultDir, facts, options = {}) {
  const k = readKimiMemory(vaultDir);
  if (!k.available) throw Object.assign(new Error(k.error), { statusCode: 400 });
  const cleanFacts = dedupeItems(facts);
  if (!cleanFacts.length) throw Object.assign(new Error('facts must be a non-empty array of strings.'), { statusCode: 400 });

  const sectionPath = path.join(vaultDir, 'sections', `${KIMI_SAVED_SECTION_ID}.md`);
  const existingItems = extractMemoryItems(safeRead(sectionPath) || '');
  const mergedAll = dedupeItems([...existingItems, ...cleanFacts]);
  const addedItems = Math.max(0, mergedAll.length - existingItems.length);

  const otherBodyChars = k.sections
    .filter((s) => s.id !== KIMI_SAVED_SECTION_ID && s.hasContent)
    .map((s) => s.body)
    .join('\n\n').length;
  const maxSectionChars = Number.isInteger(options.maxSectionChars) && options.maxSectionChars > 0
    ? options.maxSectionChars
    : DEFAULT_MAX_DEEPSEEK_SECTION_CHARS;
  const budget = Math.max(300, Math.min(maxSectionChars, k.cap - otherBodyChars - 80));

  let items = mergedAll;
  let droppedCount = 0;
  const renderItems = (list) => list.map((i) => `- ${i}`).join('\n');
  while (items.length > 1 && renderItems(items).length > budget) {
    items = items.slice(1);
    droppedCount += 1;
  }

  const yamlPath = path.join(vaultDir, 'sections.yaml');
  const nextYaml = ensureSavedSectionBeforeSync(safeRead(yamlPath));
  const nextConfig = parseVaultConfig(nextYaml);

  const parts = [];
  const presentIds = [];
  for (const id of nextConfig.sectionOrder) {
    const body = id === KIMI_SAVED_SECTION_ID
      ? (items.length ? `## ${KIMI_SAVED_SECTION_TITLE}\n\n${renderItems(items)}` : '')
      : (() => {
          const raw = safeRead(path.join(vaultDir, 'sections', `${id}.md`));
          if (raw === undefined) return '';
          const b = parseFrontmatter(raw).body;
          return (nextConfig.stripComments ? stripObsidianComments(b) : b).trim();
        })();
    if (body && hasSectionContent(body)) {
      parts.push(body);
      presentIds.push(id);
    }
  }
  const newProfileBody = parts.join('\n\n').trim();

  const aboutPath = path.join(vaultDir, 'about_user.md');
  const prevRaw = safeRead(aboutPath) || '';
  const prevProps = parseFrontmatter(prevRaw).props;
  const today = new Date().toISOString().slice(0, 10);
  let avatarDate = prevProps.last_avatar || 'never';
  try {
    avatarDate = fs.statSync(path.join(vaultDir, 'avatar.png')).mtime.toISOString().slice(0, 10);
  } catch {
    // keep previous last_avatar
  }
  const props = {
    ...prevProps,
    created: prevProps.created || today,
    last_dream: prevProps.last_dream || today,
    last_avatar: avatarDate,
    chars: newProfileBody.length,
    sections: presentIds,
    tags: Array.isArray(prevProps.tags) && prevProps.tags.length ? prevProps.tags : ['user-profile']
  };
  const nextAbout = `${serializeFrontmatter(props)}${newProfileBody ? `${newProfileBody}\n` : ''}`;
  const nextSectionText = items.length
    ? `## ${KIMI_SAVED_SECTION_TITLE}\n\n${renderItems(items)}\n`
    : `## ${KIMI_SAVED_SECTION_TITLE}\n`;

  return {
    sectionPath,
    backupFiles: [
      [yamlPath, nextYaml],
      [sectionPath, nextSectionText],
      [aboutPath, nextAbout]
    ],
    stats: {
      previousSavedItems: existingItems.length,
      incomingItems: cleanFacts.length,
      addedItems,
      savedItems: items.length,
      droppedForCap: droppedCount,
      profileChars: newProfileBody.length,
      cap: k.cap,
      budgetChars: budget
    }
  };
}

function extractDshBlock(rawText) {
  const text = String(rawText || '');
  const start = text.indexOf(DSH_KIMI_BLOCK_START);
  if (start === -1) return { outside: text, inside: '' };
  const endMarker = text.indexOf(DSH_KIMI_BLOCK_END, start + DSH_KIMI_BLOCK_START.length);
  if (endMarker === -1) {
    return { outside: text.slice(0, start), inside: text.slice(start + DSH_KIMI_BLOCK_START.length) };
  }
  const afterEnd = endMarker + DSH_KIMI_BLOCK_END.length;
  return {
    outside: `${text.slice(0, start)}${text.slice(afterEnd).replace(/^\r?\n/, '')}`,
    inside: text.slice(start + DSH_KIMI_BLOCK_START.length, endMarker)
  };
}

export function readDshMemory(agentsFile) {
  const raw = safeRead(agentsFile);
  const text = raw || '';
  const { outside, inside } = extractDshBlock(text);
  return {
    path: agentsFile,
    exists: raw !== undefined,
    chars: text.length,
    sourceItems: extractMemoryItems(outside),
    syncBlockItems: extractMemoryItems(inside),
    syncBlockPresent: text.includes(DSH_KIMI_BLOCK_START)
  };
}

export function writeDshKimiBlock(agentsFile, incomingItems, options = {}) {
  const raw = safeRead(agentsFile) || '';
  const d = readDshMemory(agentsFile);
  const outsideItems = new Set(d.sourceItems.map(normalizeItemKey));
  const merged = dedupeItems([...d.syncBlockItems, ...incomingItems])
    .filter((item) => !outsideItems.has(normalizeItemKey(item)));

  const maxBlockChars = Number.isInteger(options.maxBlockChars) && options.maxBlockChars > 0
    ? options.maxBlockChars
    : DEFAULT_MAX_DSH_BLOCK_CHARS;
  let items = merged;
  const renderItems = (list) => list.map((i) => `- ${i}`).join('\n');
  while (items.length > 0 && renderItems(items).length > maxBlockChars) items = items.slice(1);

  // Also keep entire AGENTS.md comfortably under DSH's 64KB instruction budget.
  const maxAgentsChars = Number.isInteger(options.maxAgentsChars) && options.maxAgentsChars > 0
    ? options.maxAgentsChars
    : MAX_DSH_AGENTS_BYTES;
  const { outside } = extractDshBlock(raw);
  const buildBlock = (list) => [
    DSH_KIMI_BLOCK_START,
    '## Synced from Kimi Work Memory',
    '',
    renderItems(list),
    DSH_KIMI_BLOCK_END
  ].join('\n');
  while (items.length > 0 && outside.trim().length + buildBlock(items).length + 2 > maxAgentsChars) {
    items = items.slice(1);
  }

  const block = items.length
    ? buildBlock(items)
    : `${DSH_KIMI_BLOCK_START}\n<!-- synced from Kimi Work Memory: empty -->\n${DSH_KIMI_BLOCK_END}`;
  const trimmedOutside = outside.replace(/\s+$/, '');
  const nextText = trimmedOutside ? `${trimmedOutside}\n\n${block}\n` : `${block}\n`;

  return {
    nextText,
    stats: {
      previousBlockItems: d.syncBlockItems.length,
      sourceItemsAvailable: d.sourceItems.length,
      blockItems: items.length,
      addedItems: items.length - Math.min(d.syncBlockItems.length, items.length),
      agentsMdChars: nextText.length,
      agentsMdExisted: Boolean(raw)
    },
    previewLines: items.slice(-12).map((i) => `- ${i}`)
  };
}

export function appendDshMemoryNotes(agentsFile, facts) {
  const cleanFacts = dedupeItems(facts);
  if (!cleanFacts.length) return { nextText: safeRead(agentsFile) || '', added: 0 };
  const raw = safeRead(agentsFile) || '';
  const existingKeys = new Set(extractMemoryItems(raw).map(normalizeItemKey));
  const fresh = cleanFacts.filter((f) => !existingKeys.has(normalizeItemKey(f)));
  if (!fresh.length) return { nextText: raw, added: 0 };
  const bulletBlock = fresh.map((f) => `- ${f}`).join('\n');
  const headingRe = /^## Memory Notes[ \t]*$/m;
  let nextText;
  if (headingRe.test(raw)) {
    nextText = raw.replace(headingRe, (m) => `${m}\n${bulletBlock}`);
  } else {
    nextText = `${raw.replace(/\s+$/, '')}${raw.trim() ? '\n\n' : ''}## Memory Notes\n\n${bulletBlock}\n`;
  }
  return { nextText, added: fresh.length };
}

export class MemorySyncManager {
  constructor(options = {}) {
    this.store = options.store;
    this.env = options.env || process.env;
    this.home = options.home || os.homedir();
    this.backupRoot = options.backupRoot || (this.store?.dir ? path.join(this.store.dir, 'memory-backups') : null);
    this.stateFile = this.store?.dir ? path.join(this.store.dir, 'memory-sync-state.json') : null;
    this.state = this._loadState();
    this.timer = null;
    this.lastError = null;
  }

  _loadState() {
    if (!this.stateFile) return { lastSync: null, history: [] };
    try {
      const parsed = JSON.parse(fs.readFileSync(this.stateFile, 'utf8'));
      return parsed && typeof parsed === 'object' ? { lastSync: parsed.lastSync || null, history: Array.isArray(parsed.history) ? parsed.history.slice(0, 20) : [] } : { lastSync: null, history: [] };
    } catch {
      return { lastSync: null, history: [] };
    }
  }

  _saveState() {
    if (!this.stateFile) return;
    try {
      atomicWrite(this.stateFile, `${JSON.stringify(this.state, null, 2)}\n`);
    } catch {
      // state persistence is best-effort
    }
  }

  _settings() {
    return this.store?.get ? this.store.get() : {};
  }

  vaultDir() {
    return resolveKimiVaultDir(this._settings(), { env: this.env, home: this.home });
  }

  agentsFile() {
    return dshAgentsFilePath(this.env, this.home);
  }

  _backup(filesToWrite) {
    if (!this.backupRoot) return null;
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const dir = path.join(this.backupRoot, stamp);
    let copied = 0;
    for (const [filePath, content] of filesToWrite) {
      if (typeof content !== 'string') continue;
      const existing = safeRead(filePath);
      if (existing === undefined) continue;
      if (existing === content) continue;
      const rel = path.basename(filePath) === 'AGENTS.md' ? 'DSH.AGENTS.md' : path.join('vault', path.basename(path.dirname(filePath)) === 'sections' ? `sections-${path.basename(filePath)}` : path.basename(filePath));
      const dest = path.join(dir, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });
      fs.writeFileSync(dest, existing, { encoding: 'utf8', mode: 0o600 });
      copied += 1;
    }
    // Prune old backup folders beyond 20.
    try {
      const entries = fs.readdirSync(this.backupRoot).sort();
      for (const old of entries.slice(0, Math.max(0, entries.length - 20))) {
        fs.rmSync(path.join(this.backupRoot, old), { recursive: true, force: true });
      }
    } catch {
      // ignore prune errors
    }
    return copied > 0 ? dir : null;
  }

  _applyWrites(filesToWrite) {
    const dirty = filesToWrite.filter(([p, content]) => safeRead(p) !== content);
    const backupDir = dirty.length ? this._backup(dirty) : null;
    for (const [p, content] of dirty) atomicWrite(p, content);
    return backupDir;
  }

  _planKimiToDsh(options = {}) {
    const k = readKimiMemory(this.vaultDir());
    if (!k.available) throw Object.assign(new Error(k.error), { statusCode: 400 });
    const res = writeDshKimiBlock(this.agentsFile(), k.sourceItems, { maxBlockChars: options.maxDshBlockChars });
    return {
      kind: 'kimi-to-dsh',
      targetFile: this.agentsFile(),
      sourceSummary: { sections: k.sections.filter((s) => s.hasContent && !s.isSyncSection).length, sourceItems: k.sourceItems.length, profileChars: k.profileChars, cap: k.cap },
      files: [[this.agentsFile(), res.nextText]],
      stats: res.stats,
      previewLines: res.previewLines
    };
  }

  _planDshToKimi(options = {}) {
    const d = readDshMemory(this.agentsFile());
    const res = writeKimiDeepseekMemory(this.vaultDir(), d.sourceItems, { maxSectionChars: options.maxSectionChars });
    return {
      kind: 'dsh-to-kimi',
      targetFile: path.join(this.vaultDir(), 'sections', `${KIMI_SYNC_SECTION_ID}.md`),
      sourceSummary: { agentsFile: d.path, agentsMdChars: d.chars, sourceItems: d.sourceItems.length },
      files: res.backupFiles,
      stats: res.stats,
      previewLines: res.previewLines
    };
  }

  plan(direction, options = {}) {
    if (!MEMORY_DIRECTIONS.includes(direction)) {
      throw Object.assign(new Error(`direction must be one of ${MEMORY_DIRECTIONS.join(', ')}`), { statusCode: 400 });
    }
    const plans = [];
    if (direction === 'kimi-to-dsh' || direction === 'both') plans.push(this._planKimiToDsh(options));
    if (direction === 'dsh-to-kimi' || direction === 'both') plans.push(this._planDshToKimi(options));
    return plans;
  }

  preview(direction = 'kimi-to-dsh', options = {}) {
    const plans = this.plan(direction, options);
    return {
      ok: true,
      dryRun: true,
      direction,
      steps: plans.map((p) => ({
        kind: p.kind,
        targetFile: p.targetFile,
        sourceSummary: p.sourceSummary,
        stats: p.stats,
        previewLines: p.previewLines,
        wouldWriteFiles: p.files.map(([f]) => f)
      }))
    };
  }

  sync(direction = 'kimi-to-dsh', options = {}) {
    const plans = this.plan(direction, options);
    const allWrites = [];
    for (const p of plans) for (const fw of p.files) allWrites.push(fw);
    const backupDir = options.dryRun ? null : this._applyWrites(allWrites);
    const record = {
      at: new Date().toISOString(),
      direction,
      dryRun: Boolean(options.dryRun),
      steps: plans.map((p) => ({ kind: p.kind, targetFile: p.targetFile, sourceSummary: p.sourceSummary, stats: p.stats })),
      backupDir
    };
    if (!options.dryRun) {
      this.state.lastSync = record;
      this.state.history = [record, ...this.state.history].slice(0, 20);
      this._saveState();
      this.lastError = null;
    }
    return {
      ok: true,
      ...record,
      previewLines: plans.flatMap((p) => p.previewLines)
    };
  }

  remember(target, facts) {
    const list = dedupeItems(Array.isArray(facts) ? facts : []);
    if (!list.length) throw Object.assign(new Error('facts must be a non-empty array of strings.'), { statusCode: 400 });
    if (target === 'kimi') {
      const res = writeKimiSavedNotes(this.vaultDir(), list);
      const backupDir = this._applyWrites(res.backupFiles);
      const record = { at: new Date().toISOString(), direction: 'remember-in-kimi', dryRun: false, facts: list.length, added: res.stats.addedItems, backupDir };
      this.state.lastSync = record;
      this.state.history = [record, ...this.state.history].slice(0, 20);
      this._saveState();
      return { ok: true, target: 'kimi', facts: list.length, added: res.stats.addedItems, path: res.sectionPath, stats: res.stats, backupDir };
    }
    if (target === 'deepseek') {
      const file = this.agentsFile();
      const { nextText, added } = appendDshMemoryNotes(file, list);
      const backupDir = this._applyWrites([[file, nextText]]);
      const record = { at: new Date().toISOString(), direction: 'remember-in-deepseek', dryRun: false, facts: list.length, added, backupDir };
      this.state.lastSync = record;
      this.state.history = [record, ...this.state.history].slice(0, 20);
      this._saveState();
      return { ok: true, target: 'deepseek', facts: list.length, added, path: file, backupDir };
    }
    throw Object.assign(new Error('target must be kimi or deepseek.'), { statusCode: 400 });
  }

  getStatus() {
    const k = readKimiMemory(this.vaultDir());
    const d = readDshMemory(this.agentsFile());
    const s = this._settings();
    return {
      ok: true,
      kimi: k.available
        ? {
            available: true,
            vaultDir: k.vaultDir,
            cap: k.cap,
            profileChars: k.profileChars,
            hasDeepseekSection: k.hasDeepseekSection,
            sourceItemCount: k.sourceItems.length,
            syncItemCount: k.syncSectionItems.length,
            sections: k.sections.map((sec) => ({ id: sec.id, title: sec.title, itemCount: sec.itemCount, isSyncSection: sec.isSyncSection }))
          }
        : { available: false, vaultDir: k.vaultDir, error: k.error },
      deepseek: {
        path: d.path,
        exists: d.exists,
        chars: d.chars,
        sourceItemCount: d.sourceItems.length,
        syncBlockItemCount: d.syncBlockItems.length,
        syncBlockPresent: d.syncBlockPresent
      },
      autoSync: {
        enabled: Boolean(s.memoryAutoSync),
        intervalMinutes: Number(s.memoryAutoSyncMinutes) || 30,
        direction: s.memoryAutoSyncDirection || 'kimi-to-dsh'
      },
      lastSync: this.state.lastSync,
      lastError: this.lastError
    };
  }

  startAutoSync(onError) {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    const s = this._settings();
    if (!s.memoryAutoSync) return;
    const minutes = Math.min(1440, Math.max(5, Number(s.memoryAutoSyncMinutes) || 30));
    const direction = MEMORY_DIRECTIONS.includes(s.memoryAutoSyncDirection) ? s.memoryAutoSyncDirection : 'kimi-to-dsh';
    this.timer = setInterval(() => {
      try {
        this.sync(direction);
      } catch (err) {
        this.lastError = String(err?.message || err);
        if (typeof onError === 'function') onError(err);
      }
    }, minutes * 60 * 1000);
    if (typeof this.timer.unref === 'function') this.timer.unref();
  }

  dispose() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
