const { Pool } = require('pg');
require('dotenv').config();

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' || !!process.env.NETLIFY
    ? { rejectUnauthorized: false } // Supabase usually requires SSL but might need this for simple connections
    : false,
  max: 5, // Lowered for serverless to prevent connection exhaustion
  idleTimeoutMillis: 10000,
  connectionTimeoutMillis: 5000,
});

pool.on('error', (err) => {
  console.error('Unexpected error on idle client:', err);
});

const query = (text, params) => pool.query(text, params);

const initDb = async () => {
  const schema = `
    CREATE TABLE IF NOT EXISTS users (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        email TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        restaurant_name TEXT NOT NULL,
        created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS campaigns (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL DEFAULT 'Untitled Campaign',
        discount_type TEXT NOT NULL CHECK (discount_type IN ('percent', 'fixed')),
        discount_value REAL NOT NULL CHECK (discount_value > 0),
        active BOOLEAN NOT NULL DEFAULT true,
        created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS redemptions (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        campaign_id UUID NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
        redemption_code TEXT UNIQUE NOT NULL,
        scanned_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        redeemed_at INTEGER,
        bill_amount REAL
    );

    CREATE INDEX IF NOT EXISTS idx_redemptions_code ON redemptions(redemption_code);
    CREATE INDEX IF NOT EXISTS idx_redemptions_campaign ON redemptions(campaign_id);
    CREATE INDEX IF NOT EXISTS idx_redemptions_expires_at ON redemptions(expires_at);
    CREATE INDEX IF NOT EXISTS idx_campaigns_user ON campaigns(user_id);
  `;

  try {
    await pool.query(schema);
    console.log('Database initialised successfully');
  } catch (err) {
    console.error('Error initialising database:', err);
    if (process.env.NODE_ENV === 'production') process.exit(1);
  }
};

module.exports = { query, pool, initDb };
