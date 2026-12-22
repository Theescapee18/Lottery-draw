const { randomBytes, createHash, scryptSync, timingSafeEqual } = require('node:crypto');
const { EventError } = require('./event-store');
const { transaction } = require('./database');

const COOKIE = 'lottery_admin';
const SESSION_MS = 12 * 60 * 60 * 1000;
const digest = text => createHash('sha256').update(text).digest('hex');
function passwordValue(value) {
  if (typeof value !== 'string' || value.length < 3 || value.length > 128) throw new EventError('密码长度应为3至128个字符');
  return value;
}
function hashPassword(value) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(passwordValue(value), salt, 64).toString('hex')}`;
}
function checkPassword(value, encoded) {
  if (typeof value !== 'string' || value.length > 128) return false;
  const [salt, hash] = encoded.split(':');
  const actual = scryptSync(value, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  return expected.length === actual.length && timingSafeEqual(actual, expected);
}
function createAuth(db, { initialPassword = process.env.ADMIN_PASSWORD || '303', clock = Date.now, secureCookies = false } = {}) {
  transaction(db, () => {
    if (!db.prepare("SELECT value FROM settings WHERE key = 'admin_password'").get()) db.prepare("INSERT INTO settings (key,value) VALUES ('admin_password',?)").run(hashPassword(initialPassword));
  });
  const passwordHash = () => db.prepare("SELECT value FROM settings WHERE key = 'admin_password'").get().value;
  function session(req) {
    const token = (req.get('Cookie') || '').split(';').map(x => x.trim()).find(x => x.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);
    if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const row = db.prepare('SELECT expires_at FROM sessions WHERE token_hash = ? AND expires_at > ?').get(digest(token), clock());
    return row ? { tokenHash: digest(token), csrfToken: digest('csrf:' + token), expiresAt: row.expires_at } : null;
  }
  function cookie(req, res, token, maxAge) {
    res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'strict', secure: secureCookies || req.secure, path: '/', maxAge });
  }
  return {
    session,
    require(req, res, next) {
      req.adminSession = session(req);
      if (!req.adminSession) return res.status(401).json({ error: '请先输入后台密码', code: 'AUTH_REQUIRED' });
      if (!['GET', 'HEAD'].includes(req.method) && req.get('X-CSRF-Token') !== req.adminSession.csrfToken) return res.status(403).json({ error: '页面验证已失效，请刷新后重试' });
      next();
    },
    login(req, res) {
      const address = req.ip;
      const timestamp = clock();
      db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(timestamp);
      db.prepare('DELETE FROM login_attempts WHERE expires_at <= ?').run(timestamp);
      const attempt = db.prepare('SELECT failures FROM login_attempts WHERE address = ?').get(address);
      if (attempt?.failures >= 8) { res.set('Retry-After', '600'); throw new EventError('密码尝试次数过多，请10分钟后重试', 429); }
      if (!checkPassword(req.body?.password, passwordHash())) {
        db.prepare('INSERT INTO login_attempts (address,failures,expires_at) VALUES (?,1,?) ON CONFLICT(address) DO UPDATE SET failures = failures + 1').run(address, timestamp + 600000);
        throw new EventError('后台密码不正确', 401);
      }
      db.prepare('DELETE FROM login_attempts WHERE address = ?').run(address);
      const old = session(req);
      if (old) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(old.tokenHash);
      const token = randomBytes(32).toString('base64url');
      db.prepare('INSERT INTO sessions (token_hash,expires_at) VALUES (?,?)').run(digest(token), timestamp + SESSION_MS);
      cookie(req, res, token, SESSION_MS);
      res.json({ authenticated: true, csrfToken: digest('csrf:' + token), expiresAt: timestamp + SESSION_MS });
    },
    logout(req, res) {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(req.adminSession.tokenHash);
      cookie(req, res, '', 0);
      res.json({ authenticated: false });
    },
    changePassword(req, res) {
      if (!checkPassword(req.body?.currentPassword, passwordHash())) throw new EventError('当前后台密码不正确');
      const hash = hashPassword(req.body?.newPassword);
      transaction(db, () => {
        db.prepare("UPDATE settings SET value = ? WHERE key = 'admin_password'").run(hash);
        db.prepare('DELETE FROM sessions').run();
      });
      cookie(req, res, '', 0);
      res.json({ authenticated: false });
    }
  };
}
module.exports = { createAuth };
