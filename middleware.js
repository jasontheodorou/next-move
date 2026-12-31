// Vercel Routing Middleware: nothing is served without the password cookie.
// Pages go to the gate; API calls get a 401. Runs before every request,
// static files included. Free on the Hobby plan; no package needed.

import { COOKIE, cookieIsValid, readCookie } from './lib/gate.mjs';

// The gate itself must stay reachable.
const OPEN = ['/gate', '/gate.html', '/api/gate', '/favicon.ico'];

export default async function middleware(request) {
  const url = new URL(request.url);
  if (OPEN.includes(url.pathname)) return;
  // The ChatGPT connector has its own long key in the address (api/mcp/[key].js).
  if (url.pathname.startsWith('/api/mcp/')) return;
  if (await cookieIsValid(readCookie(request.headers.get('cookie'), COOKIE))) return;
  if (url.pathname.startsWith('/api/')) {
    return new Response(JSON.stringify({ error: 'Sign in first.' }), { status: 401, headers: { 'Content-Type': 'application/json' } });
  }
  return Response.redirect(new URL('/gate', url), 307);
}
