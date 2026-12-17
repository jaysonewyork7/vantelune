-- Vantelune Core D1 schema — migration 0001_init
-- Conversations are owned by a server-issued guest id (owner_id).
-- History is stored ONLY when the user opted in (saveHistory=true).

CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('web', 'telegram', 'workspace')),
  title TEXT,
  provider TEXT,
  model TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- Telegram update ids, for idempotency (Telegram may redeliver updates).
CREATE TABLE IF NOT EXISTS telegram_updates (
  update_id INTEGER PRIMARY KEY,
  received_at INTEGER NOT NULL
);

-- Optional team workspace runs (coordinator agent owns the logic).
CREATE TABLE IF NOT EXISTS workspace_runs (
  id TEXT PRIMARY KEY,
  owner_id TEXT,
  task TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- Prompt proposals from workspace runs; a human must approve before use.
CREATE TABLE IF NOT EXISTS prompt_proposals (
  id TEXT PRIMARY KEY,
  workspace_run_id TEXT REFERENCES workspace_runs(id) ON DELETE CASCADE,
  proposed_text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_conversations_owner_id ON conversations(owner_id);
CREATE INDEX IF NOT EXISTS idx_conversations_updated_at ON conversations(updated_at);
CREATE INDEX IF NOT EXISTS idx_messages_conversation_id ON messages(conversation_id);
CREATE INDEX IF NOT EXISTS idx_workspace_runs_owner_id ON workspace_runs(owner_id);
CREATE INDEX IF NOT EXISTS idx_prompt_proposals_run_id ON prompt_proposals(workspace_run_id);
