import { randomUUID } from 'node:crypto';
import { increment } from './plasmax-metrics.mjs';

const BLOG_KEY = 'plasmax_precious_metals_blog_v1';
function invalid(message) { const error = new Error(message); error.statusCode = 400; throw error; }

export function blogStorageConfig() {
  const base = process.env.PLASMAX_SUPABASE_URL;
  const key = process.env.PLASMAX_SUPABASE_SERVICE_KEY;
  if (!base || !key) throw new Error('Content storage is unavailable');
  return { base: base.replace(/\/$/, ''), key };
}

async function request(params, method = 'GET', body) {
  const { base, key } = blogStorageConfig();
  const url = new URL(`${base}/rest/v1/app_settings`);
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  const response = await fetch(url, {
    method,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation'
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(8000)
  });
  if (!response.ok) throw new Error(`Content storage returned ${response.status}`);
  return response.status === 204 ? [] : response.json();
}

export async function getPosts() {
  const rows = await request({ select: 'value', key: `eq.${BLOG_KEY}`, limit: '1' });
  const value = rows[0]?.value;
  const posts = Array.isArray(value) ? value : (typeof value === 'string' ? JSON.parse(value) : []);
  return Array.isArray(posts) ? posts : [];
}

export async function savePosts(posts) {
  const payload = { key: BLOG_KEY, value: posts };
  const updated = await request({ key: `eq.${BLOG_KEY}` }, 'PATCH', { value: posts });
  if (updated.length) return;
  try {
    await request({}, 'POST', payload);
  } catch (error) {
    // Another request may have created the singleton key between the read and insert.
    const check = await request({ select: 'key', key: `eq.${BLOG_KEY}`, limit: '1' });
    if (!check.length) throw error;
    await request({ key: `eq.${BLOG_KEY}` }, 'PATCH', { value: posts });
  }
}

function titleSlug(title, posts) {
  const base = Array.from(title.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '')).slice(0, 100).join('')
    .replace(/-$/, '') || 'article';
  const used = new Set(['article', ...posts.map(post => post.slug)]);
  let slug = base;
  for (let number = 2; used.has(slug); number++) {
    const suffix = `-${number}`;
    slug = Array.from(base).slice(0, 100 - suffix.length).join('').replace(/-$/, '') + suffix;
  }
  return slug;
}

export function normalizePost(input, previous = {}, posts = []) {
  const title = String(input?.title ?? '').trim().slice(0, 180);
  const slug = previous.slug || titleSlug(title, posts);
  const content = String(input?.content ?? '').trim().slice(0, 30000);
  const image = String(input?.featuredImage ?? '').trim().slice(0, 1000);
  const publishedAt = String(input?.publishedAt ?? '').trim().slice(0, 40);
  if (!title || !content) invalid('Add a title and article content.');
  if (image && !blogImagePath.test(image)) {
    let parsed;
    try { parsed = new URL(image); } catch { invalid('Upload a valid featured image.'); }
    if (parsed.protocol !== 'https:') invalid('Upload a valid featured image.');
  }
  if (publishedAt && !Number.isFinite(Date.parse(publishedAt))) invalid('Publication date is invalid.');
  return {
    id: previous.id || randomUUID(),
    title,
    slug,
    content,
    featuredImage: image,
    publishedAt: publishedAt ? new Date(publishedAt).toISOString() : '',
    status: input?.status === 'published' ? 'published' : 'draft',
    createdAt: previous.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
}


export const blogImagePath = /^\/api\/blog-image\?file=[a-f0-9-]{36}\.(?:jpg|png|webp)$/;
const metricsKey = (id, event) => `plasmax_market_blog_${event}_${id}`;

export function isPublished(post) {
  return post?.status === 'published' && post.slug && post.title && post.content &&
    (!post.publishedAt || Date.parse(post.publishedAt) <= Date.now());
}

export async function postsWithMetrics(posts) {
  const metrics = new Map();
  for (let offset = 0; offset < posts.length; offset += 50) {
    const keys = posts.slice(offset, offset + 50).flatMap(post => [metricsKey(post.id, 'reads'), metricsKey(post.id, 'likes')]);
    const rows = await request({ select: 'key,value', key: `in.(${keys.join(',')})` });
    for (const row of rows) metrics.set(row.key, row.value);
  }
  return posts.map(post => ({
    ...post,
    reads: Number(metrics.get(metricsKey(post.id, 'reads'))) || 0,
    likes: Number(metrics.get(metricsKey(post.id, 'likes'))) || 0
  })).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

export function countPostEvent(id, event) {
  return increment(metricsKey(id, event));
}
