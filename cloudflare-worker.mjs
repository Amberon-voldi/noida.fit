// The Worker's entry: OpenNext's handler (built into .open-next by `npm run cloudflare:build`) for every
// request, plus the cron trigger in wrangler.jsonc, which runs the site's scheduled jobs through their
// protected routes. Without the CRON_SECRET Worker secret, the cron does nothing.
import handler from "./.open-next/worker.js";

export { DOQueueHandler, DOShardedTagCache, BucketCachePurge } from "./.open-next/worker.js";

const JOBS = ["/api/cron/booking-nudges"];

const worker = {
  fetch: handler.fetch,
  async scheduled(_controller, env, ctx) {
    if (!env.CRON_SECRET) return;
    const origin = env.NEXT_PUBLIC_SITE_URL || "https://noida.fit";
    for (const path of JOBS) {
      const request = new Request(`${origin}${path}`, { method: "POST", headers: { authorization: `Bearer ${env.CRON_SECRET}` } });
      ctx.waitUntil(handler.fetch(request, env, ctx).catch(error => console.error("[cron]", path, String(error))));
    }
  },
};

export default worker;
