import { newId } from "./util.js";

/** Streams an R2 object with Range / conditional-request support (needed for in-browser PDF preview). */
export async function serveR2(c, key, { disposition, cache = "private, max-age=0", contentType } = {}) {
  if (!key) return null;
  const obj = await c.env.FILES.get(key, { range: c.req.raw.headers, onlyIf: c.req.raw.headers });
  if (!obj) return null;

  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set("etag", obj.httpEtag);
  headers.set("accept-ranges", "bytes");
  headers.set("cache-control", cache);
  if (contentType && !headers.get("content-type")) headers.set("content-type", contentType);
  if (disposition) headers.set("content-disposition", disposition);

  if (!("body" in obj) || !obj.body) return new Response(null, { status: 304, headers }); // precondition not met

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

/** Safe Content-Disposition value (ASCII fallback + RFC 5987 UTF-8 name). */
export function contentDisposition(kind, filename) {
  const clean = String(filename).replace(/[\r\n"\\/]/g, "_");
  const ascii = clean.replace(/[^\x20-\x7e]/g, "_");
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(clean)}`;
}

export async function putUpload(env, file, prefix = "") {
  const key = `${prefix}${newId()}`;
  await env.FILES.put(key, file.stream(), {
    httpMetadata: { contentType: file.type || "application/octet-stream" },
    customMetadata: { originalName: file.name || "" },
  });
  return key;
}

export async function deleteKey(env, key) {
  if (!key) return;
  try {
    await env.FILES.delete(key);
  } catch (e) {
    console.error("R2 delete failed:", e.message);
  }
}
