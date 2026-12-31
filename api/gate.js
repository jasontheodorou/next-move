// Vercel function: checks the gate password and, if right, sets the cookie
// for 30 days. See lib/gate.mjs for how the password is kept out of the code.

import { COOKIE, MAX_AGE, SALT, cookieIsValid, sha256 } from '../lib/gate.mjs';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).send('Use POST.');
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const inner = await sha256(SALT + password);
  if (!password || !(await cookieIsValid(inner))) {
    res.setHeader('Location', '/gate?wrong=1');
    return res.status(303).end();
  }
  res.setHeader('Set-Cookie', `${COOKIE}=${inner}; Path=/; Max-Age=${MAX_AGE}; HttpOnly; Secure; SameSite=Lax`);
  res.setHeader('Location', '/');
  return res.status(303).end();
}
