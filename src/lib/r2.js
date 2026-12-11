import { newId } from "./util.js";

/**
 * File storage with two interchangeable backends:
 *   • Workers KV  (binding FILES_KV) — free, no card needed. Default. Max 25 MB per file.
 *   • R2          (binding FILES)    — optional upgrade for bigger files / Range requests.
 * If an R2 binding exists it is used; otherwise KV.
 */
export const KV_MAX_BYTES = 24 * 1024 * 1024; // KV hard limit is 25 MiB per value
export const R2_MAX_BYTES = 60 * 1024 * 1024; // multipart bodies are buffered in Worker memory

export const maxUploadBytes = (env) => (env.FILES ? R2_MAX_BYTES : KV_MAX_BYTES);

/** Streams a stored file. R2 supports Range/conditional requests; KV returns the whole file. */
export async function serveR2(c, key, { disposition, cache = "private, max-age=0", contentType } = {}) {
  if (!key) return null;
  const env = c.env;

  if (env.FILES) {
    const obj = await env.FILES.get(key, { range: c.req.raw.headers, onlyIf: c.req.raw.headers });
    if (!obj) return null;
    const headers = new Headers();
    obj.writeHttpMetadata(headers);
    headers.set("etag", obj.httpEtag);
    headers.set("accept-ranges", "bytes");
    headers.set("cache-control", cache);
    if (contentType && !headers.get("content-type")) headers.set("content-type", contentType);
    if (disposition) headers.set("content-disposition", disposition);
    if (!("body" in obj) || !obj.body) return new Response(null, { status: 304, headers });
    let status = 200;
    let length = obj.size;
    if (obj.range && c.req.header("range")) {
      const { offset = 0, length: len = obj.size - offset } = obj.range;
      status = 206;
      length = len;
      headers.set("content-range", `bytes ${offset}-${offset + len - 1}/${obj.size}`);
    }
    headers.set("content-length", String(length));
    return new Response(obj.body, { status, headers });
  }

  if (!env.FILES_KV) throw new Error("No file storage bound (add a FILES_KV namespace)");
  const { value, metadata } = await env.FILES_KV.getWithMetadata(key, { type: "stream" });
  if (!value) return null;
  const headers = new Headers();
  headers.set("content-type", metadata?.contentType || contentType || "application/octet-stream");
  headers.set("cache-control", cache);
  if (disposition) headers.set("content-disposition", disposition);
  return new Response(value, { status: 200, headers });
}

/** Safe Content-Disposition value (ASCII fallback + RFC 5987 UTF-8 name). */
export function contentDisposition(kind, filename) {
  const clean = String(filename).replace(/[\r\n"\\/]/g, "_");
  const ascii = clean.replace(/[^\x20-\x7e]/g, "_");
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(clean)}`;
}

export async function putUpload(env, file, prefix = "") {
  const key = `${prefix}${newId()}`;
  const type = file.type || "application/octet-stream";
  if (env.FILES) {
    await env.FILES.put(key, file.stream(), { httpMetadata: { contentType: type }, customMetadata: { originalName: file.name || "" } });
  } else if (env.FILES_KV) {
    if (file.size > KV_MAX_BYTES) throw new Error("File too large for free storage (max 24 MB)");
    await env.FILES_KV.put(key, await file.arrayBuffer(), { metadata: { contentType: type, originalName: file.name || "" } });
  } else {
    throw new Error("No file storage bound (add a FILES_KV namespace)");
  }
  return key;
}

export async function deleteKey(env, key) {
  if (!key) return;
  try {
    if (env.FILES) await env.FILES.delete(key);
    else if (env.FILES_KV) await env.FILES_KV.delete(key);
  } catch (e) {
    console.error("storage delete failed:", e.message);
  }
}
