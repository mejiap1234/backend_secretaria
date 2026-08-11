-- ESQUEMA SIMPLE PARA SECRETARÍA
-- Es seguro ejecutarlo sobre la base anterior: usa IF NOT EXISTS y no borra datos.

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  email VARCHAR(180) UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role VARCHAR(30) NOT NULL DEFAULT 'secretary',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE users ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE TABLE IF NOT EXISTS participants (
  id SERIAL PRIMARY KEY,
  full_name VARCHAR(160) NOT NULL,
  phone VARCHAR(40),
  address VARCHAR(240),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS raffle_numbers (
  number INTEGER PRIMARY KEY CHECK (number BETWEEN 0 AND 99),
  participant_id INTEGER REFERENCES participants(id) ON DELETE SET NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'available' CHECK (status IN ('available','reserved','paid')),
  price NUMERIC(14,2) NOT NULL DEFAULT 0,
  reserved_at TIMESTAMPTZ,
  paid_at TIMESTAMPTZ,
  notes TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS meetings (
  id SERIAL PRIMARY KEY,
  title VARCHAR(180) NOT NULL,
  meeting_date DATE NOT NULL DEFAULT CURRENT_DATE,
  meeting_time TIME,
  location VARCHAR(220),
  attendees TEXT,
  topics TEXT,
  decisions TEXT,
  commitments TEXT,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS activities (
  id SERIAL PRIMARY KEY,
  title VARCHAR(180) NOT NULL,
  description TEXT,
  activity_date DATE,
  status VARCHAR(30) NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','in_progress','completed','cancelled')),
  responsible VARCHAR(160),
  budget NUMERIC(14,2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS tasks (
  id SERIAL PRIMARY KEY,
  title VARCHAR(180) NOT NULL,
  description TEXT,
  status VARCHAR(30) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','in_progress','done')),
  priority VARCHAR(20) NOT NULL DEFAULT 'medium' CHECK (priority IN ('low','medium','high')),
  due_date DATE,
  responsible VARCHAR(160),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS secretary_notes (
  id SERIAL PRIMARY KEY,
  title VARCHAR(180) NOT NULL,
  content TEXT NOT NULL,
  category VARCHAR(100),
  is_important BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Por compatibilidad con versiones anteriores que ya tenían estas tablas.
ALTER TABLE meetings ADD COLUMN IF NOT EXISTS meeting_time TIME;
ALTER TABLE meetings ADD COLUMN IF NOT EXISTS location VARCHAR(220);
ALTER TABLE meetings ADD COLUMN IF NOT EXISTS attendees TEXT;
ALTER TABLE meetings ADD COLUMN IF NOT EXISTS topics TEXT;
ALTER TABLE meetings ADD COLUMN IF NOT EXISTS decisions TEXT;
ALTER TABLE meetings ADD COLUMN IF NOT EXISTS commitments TEXT;
ALTER TABLE meetings ADD COLUMN IF NOT EXISTS notes TEXT;
ALTER TABLE meetings ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE activities ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE secretary_notes ADD COLUMN IF NOT EXISTS category VARCHAR(100);
ALTER TABLE secretary_notes ADD COLUMN IF NOT EXISTS is_important BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE secretary_notes ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_participants_name ON participants (LOWER(full_name));
CREATE INDEX IF NOT EXISTS idx_raffle_participant ON raffle_numbers (participant_id);
CREATE INDEX IF NOT EXISTS idx_meetings_date ON meetings (meeting_date DESC);
CREATE INDEX IF NOT EXISTS idx_activities_date ON activities (activity_date);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks (status);
CREATE INDEX IF NOT EXISTS idx_notes_created ON secretary_notes (created_at DESC);
