let base = '', extra = {};
export const configure = (b, headers = {}) => { base = b; extra = headers; };          // tests only
export class ApiError extends Error { constructor(status, m) { super(m); this.status = status; } }
async function call(method, path, body, raw) {
  let r; const init = { method, headers: { ...extra }, credentials: 'same-origin' };
  if (raw) { init.body = raw; init.headers['content-type'] = 'application/octet-stream'; }
  else if (body !== undefined) { init.body = JSON.stringify(body); init.headers['content-type'] = 'application/json'; }
  try { r = await (api.fetch ?? fetch)(base + path, init); } catch { throw new ApiError(0, 'You’re offline, or deadp0et is. Check your connection.'); }
  if (method === 'GET' && r.ok && r.headers.get('content-type')?.startsWith('application/octet-stream')) return new Uint8Array(await r.arrayBuffer());
  const j = await r.json().catch(() => null);
  if (!r.ok || !j) throw new ApiError(j ? r.status : r.ok ? 0 : r.status >= 500 ? 0 : r.status, j?.error ?? 'deadp0et isn’t answering. Try again in a moment.');
  return j;
}
export const api = { fetch: null, get: (p) => call('GET', p), post: (p, b = {}) => call('POST', p, b), put: (p, b) => call('PUT', p, b), putRaw: (p, u) => call('PUT', p, undefined, u), del: (p) => call('DELETE', p) };
