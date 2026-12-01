CREATE TABLE IF NOT EXISTS adapter_configs (
  adapter_id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  base_url TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  selector_overrides_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL
);
