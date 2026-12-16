/**
 * GRAVIX sync server: a Cloudflare Worker.
 *
 * Needs two settings in Cloudflare:
 *   DB         a D1 database binding (the tables are created automatically)
 *   ADMIN_KEY  a secret: your private admin key, used to sign in and to make keys for friends
 *
 * Every person signs in with their own key and can only read and write their own data.
 * Keys are stored only as SHA-256 hashes, so even the database does not hold the keys themselves.
 */

const MAX_BODY = 1_500_000; // about 1.5 MB of workout data per person

export default {
  async fetch(req, env) {
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, PUT, POST, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Max-Age': '86400',
    };
    const json = (status, body) =>
      new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    try {
      const url = new URL(req.url);
      const path = url.pathname.replace(/\/+$/, '') || '/';

      if (path === '/') return json(200, { ok: true, app: 'GRAVIX', setup: !!(env.DB && env.ADMIN_KEY && env.ADMIN_KEY.length >= 16) });
      if (!env.DB) return json(500, { error: 'not_setup', message: 'The DB database binding is missing.' });
      if (!env.ADMIN_KEY || env.ADMIN_KEY.length < 16) return json(500, { error: 'not_setup', message: 'The ADMIN_KEY secret is missing or shorter than 16 characters.' });

      await ensureTables(env.DB);

      // who is this?
      const auth = req.headers.get('Authorization') || '';
      const key = normaliseKey(auth.startsWith('Bearer ') ? auth.slice(7) : '');
      if (!key) return json(401, { error: 'no_key' });
      const isAdmin = safeEqual(key, normaliseKey(env.ADMIN_KEY));
      const hash = await sha256(key);
      let me;
      if (isAdmin) {
        me = { hash, name: 'Admin', admin: true };
      } else {
        const row = await env.DB.prepare('SELECT name, disabled FROM keys WHERE hash = ?').bind(hash).first();
        if (!row) return json(401, { error: 'bad_key' });
        if (row.disabled) return json(403, { error: 'disabled' });
        me = { hash, name: row.name, admin: false };
      }

      // ----- everyone -----
      if (path === '/me' && req.method === 'GET') {
        if (!isAdmin) await env.DB.prepare('UPDATE keys SET last_seen = ? WHERE hash = ?').bind(Date.now(), hash).run();
        return json(200, { name: me.name, admin: me.admin });
      }

      if (path === '/data' && req.method === 'GET') {
        const row = await env.DB.prepare('SELECT body, updated FROM data WHERE hash = ?').bind(hash).first();
        return json(200, row ? { body: JSON.parse(row.body), updated: row.updated } : { body: null, updated: 0 });
      }

      if (path === '/data' && req.method === 'PUT') {
        const text = await req.text();
        if (text.length > MAX_BODY) return json(413, { error: 'too_big' });
        let input;
        try { input = JSON.parse(text); } catch { return json(400, { error: 'bad_json' }); }
        if (!input || typeof input.body !== 'object' || input.body === null) return json(400, { error: 'bad_body' });
        const base = Number(input.base) || 0;
        const cur = await env.DB.prepare('SELECT body, updated FROM data WHERE hash = ?').bind(hash).first();
        // someone else (another device) saved since this device last read: send back theirs to merge
        if (cur && cur.updated !== base) return json(409, { body: JSON.parse(cur.body), updated: cur.updated });
        const updated = Math.max(Date.now(), (cur?.updated || 0) + 1);
        const body = JSON.stringify(input.body);
        if (cur) {
          const r = await env.DB.prepare('UPDATE data SET body = ?, updated = ? WHERE hash = ? AND updated = ?').bind(body, updated, hash, base).run();
          if (!r.meta.changes) {
            const now = await env.DB.prepare('SELECT body, updated FROM data WHERE hash = ?').bind(hash).first();
            return json(409, { body: JSON.parse(now.body), updated: now.updated });
          }
        } else {
          await env.DB.prepare('INSERT INTO data (hash, body, updated) VALUES (?, ?, ?) ON CONFLICT(hash) DO NOTHING').bind(hash, body, updated).run();
        }
        return json(200, { updated });
      }

      // ----- admin only -----
      if (path.startsWith('/admin')) {
        if (!isAdmin) return json(403, { error: 'not_admin' });

        if (path === '/admin/keys' && req.method === 'GET') {
          const { results } = await env.DB.prepare(
            `SELECT k.hash, k.name, k.created, k.disabled, k.last_seen, d.updated AS data_updated, length(d.body) AS data_size
             FROM keys k LEFT JOIN data d ON d.hash = k.hash ORDER BY k.created DESC`).all();
          return json(200, { keys: results.map(r => ({ id: r.hash.slice(0, 16), name: r.name, created: r.created, disabled: !!r.disabled, lastSeen: r.last_seen, dataUpdated: r.data_updated, dataSize: r.data_size })) });
        }

        if (path === '/admin/keys' && req.method === 'POST') {
          let input = {};
          try { input = await req.json(); } catch {}
          const name = String(input.name || '').trim().slice(0, 40);
          if (!name) return json(400, { error: 'name_required' });
          const newKey = makeKey();
          await env.DB.prepare('INSERT INTO keys (hash, name, created, disabled) VALUES (?, ?, ?, 0)').bind(await sha256(newKey), name, Date.now()).run();
          return json(201, { key: newKey, name });
        }

        const m = path.match(/^\/admin\/keys\/([0-9a-f]{16})(\/(disable|enable))?$/);
        if (m) {
          const row = await env.DB.prepare('SELECT hash FROM keys WHERE substr(hash, 1, 16) = ?').bind(m[1]).first();
          if (!row) return json(404, { error: 'not_found' });
          if (req.method === 'POST' && m[3]) {
            await env.DB.prepare('UPDATE keys SET disabled = ? WHERE hash = ?').bind(m[3] === 'disable' ? 1 : 0, row.hash).run();
            return json(200, { ok: true });
          }
          if (req.method === 'DELETE' && !m[2]) {
            await env.DB.batch([
              env.DB.prepare('DELETE FROM data WHERE hash = ?').bind(row.hash),
              env.DB.prepare('DELETE FROM keys WHERE hash = ?').bind(row.hash),
            ]);
            return json(200, { ok: true });
          }
        }
      }

      return json(404, { error: 'not_found' });
    } catch (e) {
      return json(500, { error: 'server_error', message: String(e && e.message || e) });
    }
  },
};

let tablesReady = false;
async function ensureTables(db) {
  if (tablesReady) return;
  await db.batch([
    db.prepare('CREATE TABLE IF NOT EXISTS keys (hash TEXT PRIMARY KEY, name TEXT NOT NULL, created INTEGER NOT NULL, disabled INTEGER NOT NULL DEFAULT 0, last_seen INTEGER)'),
    db.prepare('CREATE TABLE IF NOT EXISTS data (hash TEXT PRIMARY KEY, body TEXT NOT NULL, updated INTEGER NOT NULL)'),
  ]);
  tablesReady = true;
}

function normaliseKey(k) {
  const s = String(k || '').trim();
  // friend keys are not case sensitive and spaces are ignored
  return /^grvx/i.test(s) ? s.toUpperCase().replace(/\s+/g, '') : s;
}

// Friend keys look like GRVX-7KQ2-M9XD-4TRH-PZ3C-W8NF (100 random bits). Letters that look alike are left out.
const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
function makeKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  let s = '';
  for (const b of bytes) s += ALPHABET[b % 32];
  return 'GRVX-' + s.match(/.{4}/g).join('-');
}

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}
