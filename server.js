import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import {
  authenticate,
  databases,
  DatabaseQueryError,
  deleteRow,
  getTableWorkspace,
  insertRow,
  updateRow
} from './database.js';
import { crudPage, loginPage } from './views.js';

const app = express();
const port = Number(process.env.PORT || 3000);
const host = '127.0.0.1';
const trustedHosts = new Set([host + ':' + port, 'localhost:' + port]);
const allowedHosts = process.env.ALLOWED_HOSTS
  ? new Set(process.env.ALLOWED_HOSTS.split(',').map((h) => h.trim()).filter(Boolean))
  : null;
const isVercel = Boolean(process.env.VERCEL);
const cookieName = 'soporte.sid';
const sessionTtlMs = 30 * 60 * 1000;

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT debe ser un puerto válido.');
}

const sessionSecret = process.env.SESSION_SECRET?.trim() || '';
const sessionKey = sessionSecret
  ? createHash('sha256').update(sessionSecret, 'utf8').digest()
  : (isVercel ? null : randomBytes(32));

if (isVercel || process.env.TRUST_PROXY === '1') {
  app.set('trust proxy', 1);
}

function isSecureRequest(req) {
  const forwarded = req.get('x-forwarded-proto')?.split(',')[0].trim();
  return req.secure || forwarded === 'https';
}

function parseCookies(header) {
  const cookies = {};
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    try {
      cookies[key] = decodeURIComponent(rawVal);
    } catch {
      cookies[key] = rawVal;
    }
  }
  return cookies;
}

function encryptSession(data) {
  const iv = randomBytes(12);
  const payload = JSON.stringify({
    user: data.user,
    credentials: data.credentials,
    ...(data.flash ? { flash: data.flash } : {}),
    exp: Date.now() + sessionTtlMs
  });
  const cipher = createCipheriv('aes-256-gcm', sessionKey, iv);
  const encrypted = Buffer.concat([cipher.update(payload, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

function decryptSession(token) {
  if (!sessionKey || typeof token !== 'string' || !token) return {};
  const parts = token.split('.');
  if (parts.length !== 3) return {};
  try {
    const iv = Buffer.from(parts[0], 'base64url');
    const tag = Buffer.from(parts[1], 'base64url');
    const encrypted = Buffer.from(parts[2], 'base64url');
    if (iv.length !== 12 || tag.length !== 16 || encrypted.length === 0) return {};

    const decipher = createDecipheriv('aes-256-gcm', sessionKey, iv, { authTagLength: 16 });
    decipher.setAuthTag(tag);
    const json = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(json);
    if (!parsed || typeof parsed.exp !== 'number' || parsed.exp <= Date.now()) return {};
    if (!parsed.user || !parsed.credentials) return {};
    return { user: parsed.user, credentials: parsed.credentials, flash: parsed.flash ?? null };
  } catch {
    return {};
  }
}

function commitSession(req, res) {
  if (!sessionKey) return;
  const secure = isSecureRequest(req);
  if (!req.session?.user || !req.session?.credentials) {
    if (req.cookies?.[cookieName]) {
      res.clearCookie(cookieName, { httpOnly: true, sameSite: 'lax', path: '/', secure });
    }
    return;
  }
  res.cookie(cookieName, encryptSession(req.session), {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: sessionTtlMs,
    secure
  });
}

app.disable('x-powered-by');
app.use((req, res, next) => {
  const hostHeader = req.get('host');
  if (allowedHosts) {
    if (!allowedHosts.has(hostHeader)) return res.sendStatus(400);
  } else if (isVercel) {
    if (!hostHeader || !/^[a-z0-9.-]+(?::\d+)?$/i.test(hostHeader)) return res.sendStatus(400);
  } else if (!trustedHosts.has(hostHeader)) {
    return res.sendStatus(400);
  }

  res.set({
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; style-src 'self'; script-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    'Referrer-Policy': 'same-origin',
    'X-Content-Type-Options': 'nosniff'
  });

  if (req.method === 'POST') {
    const expectedOrigin = `${isSecureRequest(req) ? 'https' : 'http'}://${hostHeader}`;
    if (req.get('origin') !== expectedOrigin) {
      return res.sendStatus(403);
    }
  }
  next();
});

const publicDir = fileURLToPath(new URL('./public/', import.meta.url));
app.use(express.static(publicDir));
app.use('/assets', express.static(publicDir));
app.use(express.urlencoded({ extended: false, limit: '256kb', parameterLimit: 200 }));
app.use((req, _res, next) => {
  req.cookies = parseCookies(req.headers.cookie);
  req.session = decryptSession(req.cookies[cookieName]);
  next();
});

const loginLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  limit: 12,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (_req, res) => res.status(429).send(loginPage({
    message: 'Hubo demasiados intentos. Espera unos minutos y vuelve a intentarlo.'
  }))
});

function requireSession(req, res, next) {
  if (!req.session.user || !req.session.credentials) {
    return res.redirect('/');
  }
  next();
}

function setFlash(req, type, message) {
  req.session.flash = { type, message };
}

function consumeFlash(req) {
  const flash = req.session.flash ?? null;
  delete req.session.flash;
  return flash;
}

function buildSessionUrl(query = {}) {
  const params = new URLSearchParams();
  if (query.tabla) params.set('tabla', String(query.tabla));
  if (query.pagina && Number(query.pagina) > 1) params.set('pagina', String(query.pagina));
  if (query.q) params.set('q', String(query.q));
  if (query.orden) params.set('orden', String(query.orden));
  if (query.dir === 'desc') params.set('dir', 'desc');
  if (query.nuevo === '1') params.set('nuevo', '1');
  if (query.editar) params.set('editar', String(query.editar));
  const qs = params.toString();
  return qs ? `/sesion?${qs}` : '/sesion';
}

function saveAndRedirect(req, res, url) {
  commitSession(req, res);
  res.redirect(303, url);
}

app.get('/', (req, res) => {
  if (!sessionKey) {
    return res.status(503).send(loginPage({
      message: 'Falta configurar la variable de entorno SESSION_SECRET en Vercel.'
    }));
  }
  if (req.session.user && req.session.credentials) return res.redirect('/sesion');
  res.send(loginPage());
});

app.post('/login', loginLimiter, async (req, res) => {
  if (!sessionKey) {
    return res.status(503).send(loginPage({
      message: 'Falta configurar la variable de entorno SESSION_SECRET en Vercel.'
    }));
  }
  if (req.session.user && req.session.credentials) return res.redirect(303, '/sesion');

  const { username: input, password, database } = req.body ?? {};
  const username = typeof input === 'string' ? input : '';
  const selected = databases.includes(database) ? database : '';
  if (!username.trim() || username.length > 128 || typeof password !== 'string' ||
      !password || password.length > 128 || !selected) {
    return res.status(400).send(loginPage({
      username,
      database: selected,
      message: 'Completa el usuario, la contraseña y la base de datos.'
    }));
  }

  let user;
  try {
    user = await authenticate(username, password, selected);
  } catch {
    return res.status(503).send(loginPage({
      username,
      database: selected,
      message: 'No se pudo conectar a SQL Server. Vuelve a intentarlo en unos minutos.'
    }));
  }

  if (!user) {
    return res.status(401).send(loginPage({
      username,
      database: selected,
      message: 'Verifica tus credenciales y que tengas acceso a la base seleccionada.'
    }));
  }

  req.session = {
    user,
    credentials: { username, password }
  };
  saveAndRedirect(req, res, '/sesion');
});

app.get('/sesion', requireSession, async (req, res) => {
  const { username, password } = req.session.credentials;
  const { database } = req.session.user;
  const flash = consumeFlash(req);
  const query = req.query ?? {};

  try {
    const workspace = await getTableWorkspace(username, password, database, query.tabla, {
      page: query.pagina,
      search: query.q,
      sortColumn: query.orden,
      sortDir: query.dir,
      editKey: query.editar
    });

    commitSession(req, res);
    res.send(crudPage({
      user: req.session.user,
      databases,
      workspace,
      flash,
      isNew: query.nuevo === '1'
    }));
  } catch (error) {
    const message = error instanceof DatabaseQueryError
      ? error.message
      : 'No se pudo consultar la base de datos en SQL Server.';
    commitSession(req, res);
    res.status(error instanceof DatabaseQueryError ? 400 : 503).send(crudPage({
      user: req.session.user,
      databases,
      workspace: { tables: [], selected: null, rows: [], totalRows: 0, page: 1, totalPages: 1, search: '', sortColumn: '', sortDir: 'asc', editRow: null, editKey: '', editError: '' },
      flash: { type: 'error', message },
      isNew: false
    }));
  }
});

app.post('/sesion/base', requireSession, async (req, res) => {
  const targetDb = typeof req.body?.database === 'string' ? req.body.database : '';
  if (!databases.includes(targetDb)) {
    setFlash(req, 'error', 'Base de datos no válida.');
    return saveAndRedirect(req, res, '/sesion');
  }
  if (targetDb === req.session.user.database) {
    return saveAndRedirect(req, res, '/sesion');
  }

  const { username, password } = req.session.credentials;
  try {
    const verified = await authenticate(username, password, targetDb);
    if (!verified) {
      setFlash(req, 'error', `Tu cuenta no tiene acceso a la base "${targetDb}".`);
      return saveAndRedirect(req, res, '/sesion');
    }
    req.session.user = verified;
    setFlash(req, 'success', `Base activa cambiada a "${targetDb}".`);
    return saveAndRedirect(req, res, '/sesion');
  } catch {
    setFlash(req, 'error', 'No se pudo conectar a SQL Server para cambiar de base.');
    return saveAndRedirect(req, res, '/sesion');
  }
});

app.post('/sesion/crear', requireSession, async (req, res) => {
  const { username, password } = req.session.credentials;
  const { database } = req.session.user;
  const tableName = typeof req.body?._table === 'string' ? req.body._table : '';

  try {
    await insertRow(username, password, database, tableName, req.body);
    setFlash(req, 'success', 'Registro creado correctamente.');
    return saveAndRedirect(req, res, buildSessionUrl({
      tabla: tableName,
      q: req.body?._q,
      orden: req.body?._orden,
      dir: req.body?._dir
    }));
  } catch (error) {
    setFlash(req, 'error', error instanceof DatabaseQueryError ? error.message : 'No se pudo crear el registro.');
    return saveAndRedirect(req, res, buildSessionUrl({
      tabla: tableName,
      pagina: req.body?._pagina,
      q: req.body?._q,
      orden: req.body?._orden,
      dir: req.body?._dir,
      nuevo: '1'
    }));
  }
});

app.post('/sesion/actualizar', requireSession, async (req, res) => {
  const { username, password } = req.session.credentials;
  const { database } = req.session.user;
  const tableName = typeof req.body?._table === 'string' ? req.body._table : '';
  const keyToken = typeof req.body?._key === 'string' ? req.body._key : '';

  try {
    const updated = await updateRow(username, password, database, tableName, keyToken, req.body);
    setFlash(req, updated > 0 ? 'success' : 'error', updated > 0
      ? 'Registro actualizado correctamente.'
      : 'No se encontró el registro para actualizar.');
    return saveAndRedirect(req, res, buildSessionUrl({
      tabla: tableName,
      pagina: req.body?._pagina,
      q: req.body?._q,
      orden: req.body?._orden,
      dir: req.body?._dir
    }));
  } catch (error) {
    setFlash(req, 'error', error instanceof DatabaseQueryError ? error.message : 'No se pudo actualizar el registro.');
    return saveAndRedirect(req, res, buildSessionUrl({
      tabla: tableName,
      pagina: req.body?._pagina,
      q: req.body?._q,
      orden: req.body?._orden,
      dir: req.body?._dir,
      editar: keyToken
    }));
  }
});

app.post('/sesion/eliminar', requireSession, async (req, res) => {
  const { username, password } = req.session.credentials;
  const { database } = req.session.user;
  const tableName = typeof req.body?._table === 'string' ? req.body._table : '';
  const keyToken = typeof req.body?._key === 'string' ? req.body._key : '';

  try {
    const deleted = await deleteRow(username, password, database, tableName, keyToken);
    setFlash(req, deleted > 0 ? 'success' : 'error', deleted > 0
      ? 'Registro eliminado correctamente.'
      : 'No se encontró el registro para eliminar.');
  } catch (error) {
    setFlash(req, 'error', error instanceof DatabaseQueryError ? error.message : 'No se pudo eliminar el registro.');
  }

  return saveAndRedirect(req, res, buildSessionUrl({
    tabla: tableName,
    pagina: req.body?._pagina,
    q: req.body?._q,
    orden: req.body?._orden,
    dir: req.body?._dir
  }));
});

app.post('/logout', (req, res) => {
  req.session = {};
  res.clearCookie(cookieName, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: isSecureRequest(req)
  });
  res.redirect(303, '/');
});

app.use((error, _req, res, _next) => {
  if (error.status === 413) return res.sendStatus(413);
  if (error.status === 400) return res.sendStatus(400);
  res.sendStatus(500);
});

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (!isVercel && isDirectRun) {
  app.listen(port, host, (error) => {
    if (error) {
      const message = error.code === 'EADDRINUSE'
        ? 'El puerto ' + port + ' está en uso. Puedes cambiar PORT en .env.'
        : 'No se pudo abrir el servidor local. ' + error.message;
      console.error(message);
      process.exitCode = 1;
      return;
    }
    console.log('Soporte de decisiones disponible en http://' + host + ':' + port);
  });
}

export default app;
