// The password gate, as used for the RSD Playbook's first release.
// Only sha256(sha256('next-move-gate:' + password)) is stored, in the GATE_HASH
// environment variable. The cookie holds the inner hash, so neither the
// password nor a working cookie can be read from the public code.

export const COOKIE = 'nm_gate';
export const SALT = 'next-move-gate:';
export const MAX_AGE = 60 * 60 * 24 * 30;   // 30 days

export async function sha256(text) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// Compares without leaking, through timing, how much of the hash matched.
export function sameText(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function cookieIsValid(cookieValue) {
  const expected = process.env.GATE_HASH;
  if (!expected || !cookieValue) return false;
  return sameText(await sha256(cookieValue), expected.trim().toLowerCase());
}

export function readCookie(header, name) {
  for (const part of (header || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}
