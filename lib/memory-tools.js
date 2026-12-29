export const MEMORY_SYNC_TOOL_NAME = 'kimi_memory_sync';

const ACTION_MAP = {
  sync_kimi_to_deepseek: { direction: 'kimi-to-dsh' },
  sync_deepseek_to_kimi: { direction: 'dsh-to-kimi' },
  sync_both: { direction: 'both' },
  preview_kimi_to_deepseek: { preview: 'kimi-to-dsh' },
  preview_deepseek_to_kimi: { preview: 'dsh-to-kimi' },
  preview_both: { preview: 'both' },
  status: { status: true }
};

export function renderMemorySyncMarkdown(value) {
  const v = value && typeof value === 'object' ? value : {};
  if (v.ok === false || v.error) return `Memory sync failed: ${v.error || 'unknown error'}`;
  const lines = [];
  if (v.status) {
    const st = v.status;
    lines.push('### Kimi ↔ DeepSeek memory status');
    lines.push(st.kimi?.available
      ? `- Kimi Work vault: \`${st.kimi.vaultDir}\` — profile ${st.kimi.profileChars}/${st.kimi.cap} chars, ${st.kimi.sourceItemCount} source memory items, ${st.kimi.syncItemCount} items in DeepSeek sync section`
      : `- Kimi Work vault: unavailable (${st.kimi?.error || 'not found'})`);
    lines.push(`- DeepSeek global memory: \`${st.deepseek?.path}\` — ${st.deepseek?.sourceItemCount ?? 0} local items, ${st.deepseek?.syncBlockItemCount ?? 0} items synced from Kimi`);
    if (st.lastSync) lines.push(`- Last sync: ${st.lastSync.at} (${st.lastSync.direction})`);
    return lines.join('\n');
  }
  if (v.target) {
    return `Saved ${v.facts} memory item(s) to ${v.target === 'kimi' ? `Kimi Work memory vault (\`${v.path || 'sections/kimi_saved_notes.md'}\`, section "## Saved Memory Notes")` : `DeepSeek global memory (\`${v.path}\`)`} (${v.added !== undefined ? v.added : (v.stats?.addedItems ?? 0)} new).`;
  }
  lines.push(`### ${v.dryRun ? 'Memory sync preview (no files changed)' : 'Memory sync completed'} — ${v.direction}`);
  for (const s of v.steps || []) {
    if (s.kind === 'kimi-to-dsh') {
      lines.push(`- **Kimi Work → DeepSeek** (\`${s.targetFile}\`): ${s.stats.blockItems} items in synced block (+${s.stats.addedItems} new). Source: ${s.sourceSummary.sourceItems} Kimi memory items across ${s.sourceSummary.sections} sections.`);
    } else {
      lines.push(`- **DeepSeek → Kimi Work** (\`${s.targetFile}\`): ${s.stats.syncItems} items in DeepSeek sync section (+${s.stats.addedItems} new), profile ${s.stats.profileChars}/${s.stats.cap} chars. Source: ${s.sourceSummary.sourceItems} DSH AGENTS.md items.`);
    }
    if (v.dryRun && Array.isArray(s.previewLines) && s.previewLines.length) {
      lines.push('  Sample items:');
      for (const l of s.previewLines.slice(-5)) lines.push(`  ${l}`);
    }
  }
  if (v.backupDir) lines.push(`- Backups of overwritten files saved to \`${v.backupDir}\``);
  return lines.join('\n');
}

export function createMemorySyncTool(deps) {
  return {
    name: MEMORY_SYNC_TOOL_NAME,
    description:
      'Sync user memory bidirectionally between Kimi Work (Kimi.app local memory vault, sections/deepseek_sync.md + assembled about_user.md profile) and DeepSeek Harness (global user instructions/memory file ~/.dsh/AGENTS.md). ' +
      'Loop-safe: each side writes only its own managed block/section and never re-imports what came from the other side. ' +
      'Actions: sync_kimi_to_deepseek (copy Kimi user memory into DeepSeek AGENTS.md managed block), sync_deepseek_to_kimi (copy DSH AGENTS.md memory into Kimi vault and reassemble profile), sync_both, preview_* variants (dry run, no writes), status, remember_in_kimi / remember_in_deepseek (write specific facts passed in `facts`). ' +
      'Use remember_in_kimi when the user asks DeepSeek to remember something for Kimi too (writes to Kimi\'s native kimi_saved_notes source section, which is included in about_user.md and also syncs Kimi->DeepSeek); use remember_in_deepseek when a fact from Kimi or the user should be remembered by DeepSeek.',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: Object.keys(ACTION_MAP).concat(['remember_in_kimi', 'remember_in_deepseek']),
          description: 'Operation to perform.'
        },
        facts: {
          type: 'array',
          items: { type: 'string' },
          description: 'Specific facts (one concise sentence each) for remember_in_kimi or remember_in_deepseek.'
        },
        dry_run: {
          type: 'boolean',
          description: 'When true on a sync action, preview changes without writing any files.'
        }
      },
      required: ['action'],
      additionalProperties: false
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          error: { type: 'string' },
          direction: { type: 'string' },
          target: { type: 'string' },
          dryRun: { type: 'boolean' },
          status: { type: 'object', additionalProperties: true },
          stats: { type: 'object', additionalProperties: true }
        },
        required: ['ok'],
        additionalProperties: true
      },
      render(_args, value) {
        return [{ type: 'text', text: renderMemorySyncMarkdown(value) }];
      }
    },
    timeoutMs: 60000,
    async execute(rawArgs) {
      const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};
      const mgr = deps.memory;
      if (!mgr) return { ok: false, error: 'Memory sync manager is not initialized.' };
      const action = String(args.action || 'status');
      try {
        if (action === 'remember_in_kimi' || action === 'remember_in_deepseek') {
          const facts = Array.isArray(args.facts) ? args.facts.filter((x) => typeof x === 'string') : [];
          if (!facts.length) return { ok: false, error: `facts (non-empty string array) is required for ${action}.` };
          return mgr.remember(action === 'remember_in_kimi' ? 'kimi' : 'deepseek', facts);
        }
        if (action === 'status') {
          return { ok: true, status: mgr.getStatus() };
        }
        const mapped = ACTION_MAP[action];
        if (!mapped) return { ok: false, error: `Unknown action: ${action}` };
        if (mapped.status) return { ok: true, status: mgr.getStatus() };
        if (mapped.preview || args.dry_run === true) {
          return mgr.preview(mapped.preview || mapped.direction);
        }
        return mgr.sync(mapped.direction);
      } catch (err) {
        return { ok: false, error: String(err?.message || err) };
      }
    }
  };
}
