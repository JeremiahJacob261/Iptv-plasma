"use client";

import { useCallback, useEffect, useState } from "react";
import { Eye, FilePlus2, Globe2, Save, Send, Undo2 } from "lucide-react";

type Post = { id: string; title: string; slug: string; content: string; featuredImage: string; publishedAt: string; status: "published" | "draft"; updatedAt?: string; createdAt?: string; reads?: number; likes?: number };
const blank = (): Post => ({ id: "", title: "", slug: "", content: "", featuredImage: "", publishedAt: "", status: "draft" });
function toDateInput(value: string) {
  if (!value) return "";
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
const formatDate = (value?: string) => value ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : "";
const readImagePreview = (file: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(new Error("The image could not be opened."));
  reader.readAsDataURL(file);
});

const MAX_UPLOAD_BYTES = 3 * 1024 * 1024;
const MAX_IMAGE_EDGE = 1920;
const WEBP_QUALITY = 0.75;

async function compressCover(file: File) {
  const source = URL.createObjectURL(file);
  const image = new Image();
  const canvas = document.createElement("canvas");
  try {
    image.src = source;
    await image.decode();
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Image processing is unavailable in this browser.");

    const longestEdge = Math.max(image.naturalWidth, image.naturalHeight);
    let scale = Math.min(1, MAX_IMAGE_EDGE / longestEdge);
    for (let attempt = 0; attempt < 4; attempt++) {
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const webp = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/webp", WEBP_QUALITY));
      if (webp?.type !== "image/webp") throw new Error("This browser couldn’t export WebP. Try uploading in a current browser.");
      if (webp.size <= MAX_UPLOAD_BYTES) return webp;

      scale *= Math.min(0.85, Math.sqrt(MAX_UPLOAD_BYTES / webp.size) * 0.95);
    }
    throw new Error("The image is still too large after compression. Try a smaller version.");
  } finally {
    URL.revokeObjectURL(source);
    canvas.width = canvas.height = 0;
  }
}

export default function PreciousBlog() {
  const [posts, setPosts] = useState<Post[]>([]);
  const [form, setForm] = useState<Post>(blank());
  const [isPreview, setIsPreview] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadPreview, setUploadPreview] = useState("");
  const isBusy = isSaving || isUploading;
  const [notice, setNotice] = useState("");
  const savedPreview = form.featuredImage.startsWith("/api/blog-image?")
    ? form.featuredImage.replace("/api/blog-image?", "/api/admin/blog-image?")
    : form.featuredImage;
  const previewImage = uploadPreview || savedPreview;
  const loadPosts = useCallback(async () => {
    setIsLoading(true);
    try {
      const response = await fetch("/api/admin/precious-blog", { cache: "no-store" });
      if (response.status === 401) { window.location.replace("/admin/"); return; }
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Articles could not be loaded.");
      setPosts(data.posts || []);
    } catch (error) { setNotice(error instanceof Error ? error.message : "Articles could not be loaded."); }
    finally { setIsLoading(false); }
  }, []);

  useEffect(() => { void loadPosts(); }, [loadPosts]);
  const edit = (post: Post) => { setForm({ ...post, publishedAt: toDateInput(post.publishedAt) }); setIsPreview(false); setNotice(""); };
  const newPost = () => { setForm(blank()); setIsPreview(false); setNotice(""); };
  const update = (field: keyof Post, value: string) => setForm(current => ({ ...current, [field]: value }));

  async function upload(file: File) {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setNotice("Choose a JPEG, PNG or WebP image.");
      return;
    }
    setIsUploading(true);
    setNotice("");
    try {
      const preview = await readImagePreview(await compressCover(file));
      setUploadPreview(preview);
      const response = await fetch("/api/admin/blog-image", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image: preview.split(",")[1] })
      });
      if (response.status === 401) throw new Error("Your session expired. Sign in again in another tab, then retry the upload.");
      const data = await response.json();
      if (!response.ok || !data.url) throw new Error(data.error || "The image could not be uploaded.");
      update("featuredImage", data.url);
      setNotice("Image uploaded. Save changes or publish to attach it to the article.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "The image could not be uploaded.");
    } finally { setUploadPreview(""); setIsUploading(false); }
  }

  async function submit(action: "save" | "publish" | "unpublish") {
    const originalDate = posts.find(post => post.id === form.id)?.publishedAt || "";
    const publishedAt = form.publishedAt === toDateInput(originalDate) ? originalDate : form.publishedAt ? new Date(form.publishedAt).toISOString() : "";
    setIsSaving(true); setNotice("");
    try {
      const response = await fetch("/api/admin/precious-blog", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, id: form.id, post: { ...form, publishedAt } })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Your changes could not be saved.");
      setForm({ ...data.post, publishedAt: toDateInput(data.post.publishedAt) });
      void loadPosts();
      setNotice(action === "publish" ? "Article published." : action === "unpublish" ? "Article unpublished and saved as a draft." : "Draft saved.");
      setIsPreview(false);
    } catch (error) { setNotice(error instanceof Error ? error.message : "Your changes could not be saved."); }
    finally { setIsSaving(false); }
  }

  return <section className="admin-section pm-admin-section">
    <div className="admin-section-head"><div><h1>Team Blog</h1><p>Create, preview and publish articles for the public Team Blog.</p></div><a href="/market-blog/" target="_blank" rel="noreferrer">View public blog</a></div>
    <div className="pm-admin-layout">
      <aside className="admin-panel pm-admin-list"><div className="admin-panel-head"><h2>Articles</h2><button type="button" onClick={newPost} disabled={isBusy}><FilePlus2 size={16} />New article</button></div>
        {isLoading && <p className="admin-notice">Loading articles…</p>}
        {!isLoading && posts.length === 0 && <p className="admin-notice">No articles yet. Start with a draft.</p>}
        <p className="pm-admin-list-note">Reads count article opens once per browser tab.</p>
        <div className="pm-admin-posts">{posts.map(post => <button key={post.id} type="button" className={form.id === post.id ? "selected" : ""} onClick={() => edit(post)} disabled={isBusy}><span>{post.title || "Untitled"}</span>
          <small>{post.status === "published" ? (new Date(post.publishedAt).getTime() > Date.now() ? "Scheduled" : "Published") : "Draft"} · {(post.reads ?? 0).toLocaleString()} reads · {(post.likes ?? 0).toLocaleString()} likes</small>
          {post.status === "published" && post.publishedAt && <small>{formatDate(post.publishedAt)}</small>}
          {post.updatedAt && <small>Edited {formatDate(post.updatedAt)}</small>}</button>)}</div>
      </aside>
      <div className="admin-panel pm-admin-editor">
        <div className="admin-panel-head"><h2>{form.id ? "Edit article" : "New article"}</h2><span className={`pm-status-badge ${form.status}`}>{form.status === "published" ? "Published" : "Draft"}</span></div>
        {isPreview ? <article className="pm-admin-preview">
          {previewImage && <img src={previewImage} alt="Featured image preview" />}
          <h1>{form.title || "Article title"}</h1>
          <p className="pm-admin-date">PlasmaX · {form.publishedAt || "Publication date not set"}</p>
          <div>{(form.content || "Your article preview will appear here.").split(/\n\s*\n/).map((block, index) => <p key={index}>{block}</p>)}</div>
        </article> : <div className="pm-admin-fields">
          <label>Title<input value={form.title} maxLength={180} onChange={event => update("title", event.target.value)} placeholder="A clear article title" /></label>
          <div className="pm-admin-image">
            <label>Featured image (optional)<input type="file" accept="image/jpeg,image/png,image/webp" disabled={isBusy} onChange={event => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) void upload(file);
            }} /></label>
            <small>{isUploading ? "Optimizing and uploading…" : "JPEG, PNG or WebP · Saved as WebP"}</small>
            {previewImage && <div><img src={previewImage} alt="Current featured image" /><button type="button" className="pm-admin-secondary" disabled={isBusy} onClick={() => update("featuredImage", "")}>Remove image</button></div>}
          </div>
          <label>Publication date<input type="datetime-local" value={form.publishedAt} onChange={event => update("publishedAt", event.target.value)} /></label>
          <label className="pm-content-field">Article content<textarea value={form.content} maxLength={30000} onChange={event => update("content", event.target.value)} placeholder="Write the article here. Separate paragraphs with a blank line." rows={15} /><small>{form.content.length.toLocaleString()} / 30,000 characters · Plain text paragraphs</small></label>
        </div>}
        {notice && <p className="pm-admin-notice" role="status">{notice}</p>}
        <div className="pm-admin-actions">
          <button type="button" className="pm-admin-secondary" onClick={() => setIsPreview(value => !value)}><Eye size={16} />{isPreview ? "Back to editor" : "Preview"}</button>
          <button type="button" className="pm-admin-secondary" onClick={() => void submit("save")} disabled={isBusy}><Save size={16} />{form.status === "published" ? "Save changes" : "Save draft"}</button>
          {form.status === "published" ? <button type="button" className="pm-admin-secondary" onClick={() => void submit("unpublish")} disabled={isBusy}><Undo2 size={16} />Unpublish</button> : <button type="button" className="pm-admin-primary" onClick={() => void submit("publish")} disabled={isBusy}><Send size={16} />Publish</button>}
          {form.status === "published" && form.slug && <a className="pm-admin-secondary" href={`/market-blog/${encodeURIComponent(form.slug)}`} target="_blank" rel="noreferrer"><Globe2 size={16} />Open article</a>}
        </div>
      </div>
    </div>
  </section>;
}
