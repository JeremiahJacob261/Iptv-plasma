import { sameOrigin } from '../lib/plasmax-admin.mjs';
import { countPostEvent, getPosts, isPublished } from '../lib/precious-blog.mjs';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=300');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (!['GET', 'POST'].includes(req.method)) return res.status(405).end();
  if (req.method === 'POST') {
    res.setHeader('Cache-Control', 'no-store');
    if (!sameOrigin(req)) return res.status(403).end();
  }
  try {
    const posts = await getPosts();
    const slug = typeof req.query.slug === 'string' ? req.query.slug : '';
    const published = posts.filter(isPublished);
    if (req.method === 'POST') {
      const post = published.find(item => item.slug === slug);
      if (!post) return res.status(404).end();
      const event = req.body?.event;
      if (event !== 'reads' && event !== 'likes') return res.status(400).end();
      return res.status(200).json({ count: await countPostEvent(post.id, event) });
    }
    if (slug) {
      const post = published.find(item => item.slug === slug);
      return post ? res.status(200).json({ post }) : res.status(404).json({ error: 'Article not found.' });
    }
    return res.status(200).json({ posts: published.sort((a, b) => Date.parse(b.publishedAt || b.updatedAt) - Date.parse(a.publishedAt || a.updatedAt)) });
  } catch {
    return res.status(503).json({ error: 'The articles are temporarily unavailable.' });
  }
}
