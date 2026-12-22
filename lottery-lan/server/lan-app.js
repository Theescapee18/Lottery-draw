const express = require('express');
const path = require('node:path');
const os = require('node:os');
const ExcelJS = require('exceljs');
const { EventStore, EventError } = require('./event-store');
const { createAuth } = require('./auth');

const isLoopback = address => ['::1', '127.0.0.1', '::ffff:127.0.0.1'].includes(address);
function networkInfo(port, eventId, interfaces = os.networkInterfaces()) {
  const joinPath = `/join?event=${encodeURIComponent(eventId || '')}`;
  const addresses = [];
  for (const [name, list] of Object.entries(interfaces)) for (const item of list || []) {
    if ((item.family === 'IPv4' || item.family === 4) && !item.internal) addresses.push({ name, address: item.address, joinUrl: `http://${item.address}:${port}${joinPath}` });
  }
  return { port, addresses, joinPath };
}
function normalizeBaseUrl(value) {
  if (value === '' || value === undefined) return '';
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error();
    return url.origin;
  } catch { throw new EventError('请输入完整网站地址，例如 https://lottery.example.com，不要包含页面路径'); }
}
const excelSafe = value => typeof value === 'string' && /^[\s]*[=+\-@]/.test(value) ? `'${value}` : value;
async function excelBuffer(snapshot, kind) {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(kind === 'participants' ? '报名名单' : '中奖名单');
  const legacy = snapshot.participants.some(p => p.legacyContact) || snapshot.rounds.some(r => r.winners.some(p => p.legacyContact));
  const header = kind === 'participants' ? ['编号', '姓名', '学号', '报名时间'] : ['奖项', '姓名', '学号', '轮次', '抽奖时间'];
  if (legacy) header.push('旧版联系方式（待补学号）');
  sheet.addRow(header);
  const rows = kind === 'participants'
    ? snapshot.participants.map(p => [...[p.id, p.name, p.studentId || '', p.joinedAt], ...(legacy ? [p.legacyContact || ''] : [])])
    : snapshot.rounds.flatMap(r => r.winners.map(p => [...[r.prizeName, p.name, p.studentId || '', r.id, r.createdAt], ...(legacy ? [p.legacyContact || ''] : [])]));
  rows.forEach(row => sheet.addRow(row.map(excelSafe)));
  sheet.getRow(1).font = { bold: true };
  sheet.columns.forEach((column, i) => { column.width = [38, 24, 20, 38, 28, 28][i]; });
  sheet.getColumn(3).numFmt = '@';
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

function createApp({ dataFile, legacyFile, staticDir = path.join(__dirname, '..', 'product', 'dist'), store = new EventStore({ dataFile, legacyFile }), initialPassword, publicBaseUrl = process.env.PUBLIC_BASE_URL || '', trustProxy = process.env.TRUST_PROXY === '1' } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', trustProxy ? 'loopback' : false);
  app.locals.store = store;
  const configuredOrigin = normalizeBaseUrl(publicBaseUrl);
  const auth = createAuth(store.db, { initialPassword, secureCookies: configuredOrigin.startsWith('https:') });
  const route = handler => (req, res, next) => Promise.resolve().then(() => handler(req, res)).catch(next);
  function sameOrigin(req, res, next) {
    if (['GET', 'HEAD'].includes(req.method)) return next();
    const origin = req.get('Origin');
    const expected = configuredOrigin || `${req.protocol}://${req.get('Host')}`;
    if ((origin && origin !== expected) || req.get('Sec-Fetch-Site') === 'cross-site') return res.status(403).json({ error: '不允许跨站管理操作' });
    if (!req.is('application/json')) return res.status(415).json({ error: '请使用JSON请求' });
    next();
  }
  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Referrer-Policy', 'same-origin');
    res.set('X-Frame-Options', 'DENY');
    if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
    next();
  });
  app.use(express.json({ limit: '32kb', strict: true }));
  app.get('/health', (req, res) => { store.db.prepare('SELECT 1').get(); res.json({ ok: true }); });
  app.get('/api/auth/session', (req, res) => {
    const session = auth.session(req);
    res.json(session ? { authenticated: true, csrfToken: session.csrfToken, expiresAt: session.expiresAt } : { authenticated: false });
  });
  app.post('/api/auth/login', sameOrigin, route(auth.login));
  app.post('/api/auth/logout', sameOrigin, auth.require, route(auth.logout));
  app.post('/api/auth/password', sameOrigin, auth.require, route(auth.changePassword));
  app.get('/api/public/status', route((req, res) => res.json(store.publicStatus(req.query.event, req.query.receipt))));
  const registrationAttempts = new Map();
  app.post('/api/public/register', route(async (req, res) => {
    const timestamp = Date.now();
    if (registrationAttempts.size > 10000) for (const [ip, entry] of registrationAttempts) if (entry.until < timestamp) registrationAttempts.delete(ip);
    let entry = registrationAttempts.get(req.ip);
    if (!entry || entry.until < timestamp) registrationAttempts.set(req.ip, entry = { count: 0, until: timestamp + 60000 });
    // Shared campus Wi-Fi often presents one IP; allow ordinary group sign-in.
    if (++entry.count > 600) { res.set('Retry-After', '60'); throw new EventError('提交过于频繁，请稍后重试', 429); }
    res.status(201).json(await store.register(req.body));
  }));
  app.use('/api/admin', sameOrigin, auth.require);
  app.get('/api/admin/events', (req, res) => res.json({ events: store.listEvents() }));
  app.post('/api/admin/events', route(async (req, res) => res.status(201).json(await store.createEvent(req.body))));
  app.delete('/api/admin/events/:eventId', route(async (req, res) => res.json(await store.deleteEvent(req.params.eventId, req.body))));
  app.get('/api/admin/status', route((req, res) => {
    if (!req.query.event) throw new EventError('请选择活动');
    res.json(store.snapshot(req.query.event));
  }));
  app.post('/api/admin/registration', route(async (req, res) => res.json(await store.setRegistration(req.body?.eventId, req.body?.open))));
  app.post('/api/admin/config', route(async (req, res) => res.json(await store.configure(req.body?.eventId, req.body))));
  app.delete('/api/admin/participants/:id', route(async (req, res) => res.json(await store.removeParticipant(req.body?.eventId, req.params.id))));
  app.post('/api/admin/draw', route(async (req, res) => res.json(await store.draw(req.body))));
  app.post('/api/admin/reset', route(async (req, res) => res.json(await store.reset(req.body?.eventId, req.body))));
  function settings() {
    const saved = store.db.prepare("SELECT value FROM settings WHERE key = 'public_base_url'").get()?.value || '';
    return { publicBaseUrl: configuredOrigin || saved, environmentManaged: !!configuredOrigin };
  }
  app.get('/api/admin/settings', (req, res) => res.json(settings()));
  app.post('/api/admin/settings', route((req, res) => {
    if (configuredOrigin) throw new EventError('网站地址已由服务器环境变量配置，请在服务器修改');
    const value = normalizeBaseUrl(req.body?.publicBaseUrl);
    store.db.prepare("INSERT INTO settings (key,value) VALUES ('public_base_url',?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(value);
    res.json(settings());
  }));
  app.get('/api/admin/network', (req, res) => res.json({ ...networkInfo(req.socket.localPort, req.query.event), ...settings() }));
  app.get('/api/admin/export', route(async (req, res) => {
    const kind = req.query.kind;
    if (!['participants', 'winners'].includes(kind)) throw new EventError('导出类型不正确');
    if (!req.query.event) throw new EventError('请选择导出的活动');
    const buffer = await excelBuffer(store.snapshot(req.query.event), kind);
    res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.set('Content-Disposition', `attachment; filename="lottery-${kind}.xlsx"`);
    res.send(buffer);
  }));
  app.get('/api/admin/backup', route((req, res) => {
    res.set('Content-Disposition', 'attachment; filename="lottery-backup.json"');
    res.json(store.backup());
  }));
  const absoluteStatic = path.resolve(staticDir);
  app.use(express.static(absoluteStatic, { index: false, dotfiles: 'deny', redirect: false }));
  app.get(['/', '/admin', '/join', '/display'], (req, res, next) => res.sendFile(path.join(absoluteStatic, 'index.html'), error => error ? next(error) : undefined));
  app.use((req, res) => res.status(404).json({ error: '接口或页面不存在' }));
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const status = err instanceof EventError ? err.status : err.type === 'entity.parse.failed' ? 400 : err.type === 'entity.too.large' ? 413 : err.status === 404 ? 404 : 500;
    if (status === 500) console.error('[lottery] 请求失败:', err.message);
    res.status(status).json({ error: err instanceof EventError ? err.message : status === 400 ? '请求格式不正确' : status === 413 ? '请求内容过大' : status === 404 ? '页面尚未构建或不存在' : '保存或处理失败，请重试' });
  });
  return app;
}
module.exports = { createApp, isLoopback, networkInfo, excelBuffer, normalizeBaseUrl };
