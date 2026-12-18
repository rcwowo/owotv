import { Database, type SQLQueryBindings } from 'bun:sqlite'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const migrations = fileURLToPath(
  new URL('../../../../packages/db/migrations/', import.meta.url),
)

class Statement {
  constructor(
    private readonly db: Database,
    private readonly query: string,
    private readonly params: SQLQueryBindings[] = [],
  ) {}

  bind(...params: SQLQueryBindings[]) {
    if (params.length > 100) throw new Error('D1: too many SQL variables')
    return new Statement(this.db, this.query, params)
  }

  execute() {
    return {
      success: true,
      results: this.db.query(this.query).all(...this.params),
    }
  }

  async all() {
    return this.execute()
  }

  async run() {
    return this.execute()
  }

  async raw() {
    return this.db.query(this.query).values(...this.params)
  }
}

export class FakeBucket {
  readonly objects = new Map<string, string>()
  failDeletes = false

  async put(key: string, value: string | ArrayBuffer) {
    this.objects.set(
      key,
      typeof value === 'string' ? value : new TextDecoder().decode(value),
    )
  }

  async head(key: string) {
    return this.objects.has(key) ? {} : null
  }

  async get(key: string) {
    const body = this.objects.get(key)
    return body === undefined ? null : { body, httpEtag: '"etag"' }
  }

  async delete(keys: string | string[]) {
    if (this.failDeletes) throw new Error('R2 is down')
    for (const key of [keys].flat()) this.objects.delete(key)
  }

  async list({ prefix = '' }: { prefix?: string } = {}) {
    return {
      objects: [...this.objects.keys()]
        .filter((key) => key.startsWith(prefix))
        .map((key) => ({ key })),
      truncated: false,
    }
  }
}

/** The Worker's bindings, backed by SQLite with the real migrations. */
export function createTestEnv() {
  const sqlite = new Database(':memory:')
  sqlite.run('PRAGMA foreign_keys = ON')
  for (const file of readdirSync(migrations).sort()) {
    if (file.endsWith('.sql')) {
      sqlite.run(readFileSync(migrations + file, 'utf8'))
    }
  }
  const DB = {
    prepare: (query: string) => new Statement(sqlite, query),
    batch: async (statements: Statement[]) =>
      sqlite.transaction(() => statements.map((s) => s.execute()))(),
  }
  const BUCKET = new FakeBucket()
  return { DB: DB as unknown as D1Database, BUCKET }
}
