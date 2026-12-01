// API 클라이언트
export class ApiError extends Error {
  constructor(status, payload) {
    super(payload?.error || '요청을 처리하지 못했습니다.');
    this.status = status;
    this.payload = payload || {};
    this.code = payload?.code;
  }
}

let onUnauthorized = null;
export function setUnauthorizedHandler(fn) {
  onUnauthorized = fn;
}

async function request(method, path, body, opts = {}) {
  const res = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  let payload = null;
  const text = await res.text();
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = { error: text };
  }
  if (!res.ok) {
    if (res.status === 401 && !opts.noRedirect && onUnauthorized) onUnauthorized();
    throw new ApiError(res.status, payload);
  }
  return payload;
}

export const api = {
  get: (p) => request('GET', p),
  post: (p, b) => request('POST', p, b),
  put: (p, b) => request('PUT', p, b),
  patch: (p, b) => request('PATCH', p, b),
  del: (p) => request('DELETE', p),
};

export const apiPublic = {
  get: (p) => request('GET', p, null, { noRedirect: true }),
  post: (p, b) => request('POST', p, b, { noRedirect: true }),
};
