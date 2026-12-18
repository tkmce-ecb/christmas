
import 'dotenv/config';
import express from 'express';
import pg from 'pg';
import crypto from 'crypto';
import path from 'path';
import dns from 'dns';
import net from 'node:net';
import { fileURLToPath } from 'url';

const { Pool } = pg;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();

// Express 4 async error handling
for (const method of ['get', 'post']) {
  const original = app[method].bind(app);
  app[method] = (route, ...handlers) =>
    original(route, ...handlers.map(handler =>
      (req, res, next) =>
        Promise.resolve()
          .then(() => handler(req, res, next))
          .catch(next)
    ));
}

// Local networking workaround
if (!process.env.VERCEL) {
  dns.setDefaultResultOrder('ipv4first');
  net.setDefaultAutoSelectFamily(false);
}

// Neon PostgreSQL connection
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 5,
  connectionTimeoutMillis: 15000,
  idleTimeoutMillis: 10000,
});

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

function tokenHash(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function makeToken() {
  return crypto.randomBytes(24).toString('hex');
}

function nameKey(t) {
  return (t || '')
    .replace(/\./g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

function slugify(name) {
  const base = (name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'class';

  return base + '-' + crypto.randomBytes(3).toString('hex');
}

function hashSecret(value, salt) {
  return crypto.scryptSync(String(value), salt, 32).toString('hex');
}

function verifySecret(value, salt, stored) {
  const hash = hashSecret(value, salt);

  try {
    return crypto.timingSafeEqual(
      Buffer.from(hash, 'hex'),
      Buffer.from(stored, 'hex')
    );
  } catch {
    return false;
  }
}

function cleanName(name) {
  return String(name || '').replace(/\s+/g, ' ').trim();
}

// Database initialization
async function initDb() {
  await pool.query(`
    create schema if not exists santa;

    create table if not exists santa.classes (
      id text primary key,
      name text not null,
      admin_hash text not null,
      created_at timestamptz not null default now()
    );

    create table if not exists santa.participants (
      id bigserial primary key,
      class_id text not null references santa.classes(id) on delete cascade,
      name text not null,
      name_key text not null,
      pin_hash text not null,
      failed int not null default 0,
      locked_until timestamptz,
      registered_at timestamptz not null default now(),
      unique(class_id, name_key)
    );

    create table if not exists santa.assignments (
      class_id text not null references santa.classes(id) on delete cascade,
      giver bigint not null references santa.participants(id) on delete cascade,
      receiver bigint not null references santa.participants(id) on delete cascade,
      created_at timestamptz not null default now(),
      primary key(class_id, giver),
      unique(class_id, receiver),
      check (giver <> receiver)
    );

    create table if not exists santa.settings (
      class_id text primary key references santa.classes(id) on delete cascade,
      mode text not null default 'draw'
        check (mode in ('draw','instant')),
      theme jsonb not null default '{}'::jsonb
    );

    alter table santa.settings
      add column if not exists theme jsonb
      not null default '{}'::jsonb;

    create table if not exists santa.admin_sessions (
      token_hash text primary key,
      class_id text not null references santa.classes(id) on delete cascade,
      expires_at timestamptz not null
    );

    create index if not exists admin_sessions_expiry_idx
      on santa.admin_sessions(expires_at);
  `);
}

async function getClass(classId) {
  const r = await pool.query(
    'select id, name from santa.classes where id=$1',
    [classId]
  );

  return r.rows[0] || null;
}

// Persistent admin authentication
async function requireAdmin(req, res, next) {
  try {
    const token = (req.headers.authorization || '')
      .replace(/^Bearer\s+/i, '');

    if (!/^[a-f0-9]{48}$/.test(token)) {
      return res.status(401).json({
        ok: false,
        message: 'Admin login required.'
      });
    }

    const result = await pool.query(
      `select class_id
       from santa.admin_sessions
       where token_hash=$1
       and class_id=$2
       and expires_at > now()`,
      [tokenHash(token), req.params.classId]
    );

    if (!result.rowCount) {
      return res.status(401).json({
        ok: false,
        message: 'Admin login required.'
      });
    }

    req.admin = {
      classId: result.rows[0].class_id
    };

    next();
  } catch (err) {
    next(err);
  }
}

// Create class
app.post('/api/classes', async (req, res) => {
  const name = cleanName(req.body?.name);
  const password = String(req.body?.password || '');

  if (!name) {
    return res.status(400).json({
      ok: false,
      message: 'Enter a class name.'
    });
  }

  if (password.length < 4) {
    return res.status(400).json({
      ok: false,
      message: 'Password must be at least 4 characters.'
    });
  }

  const id = slugify(name);
  const admin_hash = hashSecret(password, `class-admin:${id}`);

  await pool.query(
    'insert into santa.classes (id, name, admin_hash) values ($1,$2,$3)',
    [id, name, admin_hash]
  );

  await pool.query(
    'insert into santa.settings (class_id, mode) values ($1,$2) on conflict do nothing',
    [id, 'draw']
  );

  res.json({
    ok: true,
    classId: id,
    name,
    link: `/class.html?class=${encodeURIComponent(id)}`
  });
});

// Get class
app.get('/api/classes/:classId', async (req, res) => {
  const c = await getClass(req.params.classId);

  if (!c) {
    return res.status(404).json({
      ok: false,
      message: 'Class not found.'
    });
  }

  res.json({ ok: true, class: c });
});

// Get class theme
app.get('/api/classes/:classId/theme', async (req, res) => {
  const r = await pool.query(
    'select theme, mode from santa.settings where class_id=$1',
    [req.params.classId]
  );

  if (r.rowCount === 0) {
    const c = await getClass(req.params.classId);

    if (!c) {
      return res.status(404).json({
        ok: false,
        message: 'Class not found.'
      });
    }

    return res.json({
      ok: true,
      theme: {},
      mode: 'draw'
    });
  }

  res.json({
    ok: true,
    theme: r.rows[0].theme || {},
    mode: r.rows[0].mode || 'draw'
  });
});

// Update theme
app.post(
  '/api/classes/:classId/admin/theme',
  requireAdmin,
  async (req, res) => {
    const theme = req.body?.theme;

    if (!theme || typeof theme !== 'object' || Array.isArray(theme)) {
      return res.status(400).json({
        ok: false,
        message: 'Invalid theme.'
      });
    }

    const allowed = [
      'bg1', 'bg2', 'accent', 'berry',
      'cream', 'snow', 'subtitle', 'title'
    ];

    const clean = {};

    for (const k of allowed) {
      if (theme[k] === undefined) continue;

      if (k === 'snow') {
        clean[k] = !!theme[k];
      } else {
        clean[k] = String(theme[k]).slice(0, 200);
      }
    }

    await pool.query(
      `insert into santa.settings (class_id, mode, theme)
       values ($1,'draw',$2)
       on conflict (class_id) do update set theme=$2`,
      [req.params.classId, JSON.stringify(clean)]
    );

    res.json({ ok: true, theme: clean });
  }
);

// Student registration
app.post('/api/classes/:classId/register', async (req, res) => {
  const classId = req.params.classId;
  const name = cleanName(req.body?.name);
  const pin = String(req.body?.pin || '');

  if (!name) {
    return res.json({
      ok: false,
      message: 'Enter your name.'
    });
  }

  if (!/^\d{4,6}$/.test(pin)) {
    return res.json({
      ok: false,
      message: 'Your PIN must be 4 to 6 digits.'
    });
  }

  const client = await pool.connect();

  try {
    await client.query('begin');

    const c = await client.query(
      'select id from santa.classes where id=$1 for share',
      [classId]
    );

    if (c.rowCount === 0) {
      await client.query('rollback');

      return res.status(404).json({
        ok: false,
        message: 'Class not found.'
      });
    }

    const settings = await client.query(
      'select mode from santa.settings where class_id=$1',
      [classId]
    );

    const mode = settings.rows[0]?.mode || 'draw';

    if (mode === 'draw') {
      const any = await client.query(
        'select 1 from santa.assignments where class_id=$1 limit 1',
        [classId]
      );

      if (any.rowCount > 0) {
        await client.query('rollback');

        return res.json({
          ok: false,
          message: 'Registration is closed. The draw has already happened.'
        });
      }
    }

    const nk = nameKey(name);

    const existing = await client.query(
      'select id from santa.participants where class_id=$1 and name_key=$2',
      [classId, nk]
    );

    if (existing.rowCount > 0) {
      await client.query('rollback');

      return res.json({
        ok: false,
        message: 'This name is already registered. Log in instead, or ask the class representative to remove it.'
      });
    }

    await client.query(
      `insert into santa.participants
       (class_id, name, name_key, pin_hash)
       values ($1,$2,$3,$4)`,
      [classId, name, nk, hashSecret(pin, `pin:${classId}:${nk}`)]
    );

    await client.query('commit');

    res.json({
      ok: true,
      message: "You're in! Now log in with your name and PIN."
    });

  } catch (e) {
    await client.query('rollback');
    console.error(e);

    res.status(500).json({
      ok: false,
      message: 'Something went wrong. Please try again.'
    });

  } finally {
    client.release();
  }
});

// Student login
app.post('/api/classes/:classId/login', async (req, res) => {
  const classId = req.params.classId;
  const name = cleanName(req.body?.name);
  const pin = String(req.body?.pin || '');

  if (!name) {
    return res.json({
      ok: false,
      message: 'Enter your name.'
    });
  }

  if (!/^\d{4,6}$/.test(pin)) {
    return res.json({
      ok: false,
      message: 'Wrong PIN.'
    });
  }

  const client = await pool.connect();

  try {
    await client.query('begin');

    const c = await client.query(
      'select id from santa.classes where id=$1',
      [classId]
    );

    if (c.rowCount === 0) {
      await client.query('rollback');

      return res.status(404).json({
        ok: false,
        message: 'Class not found.'
      });
    }

    const p = await client.query(
      `select * from santa.participants
       where class_id=$1 and name_key=$2
       for update`,
      [classId, nameKey(name)]
    );

    if (p.rowCount === 0) {
      await client.query('rollback');

      return res.json({
        ok: false,
        message: 'This name has not registered yet.'
      });
    }

    const me = p.rows[0];

    if (
      me.locked_until &&
      new Date(me.locked_until) > new Date()
    ) {
      await client.query('rollback');

      return res.json({
        ok: false,
        message: 'Too many wrong PINs. Try again in 10 minutes.'
      });
    }

    if (!verifySecret(
      pin,
      `pin:${classId}:${me.name_key}`,
      me.pin_hash
    )) {
      if (me.failed >= 4) {
        await client.query(
          `update santa.participants
           set failed=0,
           locked_until=now()+interval '10 minutes'
           where id=$1`,
          [me.id]
        );
      } else {
        await client.query(
          'update santa.participants set failed=failed+1 where id=$1',
          [me.id]
        );
      }

      await client.query('commit');

      return res.json({
        ok: false,
        message: 'Wrong PIN.'
      });
    }

    await client.query(
      'update santa.participants set failed=0, locked_until=null where id=$1',
      [me.id]
    );

    const settings = await client.query(
      'select mode from santa.settings where class_id=$1',
      [classId]
    );

    const mode = settings.rows[0]?.mode || 'draw';

    const countRes = await client.query(
      'select count(*)::int as count from santa.participants where class_id=$1',
      [classId]
    );

    const count = countRes.rows[0].count;

    let friendRes = await client.query(
      'select receiver from santa.assignments where class_id=$1 and giver=$2',
      [classId, me.id]
    );

    let friendId = friendRes.rowCount
      ? friendRes.rows[0].receiver
      : null;

    if (friendId === null && mode === 'instant') {
      const waiting = await client.query(`
        select count(*)::int as n, min(p.id)::bigint as other
        from santa.participants p
        where p.class_id=$1 and p.id <> $2
        and not exists (
          select 1 from santa.assignments a
          where a.class_id=$1 and a.giver=p.id
        )
      `, [classId, me.id]);

      const othersWaiting = waiting.rows[0].n;
      const other = waiting.rows[0].other;

      const receiverTaken = other
        ? await client.query(
            'select 1 from santa.assignments where class_id=$1 and receiver=$2',
            [classId, other]
          )
        : { rowCount: 0 };

      if (
        othersWaiting === 1 &&
        other &&
        receiverTaken.rowCount === 0
      ) {
        friendId = other;
      } else {
        const pick = await client.query(`
          select p.id from santa.participants p
          where p.class_id=$1 and p.id <> $2
          and not exists (
            select 1 from santa.assignments a
            where a.class_id=$1 and a.receiver=p.id
          )
          order by random()
          limit 1
        `, [classId, me.id]);

        friendId = pick.rowCount
          ? pick.rows[0].id
          : null;
      }

      if (friendId !== null) {
        await client.query(
          `insert into santa.assignments
           (class_id,giver,receiver)
           values ($1,$2,$3)
           on conflict (class_id,giver) do nothing`,
          [classId, me.id, friendId]
        );

        const check = await client.query(
          'select receiver from santa.assignments where class_id=$1 and giver=$2',
          [classId, me.id]
        );

        friendId = check.rowCount
          ? check.rows[0].receiver
          : null;
      }
    }

    await client.query('commit');

    if (friendId === null) {
      let message;

      if (count === 1) {
        message = 'No one else has registered yet. Kindly log in again later.';
      } else if (mode === 'draw') {
        message = 'The draw has not happened yet. Kindly log in again later.';
      } else {
        message = 'No friend is free for you yet. Kindly log in again after more people register.';
      }

      return res.json({
        ok: true,
        waiting: true,
        name: me.name,
        count,
        message
      });
    }

    const fr = await client.query(
      'select name from santa.participants where id=$1',
      [friendId]
    );

    return res.json({
      ok: true,
      waiting: false,
      name: me.name,
      friend_name: fr.rows[0]?.name || 'Your friend'
    });

  } catch (e) {
    await client.query('rollback');
    console.error(e);

    res.status(500).json({
      ok: false,
      message: 'Something went wrong. Please try again.'
    });

  } finally {
    client.release();
  }
});

// Admin login
app.post('/api/classes/:classId/admin/login', async (req, res) => {
  const c = await pool.query(
    'select id, admin_hash from santa.classes where id=$1',
    [req.params.classId]
  );

  if (c.rowCount === 0) {
    return res.status(404).json({
      ok: false,
      message: 'Class not found.'
    });
  }

  const ok = verifySecret(
    String(req.body?.password || ''),
    `class-admin:${req.params.classId}`,
    c.rows[0].admin_hash
  );

  if (!ok) {
    return res.status(401).json({
      ok: false,
      message: 'Wrong password.'
    });
  }

  const token = makeToken();

  await pool.query(
    `insert into santa.admin_sessions
     (token_hash, class_id, expires_at)
     values ($1,$2,now()+interval '12 hours')`,
    [tokenHash(token), req.params.classId]
  );

  res.json({ ok: true, token });
});

// Get participants
app.get(
  '/api/classes/:classId/admin/participants',
  requireAdmin,
  async (req, res) => {
    const r = await pool.query(
      `select id, name, registered_at
       from santa.participants
       where class_id=$1
       order by registered_at asc, id asc`,
      [req.params.classId]
    );

    res.json({
      ok: true,
      participants: r.rows
    });
  }
);

// Remove participant
app.post(
  '/api/classes/:classId/admin/remove',
  requireAdmin,
  async (req, res) => {
    const id = Number(req.body?.id);
    const client = await pool.connect();

    try {
      await client.query('begin');

      await client.query(
        `delete from santa.assignments
         where class_id=$1
         and (giver=$2 or receiver=$2)`,
        [req.params.classId, id]
      );

      const r = await client.query(
        'delete from santa.participants where class_id=$1 and id=$2',
        [req.params.classId, id]
      );

      await client.query('commit');

      if (r.rowCount === 0) {
        return res.status(404).json({
          ok: false,
          message: 'Participant not found.'
        });
      }

      res.json({
        ok: true,
        message: 'Removed.'
      });

    } catch (e) {
      await client.query('rollback');

      res.status(500).json({
        ok: false,
        message: e.message
      });

    } finally {
      client.release();
    }
  }
);

// Make Secret Santa draw
app.post(
  '/api/classes/:classId/admin/draw',
  requireAdmin,
  async (req, res) => {
    const classId = req.params.classId;
    const client = await pool.connect();

    try {
      await client.query('begin');

      await client.query(
        'select pg_advisory_xact_lock(hashtext($1))',
        [classId]
      );

      const existing = await client.query(
        'select 1 from santa.assignments where class_id=$1 limit 1',
        [classId]
      );

      if (existing.rowCount > 0) {
        await client.query('rollback');

        return res.status(400).json({
          ok: false,
          message: 'Friends are already assigned. The draw was not run again.'
        });
      }

      const p = await client.query(
        'select id from santa.participants where class_id=$1',
        [classId]
      );

      const count = p.rowCount;

      if (count < 2) {
        await client.query('rollback');

        return res.status(400).json({
          ok: false,
          message: 'At least 2 people must register first.'
        });
      }

      await client.query(`
        with shuffled as (
          select id,
            row_number() over (order by random()) as pos
          from santa.participants
          where class_id=$1
        ),
        cnt as (
          select count(*)::int as n from shuffled
        )
        insert into santa.assignments
          (class_id, giver, receiver)
        select $1, g.id, r.id
        from shuffled g
        join cnt on true
        join shuffled r
          on r.pos = (g.pos % cnt.n) + 1
      `, [classId]);

      await client.query('commit');

      res.json({
        ok: true,
        message: `Draw done for ${count} people.`
      });

    } catch (e) {
      await client.query('rollback');
      console.error(e);

      res.status(500).json({
        ok: false,
        message: e.message
      });

    } finally {
      client.release();
    }
  }
);

// Clear registrations
app.post(
  '/api/classes/:classId/admin/clear',
  requireAdmin,
  async (req, res) => {
    await pool.query(
      'delete from santa.assignments where class_id=$1',
      [req.params.classId]
    );

    await pool.query(
      'delete from santa.participants where class_id=$1',
      [req.params.classId]
    );

    res.json({
      ok: true,
      message: 'Started over. All registrations and assignments erased.'
    });
  }
);

// Health check with database connectivity
app.get('/api/health', async (req, res) => {
  await pool.query('select 1');
  res.json({ ok: true });
});

// Global error handler
app.use((err, req, res, next) => {
  console.error(err);

  if (res.headersSent) {
    return next(err);
  }

  res.status(500).json({
    ok: false,
    message: 'Something went wrong. Please try again.'
  });
});

// Vercel serverless export
export default app;

// Local development server
if (!process.env.VERCEL) {
  const port = process.env.PORT || 3000;

  initDb()
    .then(() => {
      app.listen(port, '0.0.0.0', () => {
        console.log(`Secret Santa running on port ${port}`);
      });
    })
    .catch((e) => {
      console.error('DB init failed', e);
      process.exit(1);
    });
}
