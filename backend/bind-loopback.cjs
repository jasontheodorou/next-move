// Preloaded into JobOps with NODE_OPTIONS=--require. JobOps calls
// app.listen(PORT) with no address, which would listen on every interface,
// LAN and Tailscale included. This makes any listen without an address use
// 127.0.0.1 instead, so JobOps is only reachable from ai-main itself.
// JobOps itself is not modified.

const net = require('node:net');
const listen = net.Server.prototype.listen;

net.Server.prototype.listen = function (...args) {
  const first = args[0];
  const isPort = typeof first === 'number' || (typeof first === 'string' && /^\d+$/.test(first));
  if (isPort && typeof args[1] !== 'string') args.splice(1, 0, '127.0.0.1');
  else if (first && typeof first === 'object' && first.port !== undefined && !first.path && !first.host) {
    args[0] = { ...first, host: '127.0.0.1' };
  }
  return listen.apply(this, args);
};
