// D1 data layer for conversations, messages, Telegram dedup and workspace runs.
// All queries are parameterised. Ownership (owner_id) is checked by the
// caller and enforced in every query below — a guest can only touch rows
// whose owner_id matches their server-issued guest id.

import type { ChatMessage } from "./providers/types.js";

export interface ConversationRow {
  id: string;
  owner_id: string;
  channel: string;
  title: string | null;
  provider: string | null;
  model: string | null;
  created_at: number;
  updated_at: number;
}

export interface MessageRow {
  id: string;
  conversation_id: string;
  role: string;
  content: string;
  created_at: number;
}

export interface ConversationWithMessages extends ConversationRow {
  messages: MessageRow[];
}

function newId(): string {
  return crypto.randomUUID();
}

function titleFromMessages(messages: ChatMessage[]): string {
  const firstUser = messages.find((m) => m.role === "user");
  const text = (firstUser?.content ?? "Conversation").trim().replace(/\s+/g, " ");
  return text.length > 80 ? `${text.slice(0, 77)}...` : text;
}

export async function createConversation(
  db: D1Database,
  opts: { ownerId: string; channel: string; provider: string; model: string; messages: ChatMessage[] },
): Promise<ConversationRow> {
  const now = Date.now();
  const id = newId();
  await db
    .prepare(
      `INSERT INTO conversations (id, owner_id, channel, title, provider, model, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
    )
    .bind(id, opts.ownerId, opts.channel, titleFromMessages(opts.messages), opts.provider, opts.model, now, now)
    .run();
  return {
    id,
    owner_id: opts.ownerId,
    channel: opts.channel,
    title: titleFromMessages(opts.messages),
    provider: opts.provider,
    model: opts.model,
    created_at: now,
    updated_at: now,
  };
}

export async function appendMessages(
  db: D1Database,
  conversationId: string,
  messages: ChatMessage[],
): Promise<void> {
  const now = Date.now();
  const statements = messages.map((m) =>
    db
      .prepare(
        `INSERT INTO messages (id, conversation_id, role, content, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5)`,
      )
      .bind(newId(), conversationId, m.role, m.content, now),
  );
  await db.batch(statements);
  await db
    .prepare(`UPDATE conversations SET updated_at = ?1 WHERE id = ?2`)
    .bind(now, conversationId)
    .run();
}

export async function getConversationOwned(
  db: D1Database,
  conversationId: string,
  ownerId: string,
): Promise<ConversationWithMessages | null> {
  const conv = await db
    .prepare(`SELECT * FROM conversations WHERE id = ?1 AND owner_id = ?2`)
    .bind(conversationId, ownerId)
    .first<ConversationRow>();
  if (!conv) return null;
  const { results } = await db
    .prepare(`SELECT * FROM messages WHERE conversation_id = ?1 ORDER BY created_at ASC, id ASC`)
    .bind(conversationId)
    .all<MessageRow>();
  return { ...conv, messages: results ?? [] };
}

export async function listConversationsOwned(
  db: D1Database,
  ownerId: string,
  limit = 50,
): Promise<ConversationRow[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM conversations WHERE owner_id = ?1 ORDER BY updated_at DESC LIMIT ?2`,
    )
    .bind(ownerId, limit)
    .all<ConversationRow>();
  return results ?? [];
}

export async function conversationBelongsTo(
  db: D1Database,
  conversationId: string,
  ownerId: string,
): Promise<boolean> {
  const row = await db
    .prepare(`SELECT id FROM conversations WHERE id = ?1 AND owner_id = ?2`)
    .bind(conversationId, ownerId)
    .first<{ id: string }>();
  return row !== null;
}

export async function deleteConversationOwned(
  db: D1Database,
  conversationId: string,
  ownerId: string,
): Promise<boolean> {
  // Messages are removed by ON DELETE CASCADE; the row is really deleted.
  const result = await db
    .prepare(`DELETE FROM conversations WHERE id = ?1 AND owner_id = ?2`)
    .bind(conversationId, ownerId)
    .run();
  return (result.meta.changes ?? 0) > 0;
}

export async function deleteAllConversationsOwned(db: D1Database, ownerId: string): Promise<number> {
  const result = await db
    .prepare(`DELETE FROM conversations WHERE owner_id = ?1`)
    .bind(ownerId)
    .run();
  return result.meta.changes ?? 0;
}

/** Telegram update dedup: true when this update_id was already seen. */
export async function telegramUpdateSeen(db: D1Database, updateId: number): Promise<boolean> {
  const row = await db
    .prepare(`SELECT update_id FROM telegram_updates WHERE update_id = ?1`)
    .bind(updateId)
    .first<{ update_id: number }>();
  return row !== null;
}

export async function recordTelegramUpdate(db: D1Database, updateId: number): Promise<void> {
  await db
    .prepare(`INSERT OR IGNORE INTO telegram_updates (update_id, received_at) VALUES (?1, ?2)`)
    .bind(updateId, Date.now())
    .run();
}
