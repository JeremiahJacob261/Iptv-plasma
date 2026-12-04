(() => {
  const escapeText = value => String(value ?? '');
  const postHref = slug => `/market-blog/${encodeURIComponent(slug)}`;
  const dateText = value => {
    if (!value) return 'PlasmaX';
    const date = new Date(value);
    return Number.isFinite(date.valueOf()) ? new Intl.DateTimeFormat(undefined, { dateStyle: 'long' }).format(date) : 'PlasmaX';
  };
  const excerpt = text => {
    const plain = escapeText(text).replace(/\s+/g, ' ').trim();
    return plain.length > 180 ? `${plain.slice(0, 177)}…` : plain;
  };
  const hasImage = post => /^https:\/\//i.test(post.featuredImage) ||
    /^\/api\/blog-image\?file=[a-f0-9-]{36}\.(?:jpg|png|webp)$/.test(post.featuredImage);

  function stored(store, key, write = false) {
    try {
      if (write) window[store].setItem(key, '1');
      return window[store].getItem(key) === '1';
    } catch { return false; }
  }

  async function recordEvent(slug, event) {
    const response = await fetch(`/api/precious-blog?slug=${encodeURIComponent(slug)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event }),
      keepalive: true
    });
    if (!response.ok) throw new Error('Interaction could not be saved.');
  }

  function addArticleActions(container, post) {
    const id = post.id || post.slug;
    const readKey = `plasmax-blog-read:${id}`;
    const likeKey = `plasmax-blog-like:${id}`;
    if (!stored('sessionStorage', readKey)) {
      void recordEvent(post.slug, 'reads').then(() => stored('sessionStorage', readKey, true)).catch(() => {});
    }

    const actions = document.createElement('div');
    actions.className = 'pm-article-actions';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'pm-like-button';
    button.innerHTML = '<svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78Z"/></svg>';
    button.setAttribute('aria-label', 'Like this post');
    const status = document.createElement('span');
    status.setAttribute('role', 'status');
    let liked = stored('localStorage', likeKey);
    const showLikeState = () => {
      button.setAttribute('aria-pressed', String(liked));
      button.setAttribute('aria-disabled', String(liked));
    };
    showLikeState();
    button.addEventListener('click', async () => {
      if (liked || button.disabled) return;
      button.disabled = true;
      status.textContent = '';
      try {
        await recordEvent(post.slug, 'likes');
        liked = true;
        stored('localStorage', likeKey, true);
        showLikeState();
      } catch {
        status.textContent = 'Could not save your like. Try again.';
      } finally { button.disabled = false; }
    });
    actions.append(button, status);
    container.append(actions);
  }

  function card(post, headingTag) {
    const link = document.createElement('a');
    link.className = 'pm-post-card';
    link.href = postHref(post.slug);
    if (hasImage(post)) {
      const image = document.createElement('img');
      image.className = 'pm-post-image';
      image.alt = '';
      image.loading = 'lazy';
      image.addEventListener('error', () => image.remove(), { once: true });
      image.src = post.featuredImage;
      if (headingTag === 'h2') {
        const backdrop = image.cloneNode();
        backdrop.className = 'pm-post-backdrop';
        backdrop.addEventListener('error', () => backdrop.remove(), { once: true });
        link.append(backdrop);
      }
      link.append(image);
    }
    const body = document.createElement('div'); body.className = 'pm-post-content';
    const date = document.createElement('span'); date.className = 'pm-post-date'; date.textContent = dateText(post.publishedAt);
    const title = document.createElement(headingTag); title.textContent = escapeText(post.title);
    const summary = document.createElement('p'); summary.textContent = excerpt(post.content);
    body.append(date, title, summary); link.append(body); return link;
  }
  async function loadList() {
    const container = document.querySelector('#pm-post-list');
    if (!container) return;
    try {
      const response = await fetch('/api/precious-blog', { headers: { Accept: 'application/json' } });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Articles could not be loaded.');
      container.replaceChildren();
      if (!data.posts?.length) { const empty = document.createElement('p'); empty.className = 'pm-post-empty'; empty.textContent = 'No articles have been published yet.'; container.append(empty); return; }
      const fullList = container.classList.contains('pm-post-grid-wide');
      const posts = fullList ? data.posts : data.posts.slice(0, 3);
      posts.forEach(post => container.append(card(post, fullList ? 'h2' : 'h3')));
    } catch {
      container.replaceChildren(); const error = document.createElement('p'); error.className = 'pm-post-empty'; error.textContent = 'Articles are temporarily unavailable. Please check back soon.'; container.append(error);
    }
  }
  async function loadArticle() {
    const container = document.querySelector('#pm-article');
    if (!container) return;
    try {
      const slug = decodeURIComponent(location.pathname.split('/').filter(Boolean).at(-1));
      const response = await fetch(`/api/precious-blog?slug=${encodeURIComponent(slug)}`, { headers: { Accept: 'application/json' } });
      const data = await response.json();
      if (!response.ok || !data.post) throw new Error(data.error || 'Article not found.');
      const post = data.post; container.replaceChildren();
      const date = document.createElement('p'); date.className = 'pm-article-meta'; date.textContent = `PlasmaX · ${dateText(post.publishedAt)}`;
      const title = document.createElement('h1'); title.textContent = post.title;
      const header = document.createElement('header');
      if (hasImage(post)) {
        const image = document.createElement('img');
        image.className = 'pm-article-image';
        image.alt = '';
        image.addEventListener('error', () => image.remove(), { once: true });
        image.src = post.featuredImage;
        header.append(image);
      }
      header.append(title, date);
      container.append(header);
      const content = document.createElement('div'); content.className = 'pm-article-content';
      String(post.content || '').split(/\n\s*\n/).filter(Boolean).forEach(chunk => { const paragraph = document.createElement('p'); paragraph.textContent = chunk; content.append(paragraph); });
      container.append(content);
      addArticleActions(container, post);
      document.title = `${post.title} | PlasmaX`;
    } catch (error) { container.innerHTML = ''; const notice = document.createElement('p'); notice.className = 'pm-article-error'; notice.textContent = error.message || 'This article could not be found.'; container.append(notice); }
  }
  if (document.querySelector('#pm-article')) void loadArticle(); else void loadList();
})();
