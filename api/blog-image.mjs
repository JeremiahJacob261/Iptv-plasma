import { randomUUID } from 'node:crypto';
import { sameOrigin, validSession } from '../lib/plasmax-admin.mjs';
import { blogImagePath, blogStorageConfig, getPosts, isPublished } from '../lib/precious-blog.mjs';

const bucket = 'plasmax-market-blog';
const maxBytes = 3 * 1024 * 1024;
const imageTypes = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

function imageExtension(bytes) {
  if (bytes.length < 12) return '';
  if (bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) return 'jpg';
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return '';
}

function storage(path, options = {}) {
  const { base, key } = blogStorageConfig();
  return fetch(`${base}/storage/v1/${path}`, {
    ...options,
    headers: { apikey: key, Authorization: `Bearer ${key}`, ...options.headers },
    signal: AbortSignal.timeout(10000)
  });
}

async function storageNotFound(response, code) {
  if (response.status === 404) return true;
  if (response.status !== 400) return false;
  // Hosted Storage can wrap a 404 in a legacy HTTP 400 response.
  const error = await response.json().catch(() => null);
  return Number(error?.statusCode ?? error?.httpStatusCode) === 404 || error?.code === code;
}

async function ensureBucket() {
  const info = await storage(`bucket/${bucket}`);
  if (info.ok) {
    if ((await info.json()).public) throw new Error('Blog storage must be private');
    return;
  }
  if (!await storageNotFound(info, 'NoSuchBucket')) throw new Error(`Could not check blog storage (HTTP ${info.status})`);
  const created = await storage('bucket', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: bucket, name: bucket, public: false, file_size_limit: maxBytes, allowed_mime_types: Object.values(imageTypes) })
  });
  if (!created.ok) {
    const existing = await storage(`bucket/${bucket}`);
    if (!existing.ok || (await existing.json()).public) throw new Error('Could not create private blog storage');
  }
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  try {
    if (req.method === 'POST') {
      if (!validSession(req)) return res.status(401).end();
      if (!sameOrigin(req)) return res.status(403).end();
      const encoded = req.body?.image;
      if (typeof encoded !== 'string' || encoded.length > Math.ceil(maxBytes / 3) * 4) {
        return res.status(400).json({ error: 'Choose an image up to 3 MB.' });
      }
      const bytes = Buffer.from(encoded, 'base64');
      const extension = imageExtension(bytes);
      if (!extension) return res.status(400).json({ error: 'Choose a JPEG, PNG or WebP image.' });
      await ensureBucket();
      const file = `${randomUUID()}.${extension}`;
      const uploaded = await storage(`object/${bucket}/${file}`, {
        method: 'POST', headers: { 'Content-Type': imageTypes[extension] }, body: bytes
      });
      if (!uploaded.ok) throw new Error('Could not upload image');
      return res.status(201).json({ url: `/api/blog-image?file=${file}` });
    }
    if (req.method !== 'GET') return res.status(405).end();
    const file = req.query.file;
    const url = `/api/blog-image?file=${file}`;
    if (typeof file !== 'string' || !blogImagePath.test(url)) return res.status(404).end();
    if (!validSession(req)) {
      const posts = await getPosts();
      if (!posts.some(post => isPublished(post) && post.featuredImage === url)) return res.status(404).end();
    }
    const image = await storage(`object/authenticated/${bucket}/${file}`);
    if (!image.ok) {
      if (await storageNotFound(image, 'NoSuchKey')) return res.status(404).end();
      throw new Error(`Could not load image (HTTP ${image.status})`);
    }
    res.setHeader('Content-Type', imageTypes[file.split('.').at(-1)]);
    return res.status(200).send(Buffer.from(await image.arrayBuffer()));
  } catch (error) {
    console.error('Team Blog image request failed:', error.message);
    return res.status(503).json({ error: 'Image storage is temporarily unavailable.' });
  }
}
