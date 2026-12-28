import type { Database } from 'sql.js';

export const CURRENT_SCHEMA_VERSION = 13;

export function schemaVersion(db: Database): number {
  const result = db.exec('PRAGMA user_version');
  return Number(result[0]?.values[0]?.[0] ?? 0);
}

function hasColumn(db: Database, table: string, column: string): boolean {
  const stmt = db.prepare(`PRAGMA table_info(${table})`);
  try {
    while (stmt.step()) {
      if (stmt.getAsObject()['name'] === column) return true;
    }
    return false;
  } finally {
    stmt.free();
  }
}

function ensureColumn(db: Database, table: string, column: string, definition: string): void {
  if (!hasColumn(db, table, column)) {
    db.run(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

/**
 * Apply every schema change transactionally and advance PRAGMA user_version.
 *
 * Version 0 is the legacy unversioned schema. Its migration deliberately runs
 * the complete idempotent schema below so databases from any earlier desktop
 * build converge to the same shape before incremental migrations run.
 */
export function runSchemaMigration(db: Database): void {
  const fromVersion = schemaVersion(db);
  if (fromVersion > CURRENT_SCHEMA_VERSION) {
    throw new Error(
      `PRINTOPS_DB_NEWER_SCHEMA: database schema ${fromVersion} is newer than this application supports (${CURRENT_SCHEMA_VERSION}).`,
    );
  }
  // Normalise the journal mode on EVERY open, not only when a migration runs:
  // a database written by an earlier build is already WAL-flagged, and the
  // early-return below would otherwise leave it that way forever, so other
  // SQLite clients (backup scripts on NFS, sqlite3 CLI, monitoring) keep failing
  // with `disk I/O error`. DELETE mode is what sql.js should always have used.
  db.run('PRAGMA journal_mode=DELETE');

  if (fromVersion === CURRENT_SCHEMA_VERSION) {
    db.run('BEGIN TRANSACTION');
    try {
      ensureOptionalControlExtensions(db);
      db.run('COMMIT');
    } catch (error) {
      try { db.run('ROLLBACK'); } catch { /* retain the original extension error */ }
      throw error;
    }
    return;
  }

  // Deliberately NOT WAL. sql.js keeps the whole database in WASM memory and
  // persists by exporting the file, so WAL buys nothing here — but it does mark
  // the persisted header as WAL, which makes every other client (sqlite3 CLI,
  // backup scripts on NFS, monitoring agents) need -wal/-shm files. Those clients
  // then fail with `disk I/O error`, which is what a control-plane deployment
  // storing /data on NFS reported. DELETE mode keeps the file readable by any
  // SQLite client, on any filesystem.
  db.run('PRAGMA journal_mode=DELETE');
  db.run('PRAGMA foreign_keys=ON');
  db.run('BEGIN IMMEDIATE TRANSACTION');
  try {
    if (fromVersion < 1) migrateVersionZeroToOne(db);
    if (fromVersion < 2) migrateVersionOneToTwo(db);
    if (fromVersion < 3) migrateVersionTwoToThree(db);
    if (fromVersion < 4) migrateVersionThreeToFour(db);
    if (fromVersion < 5) migrateVersionFourToFive(db);
    if (fromVersion < 6) migrateVersionFiveToSix(db);
    if (fromVersion < 7) migrateVersionSixToSeven(db);
    if (fromVersion < 8) migrateVersionSevenToEight(db);
    if (fromVersion < 9) migrateVersionEightToNine(db);
    if (fromVersion < 10) migrateVersionNineToTen(db);
    if (fromVersion < 11) migrateVersionTenToEleven(db);
    if (fromVersion < 12) migrateVersionElevenToTwelve(db);
    if (fromVersion < 13) migrateVersionTwelveToThirteen(db);
    ensureOptionalControlExtensions(db);
    db.run(`PRAGMA user_version=${CURRENT_SCHEMA_VERSION}`);
    db.run('COMMIT');
  } catch (error) {
    try { db.run('ROLLBACK'); } catch { /* retain the original migration error */ }
    throw error;
  }
}

/**
 * Repeating row groups on paper profiles. Nullable so existing v12 databases
 * upgrade cleanly and read back as an empty array (`[]`).
 */
function migrateVersionTwelveToThirteen(db: Database): void {
  if (db.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'paper_profiles'")[0]?.values.length !== 1) return;
  ensureColumn(db, 'paper_profiles', 'repeat_groups', 'TEXT');
}

/**
 * The paper profile's output policy.
 *
 * Omitted (and therefore every pre-existing profile) means `actual`: print at
 * 100% and report an over-sized output instead of silently shrinking it. The
 * column is NOT NULL with a default so an older build that only knows about
 * geometry still reads a valid value, and a newer build can never see NULL.
 */
function migrateVersionElevenToTwelve(db: Database): void {
  if (db.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'paper_profiles'")[0]?.values.length !== 1) return;
  ensureColumn(db, 'paper_profiles', 'output_policy', "TEXT NOT NULL DEFAULT 'actual'");
}

function migrateVersionTenToEleven(db: Database): void {
  db.run(`CREATE TABLE IF NOT EXISTS location_printer_bindings (
    id TEXT PRIMARY KEY NOT NULL,
    location_code TEXT NOT NULL,
    printer_ip TEXT NOT NULL,
    printer_name TEXT,
    printer_model TEXT,
    is_default INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (location_code, printer_ip)
  )`);
}

function migrateVersionNineToTen(db: Database): void {
  db.run(`CREATE TABLE IF NOT EXISTS network_printer_searches (
    id TEXT PRIMARY KEY NOT NULL,
    runner_id TEXT NOT NULL,
    state TEXT NOT NULL,
    created_at TEXT NOT NULL,
    data TEXT NOT NULL
  )`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_network_printer_searches_runner ON network_printer_searches(runner_id, created_at)`);
  db.run(`CREATE UNIQUE INDEX IF NOT EXISTS idx_network_printer_searches_active
    ON network_printer_searches(runner_id) WHERE state IN ('QUEUED', 'RUNNING')`);
}

/**
 * Add optional remote-content and inventory columns without advancing the
 * PrintOps schema version. Older PrintOps binaries can safely ignore these
 * additive Web Control extensions during rollback.
 */
function ensureOptionalControlExtensions(db: Database): void {
  const hasDevices = db.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'control_devices'")[0]?.values.length === 1;
  if (hasDevices) {
    ensureColumn(db, 'control_devices', 'installation_path', 'TEXT');
    ensureColumn(db, 'control_devices', 'data_path', 'TEXT');
    ensureColumn(db, 'control_devices', 'os_version', 'TEXT');
    ensureColumn(db, 'control_devices', 'ip_addresses_json', 'TEXT');
    ensureColumn(db, 'control_devices', 'capabilities_json', 'TEXT');
  }

  const hasCommands = db.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'control_commands'")[0]?.values.length === 1;
  if (hasCommands) {
    ensureColumn(db, 'control_commands', 'manifest_url', 'TEXT');
    ensureColumn(db, 'control_commands', 'content_type', 'TEXT');
    ensureColumn(db, 'control_commands', 'content_key', 'TEXT');
    ensureColumn(db, 'control_commands', 'result_payload_json', 'TEXT');
    ensureColumn(db, 'control_commands', 'progress_json', 'TEXT');
    db.run(`
      CREATE TABLE IF NOT EXISTS control_command_payloads (
        command_id TEXT PRIMARY KEY NOT NULL,
        content_type TEXT NOT NULL,
        content_key TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        FOREIGN KEY(command_id) REFERENCES control_commands(command_id) ON DELETE CASCADE
      )
    `);
  }

  const hasReleases = db.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'control_releases'")[0]?.values.length === 1;
  if (hasReleases) {
    ensureColumn(db, 'control_releases', 'is_lts', 'INTEGER DEFAULT 0');
    ensureColumn(db, 'control_releases', 'is_latest', 'INTEGER DEFAULT 0');
  }

  db.run(`
    CREATE TABLE IF NOT EXISTS control_storage_settings (
      id TEXT PRIMARY KEY NOT NULL,
      provider TEXT NOT NULL DEFAULT 'local',
      local_path TEXT NOT NULL DEFAULT '/data/releases',
      minio_endpoint TEXT,
      minio_port INTEGER DEFAULT 9000,
      minio_use_ssl INTEGER DEFAULT 0,
      minio_access_key TEXT,
      minio_secret_key TEXT,
      minio_bucket TEXT DEFAULT 'printops-releases',
      minio_prefix TEXT DEFAULT '',
      minio_public_url TEXT,
      updated_at TEXT NOT NULL
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS control_device_jobs (
      device_id TEXT NOT NULL,
      job_id TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      job_json TEXT NOT NULL,
      PRIMARY KEY (device_id, job_id)
    )
  `);
  db.run('CREATE INDEX IF NOT EXISTS idx_control_device_jobs_created ON control_device_jobs(device_id, created_at DESC)');

  const hasDeviceJobs = db.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'control_device_jobs'")[0]?.values.length === 1;
  if (hasDeviceJobs) {
    // Operator acknowledgement of a job whose physical outcome was checked.
    // Additive on purpose: the station's status and payload stay untouched.
    ensureColumn(db, 'control_device_jobs', 'reviewed_at', 'TEXT');
    ensureColumn(db, 'control_device_jobs', 'reviewed_by', 'TEXT');
    // What the operator confirmed (PRINTED / NOT_PRINTED), when they could say.
    // Also additive: an older mirror simply has no answer recorded.
    ensureColumn(db, 'control_device_jobs', 'reviewed_outcome', 'TEXT');
  }
}

/**
 * Per-user page access shipped after version 1 had already been released.
 * Keep this as a real versioned migration: placing the column only in the
 * version-0 bootstrap leaves existing version-1 installations unchanged.
 */
function migrateVersionOneToTwo(db: Database): void {
  ensureColumn(db, 'users', 'allowed_pages_json', 'TEXT');
}

function migrateVersionTwoToThree(db: Database): void {
  if (db.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'paper_profiles'")[0]?.values.length !== 1) return;
  ensureColumn(db, 'paper_profiles', 'rotation', 'REAL NOT NULL DEFAULT 0');
  ensureColumn(db, 'paper_profiles', 'flip_horizontal', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'paper_profiles', 'flip_vertical', 'INTEGER NOT NULL DEFAULT 0');
}

function migrateVersionThreeToFour(db: Database): void {
  if (db.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'jobs'")[0]?.values.length !== 1) return;
  ensureColumn(db, 'jobs', 'rotate', 'REAL');
  ensureColumn(db, 'jobs', 'flip_horizontal', 'INTEGER');
  ensureColumn(db, 'jobs', 'flip_vertical', 'INTEGER');
}
function migrateVersionFourToFive(db: Database): void {
  if (db.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'paper_profiles'")[0]?.values.length !== 1) return;
  ensureColumn(db, 'paper_profiles', 'gap_mm', 'REAL NOT NULL DEFAULT 0');
}

function migrateVersionFiveToSix(db: Database): void {
  if (db.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'paper_profiles'")[0]?.values.length === 1) {
    ensureColumn(db, 'paper_profiles', 'layout', 'TEXT');
  }
  db.run(`
    CREATE TABLE IF NOT EXISTS printer_paper_calibrations (
      id TEXT PRIMARY KEY NOT NULL,
      printer_id TEXT NOT NULL,
      paper_profile_id TEXT NOT NULL,
      dpi INTEGER NOT NULL CHECK (dpi > 0),
      x_offset_dots INTEGER NOT NULL CHECK (x_offset_dots BETWEEN -10000 AND 10000),
      y_offset_dots INTEGER NOT NULL CHECK (y_offset_dots BETWEEN -10000 AND 10000),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (printer_id) REFERENCES printers(id) ON DELETE CASCADE,
      FOREIGN KEY (paper_profile_id) REFERENCES paper_profiles(id) ON DELETE CASCADE,
      UNIQUE(printer_id, paper_profile_id, dpi)
    )
  `);
}

/**
 * OTA foundation: persistent update state machine + content history + ownership
 * columns on content tables. See docs/ota/OTA-architecture-contracts.md §10.
 */
function migrateVersionSixToSeven(db: Database): void {
  // Singleton row tracking the application OTA state machine.
  db.run(`
    CREATE TABLE IF NOT EXISTS ota_update_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      state TEXT NOT NULL DEFAULT 'IDLE',
      target_version TEXT,
      started_at TEXT,
      updated_at TEXT NOT NULL,
      error_message TEXT,
      retry_count INTEGER NOT NULL DEFAULT 0
    )
  `);
  // Ensure the singleton row exists so reads never have to special-case NULL.
  db.run(`
    INSERT OR IGNORE INTO ota_update_state (id, state, updated_at)
    VALUES (1, 'IDLE', datetime('now'))
  `);

  // Content manifest history — each row is one applied content manifest.
  db.run(`
    CREATE TABLE IF NOT EXISTS content_history (
      id TEXT PRIMARY KEY NOT NULL,
      content_type TEXT NOT NULL,
      version INTEGER NOT NULL,
      applied_at TEXT NOT NULL,
      manifest_json TEXT NOT NULL
    )
  `);
  db.run(`
    CREATE INDEX IF NOT EXISTS idx_content_history_type_version
    ON content_history(content_type, version)
  `);

  // Ownership columns on content tables. Existing rows default to LOCAL
  // (they were created by users, not by OTA) so OTA never overwrites them.
  if (db.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'paper_profiles'")[0]?.values.length === 1) {
    ensureColumn(db, 'paper_profiles', 'ownership', "TEXT NOT NULL DEFAULT 'LOCAL'");
    ensureColumn(db, 'paper_profiles', 'source_version', 'INTEGER');
    ensureColumn(db, 'paper_profiles', 'content_hash', 'TEXT');
  }
  if (db.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'print_templates'")[0]?.values.length === 1) {
    ensureColumn(db, 'print_templates', 'ownership', "TEXT NOT NULL DEFAULT 'LOCAL'");
    ensureColumn(db, 'print_templates', 'source_version', 'INTEGER');
    ensureColumn(db, 'print_templates', 'content_hash', 'TEXT');
  }
}

/**
 * Web Control & Remote Management: persistent device registry, enrollment tokens,
 * command plane, release catalog, and control audit logs.
 */
function migrateVersionSevenToEight(db: Database): void {
  db.run(`
    CREATE TABLE IF NOT EXISTS control_devices (
      device_id TEXT PRIMARY KEY NOT NULL,
      installation_id TEXT NOT NULL UNIQUE,
      site_id TEXT NOT NULL,
      hostname TEXT NOT NULL,
      platform TEXT NOT NULL,
      architecture TEXT NOT NULL,
      app_version TEXT NOT NULL,
      schema_version INTEGER NOT NULL,
      runner_version TEXT NOT NULL,
      runner_status TEXT,
      print_readiness_summary TEXT,
      enrolled_at TEXT NOT NULL,
      last_seen_at TEXT,
      connection_state TEXT NOT NULL DEFAULT 'ONLINE',
      print_state TEXT NOT NULL DEFAULT 'IDLE',
      ota_state TEXT NOT NULL DEFAULT 'IDLE',
      last_ota_operation TEXT,
      device_token_hash TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      display_name TEXT
    )
  `);
  db.run('CREATE INDEX IF NOT EXISTS idx_control_devices_site ON control_devices(site_id)');
  db.run('CREATE INDEX IF NOT EXISTS idx_control_devices_state ON control_devices(connection_state)');
  db.run('CREATE INDEX IF NOT EXISTS idx_control_devices_ota ON control_devices(ota_state)');

  db.run(`
    CREATE TABLE IF NOT EXISTS control_enrollment_tokens (
      token TEXT PRIMARY KEY NOT NULL,
      site_id TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      consumed_at TEXT,
      consumed_by_device_id TEXT,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `);
  db.run('CREATE INDEX IF NOT EXISTS idx_control_tokens_site ON control_enrollment_tokens(site_id)');

  db.run(`
    CREATE TABLE IF NOT EXISTS control_commands (
      command_id TEXT PRIMARY KEY NOT NULL,
      device_id TEXT NOT NULL,
      type TEXT NOT NULL,
      target_version TEXT,
      requested_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      requested_by TEXT NOT NULL,
      idempotency_key TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING',
      accepted_at TEXT,
      completed_at TEXT,
      terminal_state TEXT,
      failure_reason TEXT,
      UNIQUE(device_id, idempotency_key)
    )
  `);
  db.run('CREATE INDEX IF NOT EXISTS idx_control_commands_device ON control_commands(device_id)');
  db.run('CREATE INDEX IF NOT EXISTS idx_control_commands_status ON control_commands(status)');

  db.run(`
    CREATE TABLE IF NOT EXISTS control_releases (
      id TEXT PRIMARY KEY NOT NULL,
      version TEXT NOT NULL,
      channel TEXT NOT NULL DEFAULT 'stable',
      platform TEXT NOT NULL DEFAULT 'windows-x64',
      architecture TEXT NOT NULL DEFAULT 'x64',
      schema_version INTEGER NOT NULL,
      manifest_ref TEXT NOT NULL,
      artifact_ref TEXT NOT NULL,
      sha256 TEXT NOT NULL,
      signature TEXT NOT NULL,
      min_supported_version TEXT NOT NULL DEFAULT '0.1.0',
      status TEXT NOT NULL DEFAULT 'AVAILABLE',
      release_notes TEXT,
      is_lts INTEGER DEFAULT 0,
      is_latest INTEGER DEFAULT 0,
      created_at TEXT NOT NULL,
      UNIQUE(version, platform)
    )
  `);
  db.run('CREATE INDEX IF NOT EXISTS idx_control_releases_version ON control_releases(version)');

  db.run(`
    CREATE TABLE IF NOT EXISTS control_audit_logs (
      id TEXT PRIMARY KEY NOT NULL,
      actor TEXT NOT NULL,
      device_id TEXT NOT NULL,
      command_id TEXT,
      action TEXT NOT NULL,
      source_version TEXT,
      target_version TEXT,
      requested_at TEXT NOT NULL,
      accepted_at TEXT,
      terminal_state TEXT,
      failure_reason TEXT,
      metadata_json TEXT NOT NULL DEFAULT '{}'
    )
  `);
  db.run('CREATE INDEX IF NOT EXISTS idx_control_audit_device ON control_audit_logs(device_id)');
  db.run('CREATE INDEX IF NOT EXISTS idx_control_audit_action ON control_audit_logs(action)');
}

function migrateVersionEightToNine(db: Database): void {
  if (db.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'users'")[0]?.values.length !== 1) return;
  ensureColumn(db, 'users', 'recovery_code_hash', 'TEXT');
  ensureColumn(db, 'users', 'auth_version', 'INTEGER NOT NULL DEFAULT 0');
}

function migrateVersionZeroToOne(db: Database): void {
  db.run(`
    CREATE TABLE IF NOT EXISTS printers (
      id TEXT PRIMARY KEY NOT NULL,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      location TEXT,
      protocol TEXT NOT NULL DEFAULT 'fake',
      connection_uri TEXT NOT NULL,
      capabilities TEXT,          -- JSON: PrinterCapability
      status TEXT,                -- JSON: PrinterStatus
      allowed_templates TEXT,     -- JSON array of strings
      max_copies_per_job INTEGER,
      metadata TEXT NOT NULL DEFAULT '{}',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY NOT NULL,
      printer_id TEXT NOT NULL,
      printer_code TEXT,
      template_code TEXT,
      resolved_template_code TEXT,
      paper_profile_id TEXT,
      route_policy_id TEXT,
      rendered_print_payload TEXT,
      created_by TEXT NOT NULL,
      source_system TEXT,
      source_reference TEXT,
      request_id TEXT,
      rotate REAL,
      flip_horizontal INTEGER,
      flip_vertical INTEGER,
      status TEXT NOT NULL DEFAULT 'ACCEPTED',
      priority INTEGER NOT NULL DEFAULT 50,
      priority_label TEXT NOT NULL DEFAULT 'normal',
      trace_id TEXT NOT NULL,
      correlation_id TEXT NOT NULL,
      document_url TEXT,
      document_base64 TEXT,
      payload_snapshot TEXT,
      mime_type TEXT NOT NULL,
      copies INTEGER NOT NULL DEFAULT 1,
      duplex INTEGER NOT NULL DEFAULT 0,
      color_mode TEXT NOT NULL DEFAULT 'auto',
      media_type TEXT,
      resolution TEXT,
      retry_count INTEGER NOT NULL DEFAULT 0,
      max_retries INTEGER NOT NULL DEFAULT 3,
      received_at TEXT,
      validated_at TEXT,
      queued_at TEXT,
      dispatched_at TEXT,
      runner_received_at TEXT,
      spooler_sent_at TEXT,
      printer_ack_at TEXT,
      started_at TEXT,
      finished_at TEXT,
      completed_at TEXT,
      latency TEXT,               -- JSON: JobLatency
      template_timing TEXT,       -- JSON
      error_code TEXT,
      error_message TEXT,
      runner_id TEXT,
      adapter_used TEXT,
      metadata TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

  db.run(`
    CREATE INDEX IF NOT EXISTS idx_jobs_printer_id ON jobs(printer_id);
    CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);
    CREATE INDEX IF NOT EXISTS idx_jobs_request_id ON jobs(request_id, source_system);
    CREATE INDEX IF NOT EXISTS idx_jobs_created_at ON jobs(created_at);
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS traces (
      id TEXT PRIMARY KEY NOT NULL,
      job_id TEXT NOT NULL,
      trace_id TEXT NOT NULL,
      correlation_id TEXT NOT NULL,
      source TEXT NOT NULL,
      destination TEXT NOT NULL,
      runner_id TEXT,
      printer_id TEXT NOT NULL,
      adapter_name TEXT NOT NULL,
      queued_at TEXT,
      started_at TEXT,
      finished_at TEXT,
      duration_ms REAL,
      status TEXT NOT NULL DEFAULT 'ACCEPTED',
      error_code TEXT,
      error_message TEXT,
      retry_count INTEGER NOT NULL DEFAULT 0,
      evidence TEXT NOT NULL DEFAULT '{}',
      steps TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS runners (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      hostname TEXT NOT NULL,
      ip_address TEXT,
      status TEXT NOT NULL DEFAULT 'offline',
      supported_protocols TEXT NOT NULL DEFAULT '[]',
      last_heartbeat_at TEXT,
      registered_at TEXT NOT NULL,
      metadata TEXT NOT NULL DEFAULT '{}'
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY NOT NULL,
      trace_id TEXT NOT NULL,
      action TEXT NOT NULL,
      actor_id TEXT,
      actor_email TEXT,
      resource_type TEXT NOT NULL,
      resource_id TEXT NOT NULL,
      before TEXT,                -- JSON
      after TEXT,                 -- JSON
      metadata TEXT NOT NULL DEFAULT '{}',
      occurred_at TEXT NOT NULL
    )
  `);

  // Earlier desktop builds created audit_logs with before_snapshot and
  // after_snapshot, while the repository has always read/write before and
  // after. Add the canonical columns without touching existing audit history.
  ensureColumn(db, 'audit_logs', 'before', 'TEXT');
  ensureColumn(db, 'audit_logs', 'after', 'TEXT');

  db.run(`
    CREATE INDEX IF NOT EXISTS idx_audit_resource ON audit_logs(resource_type, resource_id);
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY NOT NULL,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      password_hash TEXT,
      role TEXT NOT NULL DEFAULT 'VIEWER',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

  ensureColumn(db, 'users', 'password_hash', 'TEXT');
  ensureColumn(db, 'users', 'allowed_pages_json', 'TEXT');

  db.run(`
    CREATE TABLE IF NOT EXISTS service_accounts (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      source_system TEXT NOT NULL UNIQUE,
      api_key_hash TEXT NOT NULL,
      api_key_prefix TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      allowed_printer_codes TEXT NOT NULL DEFAULT '[]',
      allowed_template_codes TEXT NOT NULL DEFAULT '[]',
      max_copies_per_job INTEGER NOT NULL DEFAULT 100,
      max_payload_bytes INTEGER NOT NULL DEFAULT 65536,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS discovered_printers (
      id TEXT PRIMARY KEY NOT NULL,
      runner_id TEXT NOT NULL,
      local_printer_name TEXT NOT NULL,
      driver_name TEXT,
      port_name TEXT,
      connection_type TEXT NOT NULL DEFAULT 'unknown',
      is_default INTEGER NOT NULL DEFAULT 0,
      is_shared INTEGER NOT NULL DEFAULT 0,
      attributes TEXT NOT NULL DEFAULT '{}',
      computer_name TEXT,
      os_name TEXT,
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      registered_printer_id TEXT
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS print_templates (
      id TEXT PRIMARY KEY NOT NULL,
      template_code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT,
      engine TEXT NOT NULL DEFAULT 'RAW_TEXT',
      content TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'DRAFT',
      paper_profile_id TEXT,
      created_by TEXT NOT NULL,
      updated_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS paper_profiles (
      id TEXT PRIMARY KEY NOT NULL,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      width_mm REAL NOT NULL,
      height_mm REAL NOT NULL,
      gap_mm REAL NOT NULL DEFAULT 0,
      margin_top_mm REAL NOT NULL DEFAULT 0,
      margin_right_mm REAL NOT NULL DEFAULT 0,
      margin_bottom_mm REAL NOT NULL DEFAULT 0,
      margin_left_mm REAL NOT NULL DEFAULT 0,
      dpi INTEGER NOT NULL DEFAULT 203,
      orientation TEXT NOT NULL DEFAULT 'portrait',
      unit TEXT NOT NULL DEFAULT 'mm',
      rotation REAL NOT NULL DEFAULT 0,
      flip_horizontal INTEGER NOT NULL DEFAULT 0,
      flip_vertical INTEGER NOT NULL DEFAULT 0,
      output_policy TEXT NOT NULL DEFAULT 'actual',
      fields TEXT NOT NULL DEFAULT '[]',
      layout TEXT,
      repeat_groups TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS printer_template_bindings (
      id TEXT PRIMARY KEY NOT NULL,
      printer_code TEXT NOT NULL,
      template_code TEXT NOT NULL,
      paper_profile_id TEXT NOT NULL,
      is_default INTEGER NOT NULL DEFAULT 0,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS webhook_endpoints (
      id TEXT PRIMARY KEY NOT NULL,
      endpoint_code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      source_system TEXT NOT NULL,
      auth_mode TEXT NOT NULL DEFAULT 'NONE',
      api_key TEXT,
      enabled INTEGER NOT NULL DEFAULT 1,
      route_policy_id TEXT NOT NULL,
      callback_transport TEXT NOT NULL DEFAULT 'NONE',
      callback_url TEXT,
      callback_nats_subject TEXT,
      callback_payload_template TEXT,
      callback_on_print_result INTEGER NOT NULL DEFAULT 0,
      callback_signing_secret_ref TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

  // Migration: add callback columns that shipped after the first schema version.
  for (const col of [
    'ALTER TABLE webhook_endpoints ADD COLUMN callback_transport TEXT NOT NULL DEFAULT \'NONE\'',
    'ALTER TABLE webhook_endpoints ADD COLUMN callback_url TEXT',
    'ALTER TABLE webhook_endpoints ADD COLUMN callback_nats_subject TEXT',
    'ALTER TABLE webhook_endpoints ADD COLUMN callback_payload_template TEXT',
    'ALTER TABLE webhook_endpoints ADD COLUMN callback_on_print_result INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE webhook_endpoints ADD COLUMN callback_signing_secret_ref TEXT',
  ]) {
    try {
      db.run(col);
    } catch {
      // column already exists — ignore
    }
  }

  db.run(`
    CREATE TABLE IF NOT EXISTS webhook_route_policies (
      id TEXT PRIMARY KEY NOT NULL,
      policy_code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      match_rules TEXT NOT NULL DEFAULT '{}',
      printer_mapping TEXT NOT NULL DEFAULT '{}',
      template_mapping TEXT NOT NULL DEFAULT '{}',
      payload_mapping TEXT NOT NULL DEFAULT '{}',
      priority_mapping TEXT,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

  // Terminal result-callback deliveries. Durable (unlike the 500-entry
  // in-memory WebhookCallbackAttempt ring buffer) because the retry worker has
  // to find RETRY_SCHEDULED rows again after a process restart — a ring buffer
  // would silently drop a callback still owed to a caller.
  db.run(`
    CREATE TABLE IF NOT EXISTS callback_deliveries (
      id TEXT PRIMARY KEY NOT NULL,
      event_id TEXT NOT NULL,
      print_job_id TEXT NOT NULL,
      request_id TEXT,
      source_system TEXT,
      transport TEXT NOT NULL,
      target TEXT NOT NULL,
      trigger_kind TEXT NOT NULL DEFAULT 'PRINT_RESULT',
      delivery_status TEXT NOT NULL DEFAULT 'PENDING',
      guarantee TEXT,
      attempt_count INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 5,
      last_attempt_at TEXT,
      next_attempt_at TEXT,
      delivered_at TEXT,
      last_http_status INTEGER,
      last_error_code TEXT,
      last_error_message TEXT,
      print_status TEXT NOT NULL,
      payload TEXT NOT NULL DEFAULT '{}',
      endpoint_id TEXT,
      endpoint_code TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);

  // The UNIQUE index IS the callback idempotency guarantee: a redelivered or
  // replayed terminal event cannot insert a second delivery for the same
  // (job, transport, destination).
  db.run(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_callback_deliveries_key ON callback_deliveries(print_job_id, transport, target)',
  );
  db.run('CREATE INDEX IF NOT EXISTS idx_callback_deliveries_job ON callback_deliveries(print_job_id)');
  db.run('CREATE INDEX IF NOT EXISTS idx_callback_deliveries_request ON callback_deliveries(request_id)');
  db.run('CREATE INDEX IF NOT EXISTS idx_callback_deliveries_event ON callback_deliveries(event_id)');
  db.run('CREATE INDEX IF NOT EXISTS idx_callback_deliveries_status ON callback_deliveries(delivery_status)');
  db.run('CREATE INDEX IF NOT EXISTS idx_callback_deliveries_next ON callback_deliveries(next_attempt_at)');

  db.run(`
    CREATE TABLE IF NOT EXISTS imported_designs (
      id TEXT PRIMARY KEY NOT NULL,
      paper_profile_id TEXT NOT NULL UNIQUE,
      sha256 TEXT NOT NULL UNIQUE,
      file_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      fit_mode TEXT NOT NULL,
      data_base64 TEXT NOT NULL,
      pixel_width INTEGER NOT NULL,
      pixel_height INTEGER NOT NULL,
      detected_dpi REAL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);
}
