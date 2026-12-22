const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const ExcelJS = require('exceljs');
const { createApp } = require('../lan-app');

async function setup(t, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lottery-http-'));
  const staticDir = path.join(dir, 'dist'); fs.mkdirSync(staticDir); fs.writeFileSync(path.join(staticDir, 'index.html'), '<html>SPA</html>');
  const app = createApp({ dataFile: path.join(dir, 'lottery.sqlite'), legacyFile: null, staticDir, initialPassword: '303', ...options });
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { await new Promise(resolve => server.close(resolve)); app.locals.store.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  let cookie = '', csrf = '';
  async function request(route, body, method = body === undefined ? 'GET' : 'POST', { authenticated = true, headers = {} } = {}) {
    const response = await fetch(base + route, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(authenticated && cookie ? { Cookie: cookie, 'X-CSRF-Token': csrf } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await response.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
    if (route === '/api/auth/login' && response.ok) { cookie = response.headers.get('set-cookie').split(';')[0]; csrf = data.csrfToken; }
    return { response, data };
  }
  const login = () => request('/api/auth/login', { password: '303' });
  return { dir, app, base, request, login, credentials: () => ({ cookie, csrf }) };
}
const add = (request, eventId, i = 1, name = '李四') => request('/api/public/register', { eventId, name, studentId: String(i).padStart(10, '0') }, 'POST', { authenticated: false });

test('backend uses password only, hides all management data without login, and sets an HttpOnly session', async t => {
  const { request, login, app } = await setup(t);
  for (const route of ['/api/admin/events', '/api/admin/status', '/api/admin/backup', '/api/admin/export?kind=participants']) assert.equal((await request(route)).response.status, 401);
  assert.equal((await request('/api/auth/session')).data.authenticated, false);
  assert.equal((await request('/api/auth/login', { password: 'wrong' })).response.status, 401);
  const logged = await login(); assert.equal(logged.response.status, 200);
  assert.match(logged.response.headers.get('set-cookie'), /HttpOnly/i); assert.match(logged.response.headers.get('set-cookie'), /SameSite=Strict/i);
  assert.equal((await request('/api/auth/session')).data.authenticated, true);
  assert.equal((await request('/api/admin/events')).data.events.length, 1);
  const saved = app.locals.store.db.prepare("SELECT value FROM settings WHERE key = 'admin_password'").get().value;
  assert.notEqual(saved, '303'); assert.ok(saved.includes(':'));
  const publicStatus = await request('/api/public/status?event=' + app.locals.store.listEvents()[0].id, undefined, 'GET', { authenticated: false });
  assert.deepEqual(Object.keys(publicStatus.data).sort(), ['count', 'event']);
});

test('10 digit duplicate IDs fail in one activity, same ID succeeds in a different activity, including stale pages', async t => {
  const { request, login } = await setup(t); await login();
  const a = (await request('/api/admin/events')).data.events[0].id;
  const b = (await request('/api/admin/events', { title: '第二场' })).data.event.id;
  const results = await Promise.all(Array.from({ length: 8 }, () => add(request, a)));
  assert.equal(results.filter(r => r.response.status === 201).length, 1);
  assert.equal(results.filter(r => r.response.status === 409).length, 7);
  assert.equal((await add(request, b)).response.status, 201);
  for (const studentId of ['123', '12345678901', '123456789X', 1234567890, '１２３４５６７８９０']) assert.equal((await request('/api/public/register', { eventId: a, name: '同学', studentId })).response.status, 400);
  const s = (await request('/api/admin/status?event=' + a)).data;
  assert.equal(s.participants[0].studentId, '0000000001');
  const receipt = s.participants[0].id;
  assert.equal((await request(`/api/public/status?event=${a}&receipt=${receipt}`, undefined, 'GET', { authenticated: false })).data.participant.name, '李四');
  await request('/api/admin/registration', { eventId: a, open: false });
  assert.equal((await add(request, a, 2)).response.status, 409);
  assert.equal((await add(request, b, 2)).response.status, 201);
  assert.equal((await request('/api/admin/registration', { open: false })).response.status, 400);
  assert.equal((await request('/api/admin/status?event=' + b)).data.event.registrationOpen, true);
  assert.equal((await request('/api/admin/status?event=missing')).response.status, 404);
});

test('management mutations require a current session, same origin and CSRF token; old bypass routes are gone', async t => {
  const { request, login, base } = await setup(t); await login();
  assert.equal((await request('/api/admin/events', { title: 'CSRF' }, 'POST', { headers: { 'X-CSRF-Token': '' } })).response.status, 403);
  assert.equal((await request('/api/admin/events', { title: 'foreign' }, 'POST', { headers: { Origin: 'https://evil.example' } })).response.status, 403);
  assert.equal((await request('/api/admin/events', { title: 'null' }, 'POST', { headers: { Origin: 'null' } })).response.status, 403);
  assert.equal((await request('/api/admin/events', { title: 'cross-site' }, 'POST', { headers: { 'Sec-Fetch-Site': 'cross-site' } })).response.status, 403);
  assert.equal((await request('/api/admin/events', { title: 'allowed' }, 'POST', { headers: { Origin: base } })).response.status, 201);
  assert.equal((await request('/api/auth/login', { password: '303' }, 'POST', { headers: { Origin: 'https://evil.example' } })).response.status, 403);
  for (const route of ['/getUsers', '/getTempData', '/saveData', '/reset', '/export']) assert.equal((await request(route, {})).response.status, 404);
  await request('/api/auth/logout', {});
  assert.equal((await request('/api/admin/events')).response.status, 401);
});

test('draw retries return one result and never alter another activity; export preserves student text and escapes formulas', async t => {
  const { request, login, base, credentials } = await setup(t); await login();
  const a = (await request('/api/admin/events')).data.events[0].id;
  const b = (await request('/api/admin/events', { title: '独立活动' })).data.event.id;
  await add(request, a, 1, '=SUM(1,2)'); await add(request, a, 2); await add(request, b);
  const s = (await request('/api/admin/registration', { eventId: a, open: false })).data;
  const intent = { eventId: a, drawGeneration: s.event.drawGeneration, prizeType: 1, count: 1, requestId: 'same-round' };
  const draws = await Promise.all(Array.from({ length: 8 }, () => request('/api/admin/draw', intent)));
  assert.ok(draws.every(r => r.response.status === 200)); assert.equal(new Set(draws.map(r => r.data.round.id)).size, 1);
  assert.equal((await request('/api/admin/status?event=' + b)).data.rounds.length, 0);
  for (const kind of ['participants', 'winners']) {
    const res = await fetch(`${base}/api/admin/export?kind=${kind}&event=${a}`, { headers: { Cookie: credentials().cookie } });
    assert.equal(res.status, 200); const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await res.arrayBuffer());
    const sheet = wb.worksheets[0]; assert.equal(sheet.getCell('C1').value, '学号'); assert.equal(typeof sheet.getCell('C2').value, 'string'); assert.match(sheet.getCell('C2').value, /^0\d{9}$/);
    if (kind === 'participants') assert.equal(sheet.getCell('B2').value, "'=SUM(1,2)");
  }
  const backup = (await request('/api/admin/backup')).data;
  assert.equal(backup.events.length, 2); assert.equal(JSON.stringify(backup).includes('admin_password'), false);
});

test('deletion invalidates only the selected QR, checks version, and does not leak roster data', async t => {
  const { request, login } = await setup(t); await login();
  const id = (await request('/api/admin/events')).data.events[0].id;
  const other = (await request('/api/admin/events', { title: '保留' })).data.event.id;
  const before = (await request('/api/admin/status?event=' + id)).data;
  await add(request, id); await add(request, other);
  assert.equal((await request('/api/admin/events/' + id, { confirmTitle: before.event.title, expectedVersion: before.version }, 'DELETE')).response.status, 409);
  const s = (await request('/api/admin/status?event=' + id)).data;
  assert.equal((await request('/api/admin/events/' + id, { confirmTitle: s.event.title, expectedVersion: s.version }, 'DELETE')).response.status, 200);
  assert.equal((await request('/api/public/status?event=' + id, undefined, 'GET', { authenticated: false })).response.status, 404);
  assert.equal((await add(request, id, 2)).response.status, 404);
  const pub = (await request('/api/public/status?event=' + other, undefined, 'GET', { authenticated: false })).data;
  assert.equal(pub.count, 1); assert.equal(pub.participants, undefined);
});

test('password changes revoke every session; login throttling works without an account name', async t => {
  const { request, login } = await setup(t); await login();
  assert.equal((await request('/api/auth/password', { currentPassword: 'wrong', newPassword: 'new303' })).response.status, 400);
  assert.equal((await request('/api/auth/password', { currentPassword: '303', newPassword: 'new303' })).response.status, 200);
  assert.equal((await request('/api/admin/events')).response.status, 401);
  assert.equal((await request('/api/auth/login', { password: '303' })).response.status, 401);
  assert.equal((await request('/api/auth/login', { password: 'new303' })).response.status, 200);
  for (let i = 0; i < 8; i++) assert.equal((await request('/api/auth/login', { password: 'bad' })).response.status, 401);
  assert.equal((await request('/api/auth/login', { password: 'new303' })).response.status, 429);
});

test('public URL config, proxy HTTPS cookie, static boundaries and malformed requests', async t => {
  const { request, login } = await setup(t, { trustProxy: true });
  const logged = await request('/api/auth/login', { password: '303' }, 'POST', { headers: { 'X-Forwarded-Proto': 'https' } });
  assert.match(logged.response.headers.get('set-cookie'), /Secure/); await login();
  assert.equal((await request('/api/admin/settings', { publicBaseUrl: 'javascript:bad' })).response.status, 400);
  assert.equal((await request('/api/admin/settings', { publicBaseUrl: 'https://lottery.example.com/path' })).response.status, 400);
  assert.equal((await request('/api/admin/settings', { publicBaseUrl: 'https://lottery.example.com/' })).data.publicBaseUrl, 'https://lottery.example.com');
  for (const route of ['/server/data/lottery.sqlite', '/data/lottery.sqlite', '/.env', '/server/auth.js', '/package.json']) assert.equal((await request(route)).response.status, 404);
  for (const route of ['/', '/join', '/display']) assert.match((await request(route)).data, /SPA/);
  assert.equal((await request('/health')).data.ok, true);
  assert.equal((await request('/api/public/status?event[]=bad')).response.status, 400);
});

test('configured HTTPS domain sets secure cookies without trusting container peers or arbitrary forwarded headers', async t => {
  const { request } = await setup(t, { publicBaseUrl: 'https://lottery.example.com', trustProxy: false });
  const logged = await request('/api/auth/login', { password: '303' }, 'POST', { headers: { Origin: 'https://lottery.example.com', 'X-Forwarded-Proto': 'http' } });
  assert.equal(logged.response.status, 200); assert.match(logged.response.headers.get('set-cookie'), /Secure/);
  assert.equal((await request('/api/admin/settings')).data.environmentManaged, true);
  assert.equal((await request('/api/admin/settings', { publicBaseUrl: 'https://other.example.com' }, 'POST', { headers: { Origin: 'https://lottery.example.com' } })).response.status, 400);
});
