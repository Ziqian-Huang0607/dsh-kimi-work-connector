const KIMI_GATEWAY_BASE = 'https://www.kimi.com/apiv2/kimi.gateway.membership.v2.MembershipService';
const DEEPSEEK_BALANCE_URL = 'https://api.deepseek.com/user/balance';

function clamp01(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  return Math.min(1, Math.max(0, v));
}

function toCents(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) : 0;
}

async function postJson(fetchImpl, url, token, body, timeoutMs = 15000, attempt = 1) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(body || {}),
      redirect: 'error', // never forward bearer token across redirects
      signal: controller.signal
    });
    if (!res.ok) {
      if ((res.status >= 500 || res.status === 429) && attempt < 2) {
        await new Promise((r) => setTimeout(r, 800));
        return postJson(fetchImpl, url, token, body, timeoutMs, attempt + 1);
      }
      throw new Error(`Kimi membership API HTTP ${res.status}`);
    }
    return await res.json();
  } catch (err) {
    const msg = err?.name === 'AbortError' ? `timed out after ${Math.round(timeoutMs / 1000)}s` : err?.message || String(err);
    if ((err?.name !== 'AbortError' && !/^Kimi membership API HTTP 4/.test(msg)) && attempt < 2) {
      await new Promise((r) => setTimeout(r, 800));
      return postJson(fetchImpl, url, token, body, timeoutMs, attempt + 1);
    }
    throw new Error(msg.replace(/Bearer\s+\S+/gi, 'Bearer [redacted]'));
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Tracks Kimi Work subscription credits, 5-hour rate-limit window, booster wallet balances,
 * commercial limits, and (when DEEPSEEK_API_KEY is present) official DeepSeek API balance.
 *
 * Security: the Kimi access token is fetched fresh from the local loopback daemon for each refresh,
 * held only in memory for the duration of the HTTPS call, never persisted, never cached on the
 * instance, and never included in returned objects or logs.
 */
export class CreditMonitor {
  constructor(options = {}) {
    this.bridge = options.bridge;
    this.fetchImpl = options.fetchImpl || globalThis.fetch;
    this.deepseekApiKey = options.deepseekApiKey || ''; // optional override; defaults to env at call time
    this._cache = null;
    this._cacheAt = 0;
    this._inFlight = null;
  }

  getCredits(settings = {}, opts = {}) {
    const force = Boolean(opts.force);
    const ttlSec = Number(settings?.creditRefreshSeconds) || 60;
    const ttlMs = Math.min(3600, Math.max(15, ttlSec)) * 1000;
    if (!force && this._cache && Date.now() - this._cacheAt < ttlMs) {
      return Promise.resolve({ ...this._cache, fromCache: true, cacheAgeMs: Date.now() - this._cacheAt });
    }
    if (this._inFlight) return this._inFlight;
    this._inFlight = this._fetchAll()
      .then((result) => {
        if (result.ok || result.credit) {
          this._cache = result;
          this._cacheAt = Date.now();
        }
        return result;
      })
      .finally(() => {
        this._inFlight = null;
      });
    return this._inFlight;
  }

  async _fetchAll() {
    const nowIso = new Date().toISOString();
    const warnings = [];
    let auth;
    try {
      auth = await this.bridge.rpc('auth.kimiWeb.get', {}, { timeoutMs: 15000 });
    } catch (err) {
      auth = null;
      warnings.push(`Could not read local Kimi session: ${String(err?.message || err).slice(0, 160)}`);
    }

    let statsData = null;
    let subData = null;
    let commercialLimits = null;

    if (auth?.accessToken && auth?.configured !== false) {
      const token = auth.accessToken;
      const results = await Promise.allSettled([
        postJson(this.fetchImpl, `${KIMI_GATEWAY_BASE}/GetSubscriptionStats`, token, {}),
        postJson(this.fetchImpl, `${KIMI_GATEWAY_BASE}/GetSubscription`, token, {}),
        this.bridge.rpc('product.commercialInfo.get', {}, { timeoutMs: 10000 })
      ]);
      if (results[0].status === 'fulfilled') statsData = results[0].value;
      else warnings.push(results[0].reason?.message || 'GetSubscriptionStats failed.');
      if (results[1].status === 'fulfilled') subData = results[1].value;
      else warnings.push(results[1].reason?.message || 'GetSubscription failed.');
      if (results[2].status === 'fulfilled') commercialLimits = results[2].value?.effectiveLimits || results[2].value?.commercialInfo?.limits || results[2].value?.limits || null;
    } else {
      warnings.push('Kimi account session is not configured in Kimi.app.');
    }

    let plan = null;
    if (subData?.subscription) {
      const s = subData.subscription;
      const g = s.goods || {};
      plan = {
        title: g.title || 'Kimi',
        membershipLevel: g.membershipLevel || undefined,
        status: s.status || undefined,
        subscribed: subData.subscribed === true,
        active: s.active === true,
        currentStartTime: s.currentStartTime || undefined,
        currentEndTime: s.currentEndTime || undefined,
        nextBillingTime: s.nextBillingTime || undefined,
        priceCents: toCents(g.amounts?.[0]?.priceInCents),
        currency: g.amounts?.[0]?.currency || 'CNY'
      };
      for (const k of Object.keys(plan)) if (plan[k] === undefined) delete plan[k];
    }

    let credit = null;
    let rateLimit5h = null;
    let wallets = [];
    let walletSummary = null;
    if (statsData) {
      const sb = statsData.subscriptionBalance || {};
      if (sb.amountUsedRatio !== undefined) {
        const usedRatio = Math.round(clamp01(sb.amountUsedRatio) * 10000) / 10000;
        const remainingRatio = Math.round((1 - usedRatio) * 10000) / 10000;
        credit = {
          unit: sb.unit || 'UNIT_CREDIT',
          usedRatio,
          remainingRatio,
          usedPercent: Math.round(usedRatio * 1000) / 10,
          remainingPercent: Math.round(remainingRatio * 1000) / 10,
          expireTime: sb.expireTime || sb.upcomingExpiration?.timestamp || undefined,
          kimiCodeUsedRatio: sb.kimiCodeUsedRatio !== undefined ? clamp01(sb.kimiCodeUsedRatio) : undefined,
          feature: sb.feature || undefined
        };
        if (credit.expireTime === undefined) delete credit.expireTime;
        if (credit.kimiCodeUsedRatio === undefined) delete credit.kimiCodeUsedRatio;
        if (credit.feature === undefined) delete credit.feature;
      }
      if (statsData.ratelimitCode5h) {
        rateLimit5h = {
          enabled: Boolean(statsData.ratelimitCode5h.enabled),
          resetTime: statsData.ratelimitCode5h.resetTime || undefined
        };
        if (!rateLimit5h.resetTime) delete rateLimit5h.resetTime;
      }
      const rawWallets = Array.isArray(statsData.boosterWallets) ? statsData.boosterWallets : [];
      wallets = rawWallets.map((w) => ({
        status: w.status || undefined,
        currency: w.moneyLeft?.currency || w.combinedMoneyLeft?.currency || 'CNY',
        moneyLeftCents: toCents(w.moneyLeft?.priceInCents),
        moneyTotalCents: toCents(w.moneyTotal?.priceInCents),
        combinedMoneyLeftCents: toCents(w.combinedMoneyLeft?.priceInCents ?? w.moneyLeft?.priceInCents),
        combinedMoneyTotalCents: toCents(w.combinedMoneyTotal?.priceInCents ?? w.moneyTotal?.priceInCents),
        monthlyUsedCents: toCents(w.monthlyUsed?.priceInCents),
        monthlyChargeLimitCents: toCents(w.monthlyChargeLimit?.priceInCents),
        allowTopup: Boolean(w.allowTopup)
      }));
      for (const w of wallets) for (const k of Object.keys(w)) if (w[k] === undefined) delete w[k];
      if (wallets.length > 0) {
        const currency = wallets[0].currency || 'CNY';
        walletSummary = {
          currency,
          moneyLeftCents: wallets.reduce((s, w) => s + w.moneyLeftCents, 0),
          combinedMoneyLeftCents: wallets.reduce((s, w) => s + w.combinedMoneyLeftCents, 0),
          moneyLeftYuan: (wallets.reduce((s, w) => s + w.moneyLeftCents, 0) / 100).toFixed(2),
          monthlyUsedYuan: (wallets.reduce((s, w) => s + w.monthlyUsedCents, 0) / 100).toFixed(2),
          monthlyChargeLimitYuan: (wallets.reduce((s, w) => s + w.monthlyChargeLimitCents, 0) / 100).toFixed(2)
        };
      }
    }

    // Optional official DeepSeek API balance when an API key is available in env (never logged).
    let deepseek = null;
    const dsKey = this.deepseekApiKey || process.env.DEEPSEEK_API_KEY || '';
    if (dsKey) {
      try {
        const controller = new AbortController();
        const t = setTimeout(() => controller.abort(), 10000);
        t.unref?.();
        try {
          const r = await this.fetchImpl(DEEPSEEK_BALANCE_URL, {
            method: 'GET',
            headers: { authorization: `Bearer ${dsKey}` },
            redirect: 'error',
            signal: controller.signal
          });
          if (!r.ok) {
            deepseek = { configured: true, ok: false, error: `DeepSeek balance HTTP ${r.status}` };
          } else {
            const j = await r.json();
            deepseek = {
              configured: true,
              ok: true,
              isAvailable: j.is_available !== false,
              balances: (Array.isArray(j.balance_infos) ? j.balance_infos : []).map((b) => ({
                currency: b.currency,
                totalBalance: b.total_balance,
                grantedBalance: b.granted_balance,
                toppedUpBalance: b.topped_up_balance
              }))
            };
          }
        } finally {
          clearTimeout(t);
        }
      } catch (err) {
        deepseek = { configured: true, ok: false, error: err?.name === 'AbortError' ? 'timed out' : String(err?.message || err).slice(0, 120) };
      }
    } else {
      deepseek = { configured: false };
    }

    const ok = Boolean(credit || plan);
    const result = {
      ok,
      fetchedAt: nowIso,
      fromCache: false,
      ...(plan ? { plan } : {}),
      ...(credit ? { credit } : {}),
      ...(rateLimit5h ? { rateLimit5h } : {}),
      wallets,
      ...(walletSummary ? { walletSummary } : {}),
      ...(commercialLimits ? { commercialLimits } : {}),
      deepseek,
      ...(warnings.length > 0 ? { warnings } : {})
    };

    if (!ok && this._cache) {
      return { ...this._cache, stale: true, checkedAt: nowIso, warnings: [...warnings, 'Showing last known credit snapshot (refresh failed).'] };
    }
    return result;
  }

  dispose() {
    this._cache = null;
    this._cacheAt = 0;
    this._inFlight = null;
  }
}

export { DEEPSEEK_BALANCE_URL };
