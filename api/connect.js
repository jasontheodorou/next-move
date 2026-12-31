// Vercel function: the ChatGPT connector address, for the "Connect ChatGPT"
// panel. Behind the password gate like every other route, so only someone
// signed in to the site can see it.

export default function handler(req, res) {
  const key = process.env.MCP_KEY;
  if (!key) return res.status(503).json({ error: 'The ChatGPT connector isn’t set up yet.' });
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json({ url: `https://${host}/api/mcp/${key}` });
}
