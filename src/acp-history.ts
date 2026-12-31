import { closeSync, constants, fchmodSync, mkdirSync, openSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { RequestError, type SessionInfo, type SessionUpdate } from "@agentclientprotocol/sdk";
import type { ModelMessage } from "ai";

interface SavedTurn {
  messages: ModelMessage[];
  updates: SessionUpdate[];
}

interface SessionKey {
  sessionId: string;
  directory: string;
  revision: number;
}

function databasePath(directory = join(homedir(), ".local-model-harness")) {
  if (!isAbsolute(directory)) throw new Error("HARNESS_ACP_DIR must be an absolute path.");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = join(directory, "acp.sqlite");
  // Create the file privately even when the user's umask allows group reads.
  const fd = openSync(file, constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW, 0o600);
  try {
    fchmodSync(fd, 0o600);
  } finally {
    closeSync(fd);
  }
  return file;
}

function stale() {
  return RequestError.invalidRequest(undefined, "Session changed in another process. Reload it before continuing.");
}

export class AcpHistory {
  private readonly db: DatabaseSync;

  constructor(directory?: string) {
    this.db = new DatabaseSync(databasePath(directory));
    this.db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY, cwd TEXT NOT NULL, model TEXT NOT NULL,
        title TEXT NOT NULL, updated TEXT NOT NULL, revision INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS turns (
        session TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        revision INTEGER NOT NULL, messages TEXT NOT NULL, updates TEXT NOT NULL,
        PRIMARY KEY (session, revision)
      ) STRICT;
    `);
  }

  close() {
    this.db.close();
  }

  list(cwd?: string): SessionInfo[] {
    return this.db.prepare(`
      SELECT id AS sessionId, cwd, title, updated AS updatedAt FROM sessions
      WHERE (? IS NULL OR cwd = ?) ORDER BY updated DESC, id DESC
    `).all(cwd ?? null, cwd ?? null).map(row => ({
      sessionId: String(row.sessionId), cwd: String(row.cwd),
      title: String(row.title), updatedAt: String(row.updatedAt),
    }));
  }

  load(sessionId: string, cwd: string) {
    const rows = this.db.prepare(`
      SELECT s.model, s.revision, t.messages, t.updates
      FROM sessions s JOIN turns t ON t.session = s.id
      WHERE s.id = ? AND s.cwd = ? ORDER BY t.revision
    `).all(sessionId, cwd);
    const first = rows[0];
    if (!first) throw RequestError.sessionNotFound(sessionId);
    const messages: ModelMessage[] = [];
    const updates: SessionUpdate[] = [];
    for (const row of rows) {
      messages.push(...JSON.parse(String(row.messages)));
      updates.push(...JSON.parse(String(row.updates)));
    }
    return { model: String(first.model), revision: Number(first.revision), messages, updates };
  }

  check({ sessionId, directory, revision }: SessionKey) {
    if (revision && !this.db.prepare("SELECT 1 FROM sessions WHERE id = ? AND cwd = ? AND revision = ?")
      .get(sessionId, directory, revision)) throw stale();
  }

  // Never hold a SQLite lock during inference or while waiting for a user.
  // A second process may have resumed or deleted the session in the meantime.
  save(key: SessionKey, model: string, turn?: SavedTurn) {
    const { sessionId, directory, revision } = key;
    const now = new Date().toISOString();
    const next = revision + 1;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      if (revision === 0) {
        const first = turn?.updates[0];
        const prompt = first?.sessionUpdate === "user_message_chunk" && first.content.type === "text"
          ? first.content.text.trim() : "";
        const title = prompt.split("\n", 1)[0]?.slice(0, 100) || model;
        this.db.prepare("INSERT INTO sessions (id, cwd, model, title, updated, revision) VALUES (?, ?, ?, ?, ?, ?)")
          .run(sessionId, directory, model, title, now, next);
      } else {
        const result = this.db.prepare(`
          UPDATE sessions SET model = ?, updated = ?, revision = ?
          WHERE id = ? AND cwd = ? AND revision = ?
        `).run(model, now, next, sessionId, directory, revision);
        if (!result.changes) throw stale();
      }
      if (turn) {
        this.db.prepare("INSERT INTO turns (session, revision, messages, updates) VALUES (?, ?, ?, ?)")
          .run(sessionId, next, JSON.stringify(turn.messages), JSON.stringify(turn.updates));
      }
      this.db.exec("COMMIT");
      return next;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  delete(sessionId: string) {
    this.db.prepare("DELETE FROM sessions WHERE id = ?").run(sessionId);
  }
}
