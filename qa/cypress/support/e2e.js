// Every network call to the (fake) Supabase host is stubbed here; nothing real is contacted.
const SB = 'http://127.0.0.1:54321';
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const IPAD_UA = 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

export const VIEWPORTS = [
  { name: 'mobile-iphone-x', preset: 'iphone-x', ua: IPHONE_UA, phoneOrTablet: true },
  { name: 'tablet-ipad-2', preset: 'ipad-2', ua: IPAD_UA, phoneOrTablet: true },
  { name: 'desktop-1280x800', size: [1280, 800], ua: null, phoneOrTablet: false },
];

export function setViewport(vp) {
  if (vp.preset) cy.viewport(vp.preset); else cy.viewport(vp.size[0], vp.size[1]);
}

const b64 = (o) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const fakeJwt = () => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: 'u-1', role: 'authenticated', exp: 4102444800 })}.sig`;

/** Stub everything: auth, REST tables, RPCs, edge functions, realtime. role = 'student' | 'admin' | null (signed out). */
export function stubBackend({ role = null, tables = {}, rpc = {} } = {}) {
  cy.intercept({ url: `${SB}/**` }, (req) => {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/rest/v1/rpc/')) {
      const name = url.pathname.split('/').pop();
      return req.reply({ statusCode: 200, body: name in rpc ? rpc[name] : null });
    }
    if (url.pathname.startsWith('/rest/v1/')) {
      const table = url.pathname.split('/').pop();
      const rows = tables[table] ?? [];
      const wantsObject = String(req.headers.accept || '').includes('vnd.pgrst.object');
      if (table === 'users' && role) return req.reply({ statusCode: 200, body: wantsObject ? tables.users?.[0] ?? me(role) : [me(role)] });
      return req.reply({ statusCode: 200, body: wantsObject ? rows[0] ?? null : rows });
    }
    if (url.pathname.startsWith('/auth/v1/user')) return req.reply({ statusCode: 200, body: authUser(role) });
    return req.reply({ statusCode: 200, body: {} });
  }).as('supabase');
}

const authUser = (role) => ({ id: 'u-1', aud: 'authenticated', role: 'authenticated', email: `${role}@college.test`, app_metadata: {}, user_metadata: { full_name: 'Test User' }, created_at: '2026-01-01T00:00:00Z' });
const me = (role) => ({ id: 'u-1', email: `${role}@college.test`, role, user_name: 'Test User', user_avatar: null });

/** Pre-seed a signed-in supabase-js session in localStorage (key = sb-<host first label>-auth-token; host 127.0.0.1 -> "127"). */
export function visitAs(role, path, vp, opts = {}) {
  const session = {
    access_token: fakeJwt(), refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: 4102444800,
    user: authUser(role),
  };
  cy.visit(path, {
    onBeforeLoad(win) {
      if (role) win.localStorage.setItem('sb-127-auth-token', JSON.stringify(session));
      if (vp?.ua) Object.defineProperty(win.navigator, 'userAgent', { get: () => vp.ua });
      if (vp?.ua) Object.defineProperty(win.navigator, 'maxTouchPoints', { get: () => 5 });
      opts.onBeforeLoad?.(win);
    },
  });
}
