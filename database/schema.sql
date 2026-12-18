-- Secret Santa multi-class database (plain PostgreSQL / Neon).
-- The Node server (server.js) also creates these tables automatically on startup.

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
  mode text not null default 'draw' check (mode in ('draw','instant'))
);
