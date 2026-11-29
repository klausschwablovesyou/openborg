import pg from 'pg'

export const db = new pg.Pool({ connectionString: process.env.DATABASE_URL })
db.on('error', () => console.error('Database connection lost'))

export async function migrate() {
  const client = await db.connect()
  try {
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock(4107200)')
    await client.query(`
      CREATE TABLE IF NOT EXISTS agents (
        id uuid PRIMARY KEY, name text NOT NULL, instructions text NOT NULL,
        model text NOT NULL, resolution text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS runs (
        id uuid PRIMARY KEY, agent_id uuid NOT NULL REFERENCES agents(id), prompt text NOT NULL,
        output text NOT NULL DEFAULT '', activity text[] NOT NULL DEFAULT '{}',
        status text NOT NULL CHECK (status IN ('queued','running','completed','failed','cancelled','interrupted')),
        cancel_requested boolean NOT NULL DEFAULT false, error text,
        created_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz
      );
      CREATE INDEX IF NOT EXISTS runs_agent_history ON runs (agent_id, created_at DESC);
      CREATE UNIQUE INDEX IF NOT EXISTS runs_agent_active ON runs (agent_id) WHERE status IN ('queued','running');
      CREATE TABLE IF NOT EXISTS owner_sessions (
        token_hash text PRIMARY KEY, expires_at timestamptz NOT NULL
      );
      CREATE TABLE IF NOT EXISTS owner_passkeys (
        id text PRIMARY KEY, public_key bytea NOT NULL, counter bigint NOT NULL,
        transports text[] NOT NULL, label text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS passkey_challenges (
        id uuid PRIMARY KEY, guard text NOT NULL, challenge text NOT NULL, expires_at timestamptz NOT NULL
      );
    `)
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}
