/**
 * Cloudflare Worker (LEGACY "Service Worker" format) — CORS proxy for the
 * Gmail → Toshl web app.
 *
 * Use THIS version if your Worker's editor shows code that starts with
 *   addEventListener('fetch', ...)
 * i.e. the classic format (no `export default`). It is functionally identical
 * to cors-proxy-worker.js (the module-format version) — same behavior, just the
 * older syntax that some existing Workers require.
 *
 * HOW THE APP CALLS IT: the app builds requests as
 *     CORS_PROXY_URL + encodeURIComponent(targetUrl)
 * so with the proxy configured as  https://<your-worker>.workers.dev/  the
 * Worker receives the target Toshl URL as a single URL-encoded PATH segment.
 *
 * DEPLOY:
 *   1. Cloudflare dashboard → Workers & Pages → your worker → Edit code.
 *   2. Replace the whole script with this file's contents → Save and Deploy.
 *   3. Keep the app's "CORS Proxy URL" as your worker root WITH the trailing
 *      slash:  https://<your-worker>.workers.dev/
 */

const ALLOWED_TARGET_HOSTS = ['api.toshl.com'];

function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin || '*',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Expose-Headers': 'Location',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

async function handleRequest(request) {
  const origin = request.headers.get('Origin');
  const cors = corsHeaders(origin);

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: cors });
  }

  const reqUrl = new URL(request.url);
  const target = decodeURIComponent(reqUrl.pathname.slice(1)) + reqUrl.search;

  let targetUrl;
  try {
    targetUrl = new URL(target);
  } catch (e) {
    return new Response('Bad proxy request: expected an encoded target URL in the path.', {
      status: 400, headers: cors,
    });
  }
  if (!ALLOWED_TARGET_HOSTS.includes(targetUrl.hostname)) {
    return new Response('Proxying ' + targetUrl.hostname + ' is not allowed.', {
      status: 403, headers: cors,
    });
  }

  const init = { method: request.method, headers: {} };
  const auth = request.headers.get('Authorization');
  if (auth) init.headers['Authorization'] = auth;
  const contentType = request.headers.get('Content-Type');
  if (contentType) init.headers['Content-Type'] = contentType;
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    init.body = await request.arrayBuffer();
  }

  let upstream;
  try {
    upstream = await fetch(targetUrl.toString(), init);
  } catch (e) {
    return new Response('Upstream fetch failed: ' + e.message, { status: 502, headers: cors });
  }

  const out = new Response(upstream.body, upstream);
  for (const k in cors) out.headers.set(k, cors[k]);
  return out;
}

addEventListener('fetch', function (event) {
  event.respondWith(handleRequest(event.request));
});
