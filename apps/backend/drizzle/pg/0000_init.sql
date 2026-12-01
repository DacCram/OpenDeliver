CREATE TABLE IF NOT EXISTS schema_migrations (
  id TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS vouchers (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  label TEXT NOT NULL,
  merchant_tag TEXT NOT NULL,
  discount_type TEXT NOT NULL,
  discount_value INTEGER NOT NULL,
  min_order_cents INTEGER NOT NULL DEFAULT 0,
  max_discount_cents INTEGER,
  expiry_note TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  source TEXT NOT NULL DEFAULT 'vault',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_vouchers_merchant_tag ON vouchers (merchant_tag);

CREATE TABLE IF NOT EXISTS runs (
  run_id TEXT PRIMARY KEY,
  adapter_id TEXT NOT NULL,
  state TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_runs_adapter_id ON runs (adapter_id);
CREATE INDEX IF NOT EXISTS idx_runs_state ON runs (state);
CREATE INDEX IF NOT EXISTS idx_runs_created_at ON runs (created_at);
CREATE INDEX IF NOT EXISTS idx_runs_updated_at ON runs (updated_at);

CREATE TABLE IF NOT EXISTS run_logs (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  timestamp TEXT NOT NULL,
  level TEXT NOT NULL,
  step TEXT NOT NULL,
  message TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_run_logs_run_id_ts ON run_logs (run_id, timestamp);

CREATE TABLE IF NOT EXISTS module_states (
  module_id TEXT PRIMARY KEY,
  cooldown_until TEXT,
  unavailable_reason TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS resource_items (
  id TEXT PRIMARY KEY,
  pool_module_id TEXT NOT NULL,
  label TEXT NOT NULL,
  identifier TEXT NOT NULL,
  secret_value TEXT NOT NULL,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'available',
  claimed_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_resource_items_pool_status_created
  ON resource_items (pool_module_id, status, created_at);

CREATE TABLE IF NOT EXISTS scheduled_jobs (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  module_id TEXT NOT NULL,
  run_id TEXT,
  status TEXT NOT NULL,
  run_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  last_error TEXT,
  alert_active BOOLEAN NOT NULL DEFAULT FALSE,
  payload_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_scheduled_jobs_status_run_at
  ON scheduled_jobs (status, run_at);

CREATE TABLE IF NOT EXISTS generated_codes (
  id TEXT PRIMARY KEY,
  module_id TEXT NOT NULL,
  code TEXT NOT NULL,
  merchant_tag TEXT NOT NULL,
  discount_summary TEXT NOT NULL,
  saved_to_vault_id TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_generated_codes_created_at ON generated_codes (created_at);
