// Optional external Cloudflare Worker. Deploy just ONE copy for both sites.
// Configure HTTPS origins only, then enable after checking Render instance hours.
import { healthTargets } from '../service-availability.js';

export default {
  async scheduled(event, env, context) {
    if (env.KEEP_WARM_ENABLED !== 'true') return;
    const targets = healthTargets(String(env.TARGET_ORIGINS || '').split(','));
    context.waitUntil(Promise.all(targets.map(async target => {
      try {
        const response = await fetch(target, { redirect: 'error', signal: AbortSignal.timeout(90000),
          headers: { 'Cache-Control': 'no-cache' } });
        await response.body?.cancel();
        if (!response.ok) console.warn('External health check failed:', response.status);
      } catch { console.warn('External health check unavailable.'); }
    })));
  },
};
