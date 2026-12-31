// Vercel function: what the "Connect ChatGPT" panel shows. Behind the password
// gate like every other route, so only someone signed in can see it.

export default function handler(req, res) {
  const key = process.env.MCP_KEY;
  if (!key) return res.status(503).json({ error: 'ChatGPT access isn’t set up yet.' });
  const site = `https://${req.headers['x-forwarded-host'] || req.headers.host}`;
  const brief = `${site}/api/brief/${key}`;
  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json({
    brief,
    connector: `${site}/api/mcp/${key}`,
    instructions: `You help me run my job search, Next Move. Whenever I ask anything about it, first open and read this page, which is always up to date: ${brief}\nIt lists my roles, preferences and what the search engine is doing, and explains how to make changes. To change anything, give me one link to tap, exactly as the page describes, and tell me in one line what it will do. Keep answers short. Never invent details about a role.`,
  });
}
