import { noStore, sameOrigin, validSession } from '../lib/plasmax-admin.mjs';
import { blogStorageConfig } from '../lib/precious-blog.mjs';

const settingKey = 'plasmax_site_ads_enabled';

export default async function handler(req, res) {
  noStore(res);
  if (!['GET', 'POST'].includes(req.method)) return res.status(405).end();

  const writing = req.method === 'POST';
  const enabled = req.body?.enabled;
  if (writing) {
    if (!validSession(req)) return res.status(401).json({ error: 'Sign in to manage ads.' });
    if (!sameOrigin(req)) return res.status(403).json({ error: 'Invalid request origin.' });
    if (typeof enabled !== 'boolean') return res.status(400).json({ error: 'Choose whether ads are enabled.' });
  }

  try {
    const { base, key } = blogStorageConfig();
    const url = new URL(base + '/rest/v1/app_settings');
    const headers = { apikey: key, Authorization: 'Bearer ' + key };
    if (writing) {
      url.searchParams.set('on_conflict', 'key');
      const result = await fetch(url, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({ key: settingKey, value: enabled }),
        signal: AbortSignal.timeout(5000)
      });
      if (!result.ok) throw new Error('Could not save setting.');
      return res.status(200).json({ enabled });
    }

    url.search = new URLSearchParams({ key: 'eq.' + settingKey, select: 'value', limit: '1' });
    const result = await fetch(url, { headers, signal: AbortSignal.timeout(5000) });
    if (!result.ok) throw new Error('Could not read setting.');
    const [row] = await result.json();
    return res.status(200).json({ enabled: row?.value !== false });
  } catch {
    return res.status(503).json({ error: 'Ad settings are temporarily unavailable.' });
  }
}
