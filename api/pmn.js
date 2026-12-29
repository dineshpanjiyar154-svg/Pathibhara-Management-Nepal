// Backend for the Vercel copy of the site. On claude.ai the page uses the artifact
// runtime instead and never calls this.
//
// Needs, in Vercel > Project > Settings:
//   - a Blob store connected to the project (Storage tab); this sets BLOB_READ_WRITE_TOKEN
//   - STAFF_KEY: the office access code that staff type on the staff page
// Optional:
//   - ANTHROPIC_API_KEY: turns on automatic reading of bill photos
//   - ANTHROPIC_MODEL: model for bill reading (default claude-sonnet-5-5)
//   - SESSION_SECRET: key that signs client sessions (defaults to the Blob token)
import { put, list, del } from '@vercel/blob';
import crypto from 'node:crypto';

const P = 'pmn/';
const HOUR = 3600000;
const PBK = 210000;

class E extends Error {
  constructor(status, code, message) { super(message || code); this.status = status; this.code = code; }
}

const need = (v, name) => { if (!v) throw new E(501, 'not_configured', `${name} is not set up in Vercel yet.`); return v; };
const secret = () => process.env.SESSION_SECRET || need(process.env.BLOB_READ_WRITE_TOKEN, 'Blob storage');
const ctEq = (a, b) => { a = Buffer.from(String(a)); b = Buffer.from(String(b)); return a.length === b.length && crypto.timingSafeEqual(a, b); };

/* ---- sessions: signed tokens, no server state ---- */
function sign(o) {
  const p = Buffer.from(JSON.stringify(o)).toString('base64url');
  return p + '.' + crypto.createHmac('sha256', secret()).update(p).digest('base64url');
}
function verify(t) {
  const [p, s] = String(t || '').split('.');
  if (!p || !s) return null;
  if (!ctEq(s, crypto.createHmac('sha256', secret()).update(p).digest('base64url'))) return null;
  try { const o = JSON.parse(Buffer.from(p, 'base64url').toString()); return o.exp > Date.now() ? o : null; } catch { return null; }
}
function asStaff(req) {
  const k = need(process.env.STAFF_KEY, 'The office access code (STAFF_KEY)');
  const g = req.headers['x-office-key'];
  if (!g || !ctEq(g, k)) throw new E(401, 'unauthorized', 'The office access code is not correct.');
}
function asClient(req) {
  const o = verify(String(req.headers.authorization || '').replace(/^Bearer\s+/i, ''));
  if (!o || o.t !== 'c') throw new E(401, 'unauthorized', 'Your session has ended. Please sign in again.');
  return o;
}

/* ---- passwords: same PBKDF2 format the page makes ---- */
const pbk = (pw, salt, it) => crypto.pbkdf2Sync(String(pw), String(salt), it, 32, 'sha256').toString('hex');
const legacy = (salt, pw) => crypto.createHash('sha256').update(salt + '|' + pw).digest('hex');
function ckPw(rec, pw) {
  if (!rec || !rec.hash || !rec.salt || !pw) return false;
  const h = rec.alg ? pbk(pw, rec.salt, Math.min(Math.max(+rec.it || PBK, 1000), 1000000)) : legacy(rec.salt, pw);
  return ctEq(h, rec.hash);
}
const pwFields = n => n && n.alg === 'pbkdf2-sha256' && /^[0-9a-f]{32}$/.test(n.salt) && /^[0-9a-f]{64}$/.test(n.hash) && +n.it >= 100000 && +n.it <= 1000000;

/* ---- records in Blob: each record is a folder; a write adds a new file and removes the old ones ---- */
async function listAll(prefix) {
  const out = []; let cursor;
  do { const r = await list({ prefix, cursor, limit: 1000 }); out.push(...r.blobs); cursor = r.hasMore ? r.cursor : null; } while (cursor);
  return out;
}
const newest = blobs => blobs.slice().sort((a, b) => new Date(b.uploadedAt) - new Date(a.uploadedAt))[0];
async function readUrl(url) { const r = await fetch(url, { cache: 'no-store' }); if (!r.ok) throw new E(502, 'storage_error', 'Stored data could not be read.'); return r.json(); }
async function getRec(prefix) { const b = await listAll(prefix); return b.length ? readUrl(newest(b).url) : null; }
async function setRec(prefix, data) {
  const old = await listAll(prefix);
  const b = await put(prefix + 'r.json', JSON.stringify(data), { access: 'public', addRandomSuffix: true, contentType: 'application/json', cacheControlMaxAge: 60 });
  const stale = old.map(x => x.url).filter(u => u !== b.url);
  if (stale.length) await del(stale);
}
async function delRec(prefix) { const b = await listAll(prefix); if (b.length) await del(b.map(x => x.url)); }
async function readAll(prefix, depth) {
  const groups = {};
  for (const b of await listAll(prefix)) {
    const parts = b.pathname.slice(prefix.length).split('/');
    if (parts.length !== depth + 1) continue;
    const k = parts.slice(0, depth).join('/');
    if (!groups[k] || new Date(b.uploadedAt) > new Date(groups[k].uploadedAt)) groups[k] = b;
  }
  const keys = Object.keys(groups);
  const vals = await Promise.all(keys.map(k => readUrl(groups[k].url).catch(() => null)));
  return keys.map((k, i) => [k.split('/'), vals[i]]).filter(x => x[1]);
}

const ID = /^[a-z0-9._-]{3,60}$/;
const cid = id => { const s = String(id || '').trim().toLowerCase(); if (!ID.test(s)) throw new E(400, 'bad_request', 'User ID is not valid.'); return s; };
const cPath = id => `${P}clients/${cid(id)}/`;
const pub = c => { if (!c) return null; const { salt, hash, fails, lockUntil, ...rest } = c; return rest; };
const str = (v, n = 200) => String(v ?? '').slice(0, n);

const billPrompt = today => `You are an experienced accountant in Nepal. Read the attached photo of a VAT bill (tax invoice) very carefully, including small print, handwriting, stamps, and Nepali (Devanagari) text and digits. Today is ${today} BS.
Return only JSON with exactly these keys:
{"is_bill":true,"bill_no":"","date_bs":"YYYY-MM-DD","date_ad":"YYYY-MM-DD","seller_name":"","seller_pan":"","buyer_name":"","buyer_pan":"","items":[{"description":"","qty":0,"rate":0,"amount":0}],"taxable_amount":0,"vat_rate":13,"vat_amount":0,"total":0,"confidence":"high","notes":""}
Rules:
- is_bill is false if the image is not a bill, invoice or receipt.
- seller is the business that issued the bill (name and PAN printed at the top); buyer is the customer ("Buyer's name", "Name", "Purchaser's PAN").
- PAN / VAT numbers have 9 digits; write them with Latin digits and no spaces. Convert all Nepali digits to Latin digits.
- Write names in English letters as printed; transliterate Nepali names.
- taxable_amount is the amount before VAT, after any discount. Put non-taxable or exempt amounts in notes, not in taxable_amount.
- vat_rate is a percentage (usually 13). total is the grand total including VAT.
- Dates on Nepali bills are usually in Bikram Sambat (year 2070 to 2090): put them in date_bs. Put Gregorian dates (year 2000 to 2040) in date_ad. Leave a date "" if it is not on the bill.
- Amounts are plain numbers without commas. Use "" or 0 for anything you cannot read; never guess.
- confidence is high, medium or low for how sure you are of the key figures. notes: one or two short sentences about anything unclear, otherwise "".`;

const IMG = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

async function run(action, b, req) {
  need(process.env.BLOB_READ_WRITE_TOKEN, 'Blob storage');
  switch (action) {
    case 'staff.ping': asStaff(req); await list({ prefix: P, limit: 1 }); return { ok: true };

    /* client accounts, managed by staff */
    case 'client.list': asStaff(req); return { clients: (await readAll(`${P}clients/`, 1)).map(([, c]) => pub(c)) };
    case 'client.get': asStaff(req); return { client: pub(await getRec(cPath(b.id))) };
    case 'client.put': {
      asStaff(req);
      const c = b.client || {}, path = cPath(c.id), old = await getRec(path);
      if (b.create && old) throw new E(409, 'taken', 'That user ID is already taken.');
      const rec = { ...(old || {}), id: cid(c.id), firm: str(c.firm, 160), pan: str(c.pan, 9), mobile: str(c.mobile, 20), at: +c.at || (old && old.at) || Date.now(), by: str(c.by, 60) };
      for (const k of ['pwAt', 'pwBy']) if (c[k] != null) rec[k] = c[k];
      if (c.hash) { if (!pwFields(c)) throw new E(400, 'bad_request', 'Password data is not valid.'); Object.assign(rec, { alg: c.alg, it: +c.it, salt: c.salt, hash: c.hash, fails: 0, lockUntil: 0 }); }
      if (!rec.hash) throw new E(400, 'bad_request', 'A password is needed for a new client.');
      await setRec(path, rec); return { client: pub(rec) };
    }
    case 'client.del': asStaff(req); await delRec(cPath(b.id)); return { ok: true };

    /* client sign in and password change */
    case 'client.login': {
      const path = cPath(b.id), c = await getRec(path), now = Date.now();
      if (c && c.lockUntil > now) throw new E(429, 'locked', `Too many failed attempts. Try again in ${Math.ceil((c.lockUntil - now) / 60000)} minutes.`);
      if (!c || !ckPw(c, b.pw)) {
        if (c) { c.fails = (c.fails || 0) + 1; if (c.fails % 5 === 0) c.lockUntil = now + Math.min(60, 5 * 2 ** (c.fails / 5 - 1)) * 60000; await setRec(path, c); }
        throw new E(401, 'wrong_password', 'User ID or password is not correct.');
      }
      if (c.fails || c.lockUntil) { c.fails = 0; c.lockUntil = 0; await setRec(path, c); }
      return { token: sign({ t: 'c', id: c.id, exp: now + 8 * HOUR }), client: { id: c.id, firm: c.firm, pan: c.pan, mobile: c.mobile || '' } };
    }
    case 'client.setpw': {
      const o = asClient(req), path = cPath(o.id), c = await getRec(path);
      if (!c) throw new E(404, 'not_found', 'Your account could not be found. Contact our office.');
      if (!ckPw(c, b.cur)) throw new E(403, 'wrong_password', 'Your current password is not correct.');
      if (!pwFields(b.next)) throw new E(400, 'bad_request', 'Password data is not valid.');
      Object.assign(c, { alg: b.next.alg, it: +b.next.it, salt: b.next.salt, hash: b.next.hash, pwAt: Date.now(), pwBy: 'client', fails: 0, lockUntil: 0 });
      await setRec(path, c); return { ok: true };
    }

    /* VAT submissions */
    case 'sub.photo': {
      const o = asClient(req), ext = IMG[b.type];
      if (!ext) throw new E(400, 'bad_request', 'Photos must be JPG, PNG or WebP.');
      const buf = Buffer.from(String(b.data || ''), 'base64');
      if (!buf.length || buf.length > 4 * 1024 * 1024) throw new E(413, 'too_large', 'The photo is too large.');
      const r = await put(`${P}photos/${o.id}/bill.${ext}`, buf, { access: 'public', addRandomSuffix: true, contentType: b.type });
      return { url: r.url };
    }
    case 'sub.add': {
      const o = asClient(req), s = b.sub || {};
      if (!(await getRec(cPath(o.id)))) throw new E(403, 'no_account', 'Your account is no longer active. Contact our office.');
      if (JSON.stringify(s).length > 400000) throw new E(413, 'too_large', 'Too many bills in one submission.');
      const imgs = (Array.isArray(s.images) ? s.images : []).slice(0, 60)
        .filter(i => i && /^https:\/\/[a-z0-9.-]+\.blob\.vercel-storage\.com\//.test(i.url) && new URL(i.url).pathname.startsWith(`/${P}photos/${o.id}/`))
        .map(i => ({ url: i.url, name: str(i.name, 120), type: i.type === 'purchase' ? 'purchase' : 'sales' }));
      const at = Date.now(), id = at.toString(36) + crypto.randomBytes(4).toString('hex');
      const rec = { ...s, images: imgs, client: o.id, status: 'Received', at };
      await setRec(`${P}subs/${o.id}/${id}/`, rec); return { id };
    }
    case 'sub.list': asStaff(req); return { subs: (await readAll(`${P}subs/`, 2)).map(([[uid, id], x]) => ({ ...x, uid, id })) };
    case 'sub.status': {
      asStaff(req);
      if (!['Received', 'Entered in IRD'].includes(b.status)) throw new E(400, 'bad_request', 'Unknown status.');
      if (!ID.test(String(b.uid)) || !/^[a-z0-9]{6,40}$/.test(String(b.id))) throw new E(400, 'bad_request', 'Unknown submission.');
      const path = `${P}subs/${b.uid}/${b.id}/`, x = await getRec(path);
      if (!x) throw new E(404, 'not_found', 'Submission not found.');
      x.status = b.status; await setRec(path, x); return { ok: true };
    }

    /* automatic bill reading (only if an Anthropic API key is set) */
    case 'bill.read': {
      try { asClient(req); } catch { asStaff(req); }
      const key = process.env.ANTHROPIC_API_KEY;
      if (!key) throw new E(501, 'not_configured', 'Automatic bill reading is not set up on this website.');
      if (!IMG[b.type]) throw new E(400, 'bad_request', 'Photos must be JPG, PNG or WebP.');
      const today = /^\d{4}-\d{2}-\d{2}$/.test(b.today) ? b.today : '';
      const r = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5', max_tokens: 3000,
          messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: b.type, data: String(b.data || '') } }, { type: 'text', text: billPrompt(today) }] }] })
      });
      if (!r.ok) throw new E(502, r.status === 429 ? 'rate_limited' : 'read_failed', 'The bill could not be read.');
      const t = ((await r.json()).content || []).filter(x => x.type === 'text').map(x => x.text).join('');
      const m = t.match(/\{[\s\S]*\}/);
      try { return { bill: JSON.parse(m[0]) }; } catch { throw new E(502, 'read_failed', 'The bill could not be read.'); }
    }
  }
  throw new E(400, 'bad_request', 'Unknown action.');
}

export default async function handler(req, res) {
  res.setHeader('cache-control', 'no-store');
  if (req.method !== 'POST') { res.status(405).json({ error: 'Use POST.', code: 'method' }); return; }
  try {
    const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    res.status(200).json(await run(String(b.action || ''), b, req));
  } catch (e) {
    const known = e instanceof E;
    if (!known) console.error(e);
    res.status(known ? e.status : 500).json({ error: known ? e.message : 'Server error.', code: known ? e.code : 'server_error' });
  }
}
