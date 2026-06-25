/**
 * Cloudflare Worker — CORS proxy for the Gmail → Toshl web app.
 *
 * WHY: The app (served from GitHub Pages) calls the Toshl API from the browser.
 * Toshl does not send CORS headers, so the browser blocks the response. This
 * Worker sits in front of Toshl, forwards the request, and adds the CORS headers
 * the browser requires — including answering the preflight (OPTIONS) that gets
 * triggered by the `Authorization` header.
 *
 * HOW THE APP CALLS IT: the app builds requests as
 *     CORS_PROXY_URL + encodeURIComponent(targetUrl)
 * so with the proxy configured as  https://<your-worker>.workers.dev/  the
 * Worker receives the target Toshl URL as a single URL-encoded PATH segment,
 * e.g.  /https%3A%2F%2Fapi.toshl.com%2Fentries%3Ffrom%3D...
 *
 * DEPLOY:
 *   1. Cloudflare dashboard → Workers & Pages → your worker → Edit code.
 *   2. Replace the whole script with this file's contents → Deploy.
 *   3. In the app, keep the "CORS Proxy URL" set to your worker root WITH the
 *      trailing slash:  https://<your-worker>.workers.dev/
 */

// Only these API hosts may be proxied — prevents the Worker being abused as an
// open proxy for arbitrary URLs. Add hosts here if you proxy more APIs.
const ALLOWED_TARGET_HOSTS = ['api.toshl.com'];

function corsHeaders(origin) {
  return {
    // Reflect the caller's origin (works for any GitHub Pages / localhost origin).
    'Access-Control-Allow-Origin': origin || '*',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    // The app reads the Location header after creating a tag/category (HTTP 201).
    'Access-Control-Expose-Headers': 'Location',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

export default {
  async fetch(request) {
    const origin = request.headers.get('Origin');
    const cors = corsHeaders(origin);

    // Preflight: the Authorization header makes the browser send OPTIONS first.
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    // The target URL is everything after the leading "/", URL-decoded. Because
    // the app encodes the entire target (including its "?query"), the proxy
    // request has no real query string of its own — it's all in the path.
    const reqUrl = new URL(request.url);
    let target = decodeURIComponent(reqUrl.pathname.slice(1)) + reqUrl.search;

    let targetUrl;
    try {
      targetUrl = new URL(target);
    } catch {
      return new Response('Bad proxy request: expected an encoded target URL in the path.', {
        status: 400, headers: cors,
      });
    }
    if (!ALLOWED_TARGET_HOSTS.includes(targetUrl.hostname)) {
      return new Response(`Proxying ${targetUrl.hostname} is not allowed.`, {
        status: 403, headers: cors,
      });
    }

    // Forward method, the auth/content-type headers, and any body to Toshl.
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

    // Mirror the upstream response and attach CORS headers so the browser
    // accepts it. (new Response(body, upstream) copies status + headers.)
    const out = new Response(upstream.body, upstream);
    for (const [k, v] of Object.entries(cors)) out.headers.set(k, v);
    return out;
  },
};
