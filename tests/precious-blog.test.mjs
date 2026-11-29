import { test } from 'node:test';
import assert from 'node:assert/strict';
import adminHandler from '../api/admin-api.mjs';
import imageHandler from '../api/blog-image.mjs';
import publicHandler from '../api/precious-blog.mjs';
import { makeSession } from '../lib/plasmax-admin.mjs';

const originalFetch = globalThis.fetch;
const originalEnv = { ...process.env };
let storedPosts = [];
function response(status = 200, payload = {}) {
  return { statusCode: status, headers: {}, status(value) { this.statusCode = value; return this; }, setHeader(name, value) { this.headers[name] = value; }, json(value) { this.payload = value; return this; }, end() { return this; }, send(value) { this.payload = value; return this; } };
}
function request({ method = 'GET', route = 'precious-blog', body, authenticated = true } = {}) {
  const token = makeSession();
  return { method, query: { route }, body, headers: { host: 'plasmax.test', origin: 'https://plasmax.test', cookie: authenticated ? `plasmax_admin=${token}` : '' } };
}

test('authorized admin can draft, preview data, publish and unpublish while public reads expose published articles only', async t => {
  process.env.PLASMAX_ADMIN_PASSWORD = 'test-password';
  process.env.PLASMAX_ADMIN_SESSION_SECRET = 'test-session-secret-with-at-least-32-characters';
  process.env.PLASMAX_SUPABASE_URL = 'https://database.test';
  process.env.PLASMAX_SUPABASE_SERVICE_KEY = 'test-service-key';
  storedPosts = [];
  const counters = new Map();
  const image = Buffer.from('UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAgA0JaQAA3AA/vuUAAA=', 'base64');
  let bucketCreated = false;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    if (url.pathname.startsWith('/storage/v1/')) {
      if (url.pathname === '/storage/v1/bucket' && init.method === 'POST') {
        assert.equal(JSON.parse(init.body).public, false);
        bucketCreated = true;
        return Response.json({});
      }
      if (url.pathname.startsWith('/storage/v1/bucket/')) return bucketCreated ? Response.json({ public: false }) : Response.json({ statusCode: "404", code: "NoSuchBucket", message: "Bucket not found" }, { status: 400 });
      if (init.method === 'POST') { assert.deepEqual(init.body, image); return Response.json({}); }
      return new Response(image);
    }
    const setting = url.searchParams.get('key') || '';
    if (setting.startsWith('in.(')) return Response.json([...counters].map(([key, value]) => ({ key, value })));
    if (init.method === 'POST' && JSON.parse(init.body).key.startsWith('plasmax_market_blog_')) {
      const { key, value } = JSON.parse(init.body);
      counters.set(key, value);
      return Response.json([{ value }]);
    }
    if (setting.startsWith('eq.plasmax_market_blog_')) {
      const key = setting.slice(3);
      if (init.method === 'PATCH') counters.set(key, JSON.parse(init.body).value);
      return Response.json(counters.has(key) ? [{ value: counters.get(key) }] : []);
    }
    assert.equal(url.pathname, '/rest/v1/app_settings');
    if (init.method === 'PATCH') { storedPosts = JSON.parse(init.body).value; return Response.json(storedPosts.length ? [{ value: storedPosts }] : []); }
    if (init.method === 'POST') { storedPosts = JSON.parse(init.body).value; return Response.json([{ key: 'plasmax_precious_metals_blog_v1' }], { status: 201 }); }
    return Response.json(storedPosts.length ? [{ value: storedPosts }] : []);
  };
  t.after(() => { globalThis.fetch = originalFetch; process.env = originalEnv; });

  const unauthorized = response();
  await adminHandler(request({ authenticated: false }), unauthorized);
  assert.equal(unauthorized.statusCode, 401);

  const upload = response();
  await imageHandler(request({ method: 'POST', body: { image: image.toString('base64') } }), upload);
  assert.equal(upload.statusCode, 201);
  assert.match(upload.payload.url, /\.webp$/);
  const file = new URL(upload.payload.url, 'https://plasmax.test').searchParams.get('file');
  const imageRequest = { ...request({ authenticated: false }), query: { file } };

  const draft = response();
  await adminHandler(request({ method: 'POST', body: { action: 'save', post: { title: 'Gold basics', content: 'A short guide.', featuredImage: upload.payload.url, publishedAt: '2026-11-27', status: 'draft' } } }), draft);
  assert.equal(draft.statusCode, 200);
  const id = draft.payload.post.id;
  assert.equal(draft.payload.post.status, 'draft');
  assert.equal(draft.payload.post.slug, 'gold-basics');

  const privateImage = response();
  await imageHandler(imageRequest, privateImage);
  assert.equal(privateImage.statusCode, 404);

  const publicBefore = response();
  await publicHandler({ method: 'GET', query: {} }, publicBefore);
  assert.deepEqual(publicBefore.payload.posts, []);

  const publish = response();
  await adminHandler(request({ method: 'POST', body: { action: 'publish', id, post: { ...draft.payload.post, title: 'Gold investing basics', publishedAt: '2026-11-27T12:00:00.000Z' } } }), publish);
  assert.equal(publish.statusCode, 200);
  assert.equal(publish.payload.post.status, 'published');

  const publicArticle = response();
  await publicHandler({ method: 'GET', query: { slug: 'gold-basics' } }, publicArticle);
  assert.equal(publicArticle.statusCode, 200);
  assert.equal(publicArticle.payload.post.title, 'Gold investing basics');
  assert.equal(publicArticle.payload.post.slug, 'gold-basics');

  const publishedImage = response();
  await imageHandler(imageRequest, publishedImage);
  assert.equal(publishedImage.headers['Content-Type'], 'image/webp');
  assert.deepEqual(publishedImage.payload, image);

  for (const event of ['reads', 'reads', 'likes']) {
    const interaction = response();
    await publicHandler({ ...request({ method: 'POST', body: { event }, authenticated: false }), query: { slug: 'gold-basics' } }, interaction);
    assert.equal(interaction.statusCode, 200);
  }
  const adminList = response();
  await adminHandler(request(), adminList);
  assert.equal(adminList.payload.posts[0].reads, 2);
  assert.equal(adminList.payload.posts[0].likes, 1);

  const unpublish = response();
  await adminHandler(request({ method: 'POST', body: { action: 'unpublish', id } }), unpublish);
  assert.equal(unpublish.statusCode, 200);
  assert.equal(unpublish.payload.post.status, 'draft');

  const hiddenAgain = response();
  await publicHandler({ method: 'GET', query: { slug: 'gold-basics' } }, hiddenAgain);
  assert.equal(hiddenAgain.statusCode, 404);

  const duplicate = response();
  await adminHandler(request({ method: 'POST', body: { action: 'save', post: { title: 'Gold basics!', content: 'Another article.' } } }), duplicate);
  assert.equal(duplicate.payload.post.slug, 'gold-basics-2');

  const invalidImage = response();
  await adminHandler(request({ method: 'POST', body: { action: 'save', post: { title: 'Unsafe image', slug: 'unsafe-image', content: 'Content', featuredImage: 'http://not-https.test/image.jpg' } } }), invalidImage);
  assert.equal(invalidImage.statusCode, 400);
});
