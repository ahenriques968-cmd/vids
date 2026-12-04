// Optional public health requests while the process is running. This cannot
// restart a suspended process; use an external monitor for recovery.
export function healthTargets(origins) {
  return [...new Set(origins.filter(Boolean).map(value => {
    try {
      const url = new URL(String(value).trim());
      if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) return '';
      return url.origin + '/api/health';
    } catch { return ''; }
  }).filter(Boolean))].slice(0, 2);
}

export function startServiceKeepAlive({ origins, enabled = process.env.KEEP_ALIVE_ENABLED === 'true',
  fetcher = fetch, intervalMs = 10 * 60_000, scheduler = globalThis, logger = console }) {
  const targets = healthTargets(origins);
  const active = enabled && targets.length > 0;
  let pending = false;
  async function ping() {
    if (!active || pending) return;
    pending = true;
    try {
      await Promise.all(targets.map(async url => {
        try {
          const response = await fetcher(url, { method: 'GET', redirect: 'error', headers: { 'Cache-Control': 'no-cache' },
            signal: AbortSignal.timeout(10000) });
          await response.body?.cancel();
          if (!response.ok) logger.warn('Keep-alive health check failed:', response.status);
        } catch { logger.warn('Keep-alive health check unavailable.'); }
      }));
    } finally { pending = false; }
  }
  const initial = active ? scheduler.setTimeout(ping, 15000) : null;
  const timer = active ? scheduler.setInterval(ping, Math.max(5 * 60_000, intervalMs)) : null;
  initial?.unref?.(); timer?.unref?.();
  return { enabled: active, targets: targets.length, ping,
    stop() { if (initial) scheduler.clearTimeout(initial); if (timer) scheduler.clearInterval(timer); } };
}
