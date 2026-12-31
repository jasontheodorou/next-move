// Vercel function: Next Move as a ChatGPT connector (MCP over streamable HTTP,
// stateless JSON responses). ChatGPT calls https://<site>/api/mcp/<MCP_KEY>.
// The long key in the address is the password, so this route sits outside
// the site's password gate and checks the key itself.
//
// Environment variable: MCP_KEY, a long random string (openssl rand -hex 24).

import { createTools, INSTRUCTIONS } from '../../lib/mcp-tools.mjs';
import { getFile, putFile, readTree } from '../../lib/github.mjs';
import { sameText } from '../../lib/gate.mjs';

const tools = createTools({ getFile, putFile, readTree });
const SERVER = { name: 'next-move', title: 'Next Move', version: '1.0.0' };
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];

const reply = (id, result) => ({ jsonrpc: '2.0', id, result });
const fail = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });

async function handle(msg) {
  const { id, method, params } = msg || {};
  if (id === undefined || id === null) return null;   // a notification: no answer
  switch (method) {
    case 'initialize': {
      const asked = params?.protocolVersion;
      return reply(id, {
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER,
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping': return reply(id, {});
    case 'tools/list': return reply(id, { tools: tools.list() });
    case 'tools/call': {
      try {
        const result = await tools.call(params?.name, params?.arguments);
        const isError = Boolean(result?.error);
        return reply(id, { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }], structuredContent: result, isError });
      } catch (err) {
        if (err.code === -32602) return fail(id, -32602, err.message);
        return reply(id, { content: [{ type: 'text', text: `Something went wrong: ${err.message}` }], isError: true });
      }
    }
    default: return fail(id, -32601, `Method not found: ${method}`);
  }
}

export default async function handler(req, res) {
  const key = process.env.MCP_KEY;
  if (!key || !sameText(String(req.query.key || ''), key)) return res.status(404).json({ error: 'Not found.' });
  if (req.method === 'GET') return res.status(405).setHeader('Allow', 'POST').end();
  if (req.method === 'DELETE') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).end();

  const body = req.body;
  if (!body) return res.status(400).json(fail(null, -32700, 'Parse error'));
  const batch = Array.isArray(body);
  const answers = (await Promise.all((batch ? body : [body]).map(handle))).filter(Boolean);
  if (!answers.length) return res.status(202).end();
  res.setHeader('Content-Type', 'application/json');
  return res.status(200).send(JSON.stringify(batch ? answers : answers[0]));
}
