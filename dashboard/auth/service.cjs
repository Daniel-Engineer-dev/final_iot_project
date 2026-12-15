const { randomBytes, timingSafeEqual } = require('node:crypto');
const path = require('node:path');
const express = require('express');
const bcrypt = require('bcryptjs');
const { createAccountStore } = require('./store.cjs');

const sessionCookie = 'sc_session';
const csrfCookie = 'sc_csrf';
const csrfLifetime = 20 * 60 * 1000;
const loginWindow = 5 * 60 * 1000;
const bcryptCost = 12;
const dashboardHome = '/dashboard/tong-quan';
const unauthenticated = 'Hãy đăng nhập lại để tiếp tục.';
const unavailable = 'Chưa kết nối được kho tài khoản. Hãy thử lại sau.';

function token() {
  return randomBytes(32).toString('base64url');
}

function isToken(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
}

function cookieFrom(req, name) {
  const pair = (req.headers.cookie || '').split(';').map(part => part.trim()).find(part => part.startsWith(`${name}=`));
  const value = pair?.slice(name.length + 1);
  return isToken(value) ? value : null;
}

function sameToken(left, right) {
  return isToken(left) && isToken(right) && timingSafeEqual(Buffer.from(left), Buffer.from(right));
}

function username(value) {
  return typeof value === 'string' && /^[a-z0-9._-]{3,32}$/i.test(value.trim()) ? value.trim().toLowerCase() : null;
}

function password(value) {
  return typeof value === 'string' && value.length >= 8 && Buffer.byteLength(value, 'utf8') <= 72;
}

function cookieOptions(req, maxAge) {
  return { httpOnly: true, secure: req.secure, sameSite: 'lax', path: '/', maxAge };
}

function jsonError(res, status, error) {
  return res.status(status).set('Cache-Control', 'no-store').json({ error });
}

function originMatchesHost(origin, host) {
  try {
    const url = new URL(origin);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.host === host?.toLowerCase();
  } catch {
    return false;
  }
}

function createAuth({ uri, database = 'smart_classroom', directory, operatorUsername, operatorPassword,
  ttlMs = 12 * 60 * 60 * 1000 }) {
  const sessions = new Map();
  const sockets = new Map();
  const attempts = new Map();
  const operator = username(operatorUsername);
  if ((operatorUsername || operatorPassword) && (!operator || !password(operatorPassword))) {
    throw new Error('Cấu hình tài khoản điều khiển không hợp lệ.');
  }
  const store = createAccountStore({ uri, database, directory });
  let initialization;
  let dummyHash;

  function initialize() {
    initialization ??= (async () => {
      dummyHash ??= await bcrypt.hash(token(), bcryptCost);
      if (!operator) return;
      const current = await store.find(operator);
      if (current) {
        if (current.role !== 'operator') console.warn('Tên tạo sẵn cho người điều khiển đã được sử dụng. Hãy cấu hình tên khác.');
        return;
      }
      if (!await store.create({ _id: operator, role: 'operator', passwordHash: await bcrypt.hash(operatorPassword, bcryptCost),
        createdAt: new Date() })) {
        console.warn('Không tạo được tài khoản điều khiển vì tên đăng nhập vừa được sử dụng.');
      }
    })().catch(err => {
      initialization = undefined;
      throw err;
    });
    return initialization;
  }

  function revoke(id) {
    const session = sessions.get(id);
    if (!session) return;
    sessions.delete(id);
    clearTimeout(session.expiry);
    for (const socket of session.sockets) socket.disconnect(true);
  }

  function sessionById(id) {
    const session = sessions.get(id);
    if (session && session.expiresAt <= Date.now()) {
      revoke(id);
      return null;
    }
    return session || null;
  }

  function sessionFor(req) {
    return sessionById(cookieFrom(req, sessionCookie));
  }

  function signIn(req, res, account) {
    revoke(cookieFrom(req, sessionCookie));
    if (sessions.size >= 1000) revoke(sessions.keys().next().value);
    const id = token();
    const user = { username: account._id, role: account.role };
    const session = { user, csrfToken: token(), expiresAt: Date.now() + ttlMs, sockets: new Set() };
    session.expiry = setTimeout(() => revoke(id), ttlMs);
    session.expiry.unref();
    sessions.set(id, session);
    res.cookie(sessionCookie, id, cookieOptions(req, ttlMs));
    res.clearCookie(csrfCookie, cookieOptions(req));
    return res.set('Cache-Control', 'no-store').json({ user, csrfToken: session.csrfToken });
  }

  function requireUser(req, res, next) {
    const session = sessionFor(req);
    if (!session) return jsonError(res, 401, unauthenticated);
    req.classroomUser = session.user;
    res.set('Cache-Control', 'no-store');
    next();
  }

  function requireOperator(req, res, next) {
    return requireUser(req, res, () => {
      if (req.classroomUser.role !== 'operator') return jsonError(res, 403, 'Tài khoản chỉ có quyền xem.');
      next();
    });
  }

  function requireCsrf(req, res, next) {
    const expected = sessionFor(req)?.csrfToken || cookieFrom(req, csrfCookie);
    const origin = req.get('origin');
    if (origin?.toLowerCase() !== `${req.protocol}://${req.get('host')?.toLowerCase()}` ||
        !sameToken(req.get('x-csrf-token'), expected)) {
      return jsonError(res, 403, 'Yêu cầu không hợp lệ. Hãy tải lại trang và thử lại.');
    }
    next();
  }

  function limitRequests(req, res, next) {
    const key = req.ip || req.socket.remoteAddress;
    const now = Date.now();
    if (!attempts.has(key) && attempts.size >= 1000) {
      for (const [ip, entry] of attempts) if (entry.until <= now) attempts.delete(ip);
      if (attempts.size >= 1000) return jsonError(res, 429, 'Có quá nhiều yêu cầu. Hãy thử lại sau.');
    }
    let entry = attempts.get(key);
    if (!entry || entry.until <= now) {
      entry = { count: 0, until: now + loginWindow };
      attempts.set(key, entry);
    }
    if (++entry.count > 15) {
      res.set('Retry-After', String(Math.ceil((entry.until - now) / 1000)));
      return jsonError(res, 429, 'Bạn đã thử quá nhiều lần. Hãy thử lại sau vài phút.');
    }
    next();
  }

  function dashboardMiddleware(req, res, next) {
    res.set('Cache-Control', 'private, no-store');
    if (!sessionFor(req)) return res.redirect('/dang-nhap');
    next();
  }

  function ioMiddleware(socket, next) {
    const origin = socket.request.headers.origin;
    const host = socket.request.headers.host;
    const id = cookieFrom(socket.request, sessionCookie);
    const session = sessionById(id);
    if (!session || (origin && !originMatchesHost(origin, host))) return next(new Error(unauthenticated));

    socket.once('disconnect', () => {
      session.sockets.delete(socket);
      sockets.delete(socket.id);
    });
    session.sockets.add(socket);
    sockets.set(socket.id, id);
    socket.use(([event], proceed) => {
      if (!sessionById(id)) return socket.disconnect(true);
      // This dashboard sends browser actions through authenticated HTTP routes.
      if (['widget-send', 'widget-action', 'widget-change'].includes(event)) return proceed(new Error('Không hỗ trợ thao tác này.'));
      proceed();
    });
    next();
  }

  function mount(app) {
    const parse = express.json({ limit: '2kb' });
    const parseCredentials = (req, res, next) => parse(req, res, err => {
      if (err) return jsonError(res, err.status === 413 ? 413 : 400, 'Thông tin tài khoản gửi lên không hợp lệ.');
      next();
    });
    const safe = handler => async (req, res) => {
      try {
        await handler(req, res);
      } catch {
        jsonError(res, 503, unavailable);
      }
    };
    app.get('/dang-nhap', (req, res) => {
      res.set('Cache-Control', 'no-store');
      if (sessionFor(req)) return res.redirect(dashboardHome);
      res.set('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'")
        .sendFile(path.join(__dirname, 'login.html'));
    });
    for (const file of ['login.js', 'login.css']) {
      app.get(`/auth-assets/${file}`, (_req, res) => res.sendFile(path.join(__dirname, file)));
    }
    app.get('/api/auth/session', (req, res) => {
      res.set('Cache-Control', 'no-store');
      const session = sessionFor(req);
      if (session) return res.json({ user: session.user, csrfToken: session.csrfToken });
      const csrfToken = cookieFrom(req, csrfCookie) || token();
      res.cookie(csrfCookie, csrfToken, cookieOptions(req, csrfLifetime));
      res.json({ user: null, csrfToken });
    });
    app.post('/api/auth/register', requireCsrf, limitRequests, parseCredentials, safe(async (req, res) => {
      const name = username(req.body?.username);
      const secret = req.body?.password;
      if (!name || !password(secret) || req.body?.confirmation !== secret) {
        return jsonError(res, 400, 'Kiểm tra tên đăng nhập, độ dài mật khẩu và phần xác nhận.');
      }
      await initialize();
      if (name === operator || await store.find(name)) return jsonError(res, 409, 'Tên đăng nhập đã được sử dụng.');
      const account = { _id: name, role: 'viewer', passwordHash: await bcrypt.hash(secret, bcryptCost), createdAt: new Date() };
      if (!await store.create(account)) return jsonError(res, 409, 'Tên đăng nhập đã được sử dụng.');
      return signIn(req, res.status(201), account);
    }));
    app.post('/api/auth/login', requireCsrf, limitRequests, parseCredentials, safe(async (req, res) => {
      const name = username(req.body?.username);
      const secret = req.body?.password;
      if (!name || !password(secret)) return jsonError(res, 401, 'Tên đăng nhập hoặc mật khẩu chưa đúng.');
      await initialize();
      const account = await store.find(name);
      if (!await bcrypt.compare(secret, account?.passwordHash || dummyHash) ||
          !account || !['operator', 'viewer'].includes(account.role)) {
        return jsonError(res, 401, 'Tên đăng nhập hoặc mật khẩu chưa đúng.');
      }
      return signIn(req, res, account);
    }));
    app.post('/api/auth/logout', requireUser, requireCsrf, (req, res) => {
      revoke(cookieFrom(req, sessionCookie));
      res.clearCookie(sessionCookie, cookieOptions(req));
      res.clearCookie(csrfCookie, cookieOptions(req));
      res.status(204).end();
    });
  }

  return { mount, requireUser, requireOperator, requireCsrf, dashboardMiddleware, ioMiddleware,
    roleForSocket: socket => sessionById(sockets.get(socket))?.user.role,
    async close() {
      for (const id of sessions.keys()) revoke(id);
      await store.close();
    } };
}

module.exports = { createAuth };
