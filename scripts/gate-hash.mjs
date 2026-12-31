// Prints the GATE_HASH value for a chosen password, for Vercel's settings.
// Usage: npm run gate-hash -- 'your password'
import { SALT, sha256 } from '../lib/gate.mjs';

const password = process.argv[2];
if (!password) {
  console.error("Usage: npm run gate-hash -- 'your password'");
  process.exit(1);
}
console.log(await sha256(await sha256(SALT + password)));
