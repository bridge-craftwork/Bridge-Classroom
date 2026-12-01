use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous};
use sqlx::{Pool, Sqlite};
use std::path::Path;
use std::str::FromStr;
use std::time::Duration;

/// Initialize the database connection pool and run migrations
pub async fn init_db(database_url: &str) -> Result<Pool<Sqlite>, DbError> {
    // Ensure data directory exists for SQLite file
    if database_url.starts_with("sqlite:") {
        // Extract the path, handling query parameters
        let path_part = database_url
            .trim_start_matches("sqlite:")
            .split('?')
            .next()
            .unwrap_or("");

        let path = Path::new(path_part);
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() && !parent.exists() {
                tracing::info!("Creating database directory: {:?}", parent);
                std::fs::create_dir_all(parent).map_err(|e| DbError::Init(e.to_string()))?;
            }
        }
    }

    tracing::info!("Connecting to database: {}", database_url);

    // §C8: connect in WAL mode with a real busy timeout. Previously the pool ran
    // in the default rollback-journal (`delete`) mode where writers block readers
    // and vice versa — with the write-heavy observation-sync paths that meant
    // SQLITE_BUSY 500s when two students synced while a teacher loaded the
    // dashboard. WAL lets reads proceed concurrently with a writer; the 10s
    // busy_timeout absorbs brief write contention instead of erroring. (This also
    // brings the runtime in line with the backup docs, which already assume WAL.)
    let options = SqliteConnectOptions::from_str(database_url)
        .map_err(|e| DbError::Connection(e.to_string()))?
        .create_if_missing(true)
        .journal_mode(SqliteJournalMode::Wal)
        .synchronous(SqliteSynchronous::Normal)
        .busy_timeout(Duration::from_secs(10));

    // Create connection pool
    let pool = SqlitePoolOptions::new()
        .max_connections(5)
        .connect_with(options)
        .await
        .map_err(|e| DbError::Connection(e.to_string()))?;

    // Run migrations
    run_migrations(&pool).await?;

    Ok(pool)
}

/// Add a column to `table` only if it doesn't already exist.
///
/// `column_def` is the type and constraints, e.g. `"TEXT"` or
/// `"INTEGER NOT NULL DEFAULT 0"`. Caller-supplied — not bound — so do not
/// pass user input here.
async fn add_column_if_missing(
    pool: &Pool<Sqlite>,
    table: &str,
    column: &str,
    column_def: &str,
) -> Result<(), DbError> {
    let exists: bool = sqlx::query_scalar(&format!(
        "SELECT COUNT(*) > 0 FROM pragma_table_info('{}') WHERE name = ?",
        table
    ))
    .bind(column)
    .fetch_one(pool)
    .await
    .unwrap_or(false);

    if !exists {
        let sql = format!("ALTER TABLE {} ADD COLUMN {} {}", table, column, column_def);
        sqlx::query(&sql)
            .execute(pool)
            .await
            .map_err(|e| DbError::Migration(e.to_string()))?;
        tracing::info!("Added column {}.{}", table, column);
    }
    Ok(())
}

/// Run database migrations
async fn run_migrations(pool: &Pool<Sqlite>) -> Result<(), DbError> {
    // Users table - stores student information
    // Note: first_name and last_name are plaintext for teacher queries
    // Secret key is stored client-side only (not on server)
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY,
            first_name TEXT NOT NULL,
            last_name TEXT NOT NULL,
            email TEXT NOT NULL UNIQUE,
            classroom TEXT,
            data_consent INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
        "#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    // Viewers table - teachers, partners, admin who can view student data
    // Each viewer has an RSA keypair for receiving encrypted sharing grants
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS viewers (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            email TEXT NOT NULL UNIQUE,
            public_key TEXT NOT NULL,
            role TEXT NOT NULL DEFAULT 'teacher',
            created_at TEXT NOT NULL
        )
        "#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    // Add recovery_encrypted_private_key column to viewers table if it doesn't exist
    let has_viewer_recovery_column: bool = sqlx::query_scalar(
        r#"SELECT COUNT(*) > 0 FROM pragma_table_info('viewers') WHERE name = 'recovery_encrypted_private_key'"#,
    )
    .fetch_one(pool)
    .await
    .unwrap_or(false);

    if !has_viewer_recovery_column {
        sqlx::query(r#"ALTER TABLE viewers ADD COLUMN recovery_encrypted_private_key TEXT"#)
            .execute(pool)
            .await
            .map_err(|e| DbError::Migration(e.to_string()))?;
    }

    // Sharing grants - links students to viewers
    // encrypted_payload contains student's secret key encrypted with viewer's public key
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS sharing_grants (
            id TEXT PRIMARY KEY,
            grantor_id TEXT NOT NULL,
            grantee_id TEXT NOT NULL,
            encrypted_payload TEXT NOT NULL,
            granted_at TEXT NOT NULL,
            expires_at TEXT,
            revoked INTEGER NOT NULL DEFAULT 0,
            revoked_at TEXT,
            FOREIGN KEY (grantor_id) REFERENCES users(id),
            FOREIGN KEY (grantee_id) REFERENCES viewers(id),
            UNIQUE(grantor_id, grantee_id)
        )
        "#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    // Observations table - encrypted practice data
    // encrypted_data is AES-256-GCM encrypted with student's secret key
    // No key blobs needed - viewers use sharing grants to get the key
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS observations (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            timestamp TEXT NOT NULL,
            skill_path TEXT NOT NULL,
            correct INTEGER NOT NULL,
            classroom TEXT,
            deal_subfolder TEXT,
            deal_number INTEGER,
            encrypted_data TEXT NOT NULL,
            iv TEXT NOT NULL,
            created_at TEXT NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id)
        )
        "#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    // Create indexes for common queries
    sqlx::query(r#"CREATE INDEX IF NOT EXISTS idx_users_email ON users(email)"#)
        .execute(pool)
        .await
        .map_err(|e| DbError::Migration(e.to_string()))?;

    sqlx::query(r#"CREATE INDEX IF NOT EXISTS idx_users_classroom ON users(classroom)"#)
        .execute(pool)
        .await
        .map_err(|e| DbError::Migration(e.to_string()))?;

    sqlx::query(r#"CREATE INDEX IF NOT EXISTS idx_viewers_email ON viewers(email)"#)
        .execute(pool)
        .await
        .map_err(|e| DbError::Migration(e.to_string()))?;

    sqlx::query(r#"CREATE INDEX IF NOT EXISTS idx_grants_grantor ON sharing_grants(grantor_id)"#)
        .execute(pool)
        .await
        .map_err(|e| DbError::Migration(e.to_string()))?;

    sqlx::query(r#"CREATE INDEX IF NOT EXISTS idx_grants_grantee ON sharing_grants(grantee_id)"#)
        .execute(pool)
        .await
        .map_err(|e| DbError::Migration(e.to_string()))?;

    sqlx::query(r#"CREATE INDEX IF NOT EXISTS idx_observations_user_id ON observations(user_id)"#)
        .execute(pool)
        .await
        .map_err(|e| DbError::Migration(e.to_string()))?;

    sqlx::query(
        r#"CREATE INDEX IF NOT EXISTS idx_observations_classroom ON observations(classroom)"#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    sqlx::query(
        r#"CREATE INDEX IF NOT EXISTS idx_observations_timestamp ON observations(timestamp)"#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    sqlx::query(
        r#"CREATE INDEX IF NOT EXISTS idx_observations_skill_path ON observations(skill_path)"#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    // Recovery tokens table - for email-based account recovery
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS recovery_tokens (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            token_hash TEXT NOT NULL,
            created_at TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            used INTEGER NOT NULL DEFAULT 0,
            FOREIGN KEY (user_id) REFERENCES users(id)
        )
        "#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    sqlx::query(
        r#"CREATE INDEX IF NOT EXISTS idx_recovery_tokens_user_id ON recovery_tokens(user_id)"#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    // Account-merge handoff: after an admin merges a duplicate account onto a
    // keeper, this row lets the merged-away device switch itself to the keeper
    // on next load. `encrypted_payload` is the keeper identity (incl. keeper's
    // AES key) wrapped under the MERGED-AWAY account's key, so only that device
    // can unwrap it. No FK to users — the merged-away user row gets deleted.
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS account_handoff (
            from_user_id      TEXT PRIMARY KEY,
            encrypted_payload TEXT NOT NULL,
            iv                TEXT NOT NULL,
            created_at        TEXT NOT NULL,
            expires_at        TEXT NOT NULL,
            used              INTEGER NOT NULL DEFAULT 0
        )
        "#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    // One-time-use nonces for signed teacher/admin requests (ADR-0003). A nonce
    // is inserted the first time it's seen; a second insert collides on the PK
    // and the request is rejected as a replay. `expires_at` (unix millis) lets
    // us prune rows once they're older than the freshness window.
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS used_nonces (
            nonce      TEXT PRIMARY KEY,
            expires_at INTEGER NOT NULL
        )
        "#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    // Durable per-user sessions (ADR-0004). `id` is sha256(token) hex — the raw
    // token lives only in the cookie, so a DB read can't reconstruct a usable
    // session (mirrors recovery_tokens). `revoked_at IS NULL` = active.
    // `platform` ("ipad"/"mac"/…) and `browser` ("safari"/"chrome"/…) are coarse
    // classes derived from the User-Agent at session creation: enough for real
    // distinct-device metrics and for the platform-specific questions ADR-0004
    // exists to answer ("are Safari sessions dying earlier than Chrome ones?"),
    // without storing anything fingerprintable. Deliberately NO `ip` /
    // `user_agent` — see the privacy-cleanup migration below.
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS sessions (
            id          TEXT PRIMARY KEY,
            user_id     TEXT NOT NULL,
            created_at  TEXT NOT NULL,
            expires_at  TEXT NOT NULL,
            revoked_at  TEXT,
            platform    TEXT,
            browser     TEXT
        )
        "#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    sqlx::query(r#"CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)"#)
        .execute(pool)
        .await
        .map_err(|e| DbError::Migration(e.to_string()))?;

    // Device-session roster (ADR-0004 §3a): a session is a DEVICE session with
    // multiple member users. `session_users` is the membership/authorization set —
    // a user is admitted ONLY by registration or email-link recovery in that browser
    // (the one hard security boundary). user↔session is many-to-many.
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS session_users (
            session_id  TEXT NOT NULL,
            user_id     TEXT NOT NULL,
            added_at    TEXT NOT NULL,
            last_active TEXT NOT NULL,
            PRIMARY KEY (session_id, user_id)
        )
        "#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    sqlx::query(r#"CREATE INDEX IF NOT EXISTS idx_session_users_user ON session_users(user_id)"#)
        .execute(pool)
        .await
        .map_err(|e| DbError::Migration(e.to_string()))?;

    // sessions.active_user_id — the resume-as hint (a bookmark, never an authz input).
    // Guarded ALTER: prod already has the sessions table from the deployed Phase 1.
    let has_active_user: bool = sqlx::query_scalar(
        r#"SELECT COUNT(*) > 0 FROM pragma_table_info('sessions') WHERE name = 'active_user_id'"#,
    )
    .fetch_one(pool)
    .await
    .unwrap_or(false);
    if !has_active_user {
        sqlx::query(r#"ALTER TABLE sessions ADD COLUMN active_user_id TEXT"#)
            .execute(pool)
            .await
            .map_err(|e| DbError::Migration(e.to_string()))?;
    }

    // sessions.browser — coarse browser class, added alongside the privacy cleanup
    // below. `platform` alone can't separate Safari from Chrome on the same Mac,
    // which is exactly the axis ITP questions turn on. Guarded ALTER: prod already
    // has the sessions table.
    let has_browser: bool = sqlx::query_scalar(
        r#"SELECT COUNT(*) > 0 FROM pragma_table_info('sessions') WHERE name = 'browser'"#,
    )
    .fetch_one(pool)
    .await
    .unwrap_or(false);
    if !has_browser {
        sqlx::query(r#"ALTER TABLE sessions ADD COLUMN browser TEXT"#)
            .execute(pool)
            .await
            .map_err(|e| DbError::Migration(e.to_string()))?;
    }

    // Privacy cleanup (2026-07-29): `sessions.ip` and `sessions.user_agent` were
    // stamped at creation and NEVER read — no device-list UI, no anomaly check,
    // nothing in the crate SELECTs them. Retaining a client IP for the 180-day
    // session lifetime is personal data with no use, so the columns go; the coarse
    // `platform` class is kept for distinct-device metrics. NULL the values FIRST
    // so the data is destroyed even where DROP COLUMN is unavailable, then drop.
    // (Column names are fixed literals, not caller input — safe to interpolate.)
    let mut purged_any = false;
    for col in ["ip", "user_agent"] {
        let present: bool = sqlx::query_scalar(
            r#"SELECT COUNT(*) > 0 FROM pragma_table_info('sessions') WHERE name = ?"#,
        )
        .bind(col)
        .fetch_one(pool)
        .await
        .unwrap_or(false);
        if !present {
            continue;
        }

        sqlx::query(&format!("UPDATE sessions SET {col} = NULL"))
            .execute(pool)
            .await
            .map_err(|e| DbError::Migration(e.to_string()))?;
        purged_any = true;

        match sqlx::query(&format!("ALTER TABLE sessions DROP COLUMN {col}"))
            .execute(pool)
            .await
        {
            Ok(_) => tracing::info!("Dropped sessions.{col} (privacy cleanup)"),
            // Pre-3.35 SQLite has no DROP COLUMN. The values are already NULLed, so
            // the data is gone either way — leave the empty column, don't fail boot.
            Err(e) => {
                tracing::warn!("Could not drop sessions.{col} ({e}); values cleared instead")
            }
        }
    }

    // Dropping/NULLing only frees the pages — the old IP and User-Agent bytes stay
    // legible in the file until it's rewritten. VACUUM once, on the single boot that
    // performs the purge, so the values are actually gone rather than merely
    // unreachable. (Not on later boots: the loop finds no columns and skips.)
    if purged_any {
        match sqlx::query("VACUUM").execute(pool).await {
            Ok(_) => tracing::info!("VACUUMed after session privacy purge"),
            Err(e) => tracing::warn!(
                "VACUUM after session privacy purge failed ({e}); \
                 values are unreachable but may persist in freed pages"
            ),
        }
    }

    // users.last_visit — independent analytics metric, bumped on authenticated activity.
    let has_last_visit: bool = sqlx::query_scalar(
        r#"SELECT COUNT(*) > 0 FROM pragma_table_info('users') WHERE name = 'last_visit'"#,
    )
    .fetch_one(pool)
    .await
    .unwrap_or(false);
    if !has_last_visit {
        sqlx::query(r#"ALTER TABLE users ADD COLUMN last_visit TEXT"#)
            .execute(pool)
            .await
            .map_err(|e| DbError::Migration(e.to_string()))?;
    }

    // Add recovery_encrypted_key column to users table if it doesn't exist
    // SQLite doesn't support IF NOT EXISTS for ALTER TABLE, so we check first
    let has_recovery_column: bool = sqlx::query_scalar(
        r#"SELECT COUNT(*) > 0 FROM pragma_table_info('users') WHERE name = 'recovery_encrypted_key'"#,
    )
    .fetch_one(pool)
    .await
    .unwrap_or(false);

    if !has_recovery_column {
        sqlx::query(r#"ALTER TABLE users ADD COLUMN recovery_encrypted_key TEXT"#)
            .execute(pool)
            .await
            .map_err(|e| DbError::Migration(e.to_string()))?;
        tracing::info!("Added recovery_encrypted_key column to users table");
    }

    // Add recovery_code_hash column to recovery_tokens if it doesn't exist
    let has_code_column: bool = sqlx::query_scalar(
        r#"SELECT COUNT(*) > 0 FROM pragma_table_info('recovery_tokens') WHERE name = 'recovery_code_hash'"#,
    )
    .fetch_one(pool)
    .await
    .unwrap_or(false);

    if !has_code_column {
        sqlx::query(r#"ALTER TABLE recovery_tokens ADD COLUMN recovery_code_hash TEXT"#)
            .execute(pool)
            .await
            .map_err(|e| DbError::Migration(e.to_string()))?;
        tracing::info!("Added recovery_code_hash column to recovery_tokens table");
    }

    // Add used_at column to recovery_tokens if it doesn't exist. Records when a
    // token/code was FIRST claimed, so the claim paths can honor a short reuse
    // grace window (same code works on a 2nd device) instead of hard-failing the
    // instant it's used once.
    let has_used_at_column: bool = sqlx::query_scalar(
        r#"SELECT COUNT(*) > 0 FROM pragma_table_info('recovery_tokens') WHERE name = 'used_at'"#,
    )
    .fetch_one(pool)
    .await
    .unwrap_or(false);

    if !has_used_at_column {
        sqlx::query(r#"ALTER TABLE recovery_tokens ADD COLUMN used_at TEXT"#)
            .execute(pool)
            .await
            .map_err(|e| DbError::Migration(e.to_string()))?;
        tracing::info!("Added used_at column to recovery_tokens table");
    }

    // Convention cards table - stores card definitions
    // owner_id is NULL for system cards (templates/samples)
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS convention_cards (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            description TEXT,
            format TEXT NOT NULL DEFAULT 'bridge_classroom',
            owner_id TEXT REFERENCES users(id),
            card_data TEXT NOT NULL,
            visibility TEXT NOT NULL DEFAULT 'private',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
        "#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    // User-card links - many-to-many relationship between users and convention cards
    // Partners can share a card (multiple users linked to same card)
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS user_convention_cards (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id),
            card_id TEXT NOT NULL REFERENCES convention_cards(id),
            is_primary INTEGER NOT NULL DEFAULT 0,
            label TEXT,
            linked_at TEXT NOT NULL,
            UNIQUE(user_id, card_id)
        )
        "#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    // Indexes for convention cards
    sqlx::query(r#"CREATE INDEX IF NOT EXISTS idx_cards_owner ON convention_cards(owner_id)"#)
        .execute(pool)
        .await
        .map_err(|e| DbError::Migration(e.to_string()))?;

    sqlx::query(
        r#"CREATE INDEX IF NOT EXISTS idx_cards_visibility ON convention_cards(visibility)"#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    sqlx::query(
        r#"CREATE INDEX IF NOT EXISTS idx_user_cards_user ON user_convention_cards(user_id)"#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    sqlx::query(
        r#"CREATE INDEX IF NOT EXISTS idx_user_cards_card ON user_convention_cards(card_id)"#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    // ---- Card members' roles (#436, shared cards) ----
    // A card's links are its members: owner, editor or viewer. Existing links
    // are the owner's own (owner) or a public card on someone's list (viewer).
    // Idempotent: only rows still on the column default are classified, and
    // every owned card gets an owner row.
    let had_member_role: bool = sqlx::query_scalar(
        r#"SELECT COUNT(*) > 0 FROM pragma_table_info('user_convention_cards') WHERE name = 'role'"#,
    )
    .fetch_one(pool)
    .await
    .unwrap_or(false);
    add_column_if_missing(
        pool,
        "user_convention_cards",
        "role",
        "TEXT NOT NULL DEFAULT 'viewer'",
    )
    .await?;
    if !had_member_role {
        sqlx::query(
            r#"
            UPDATE user_convention_cards SET role = 'owner'
            WHERE user_id = (SELECT owner_id FROM convention_cards c WHERE c.id = card_id)
            "#,
        )
        .execute(pool)
        .await
        .map_err(|e| DbError::Migration(e.to_string()))?;
    }
    sqlx::query(
        r#"
        INSERT OR IGNORE INTO user_convention_cards (id, user_id, card_id, is_primary, label, linked_at, role)
        SELECT lower(hex(randomblob(16))), c.owner_id, c.id, 0, NULL, c.created_at, 'owner'
        FROM convention_cards c
        WHERE c.owner_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM user_convention_cards u WHERE u.card_id = c.id AND u.user_id = c.owner_id)
        "#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    // ---- Card versions and history (#436, no lost edits) ----
    // `version` counts saves; a save names the version it started from and is
    // refused (409) when the card has moved on. `card_versions` keeps every
    // saved card_data: history for members, and the common base for merging.
    add_column_if_missing(
        pool,
        "convention_cards",
        "version",
        "INTEGER NOT NULL DEFAULT 1",
    )
    .await?;
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS card_versions (
            card_id TEXT NOT NULL REFERENCES convention_cards(id),
            version INTEGER NOT NULL,
            card_data TEXT NOT NULL,
            saved_by TEXT REFERENCES users(id),
            saved_at TEXT NOT NULL,
            PRIMARY KEY (card_id, version)
        )
        "#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;
    // Invitation links: an owner shares a card with a role; whoever opens the
    // link while signed in joins with it. 30 days, revocable.
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS card_invitations (
            token TEXT PRIMARY KEY,
            card_id TEXT NOT NULL REFERENCES convention_cards(id),
            role TEXT NOT NULL,
            created_by TEXT NOT NULL REFERENCES users(id),
            created_at TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            revoked_at TEXT
        )
        "#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;
    sqlx::query(
        r#"CREATE INDEX IF NOT EXISTS idx_card_invitations_card ON card_invitations(card_id)"#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    // Print links (#482): one permanent, unguessable token per card, minted
    // the first time a member asks for the link, and the ACBL layout it
    // prints. The .org Worker renders the PDF from the card as it is now.
    add_column_if_missing(pool, "convention_cards", "print_token", "TEXT").await?;
    add_column_if_missing(
        pool,
        "convention_cards",
        "print_template",
        "TEXT NOT NULL DEFAULT 'classic'",
    )
    .await?;
    // The page printed on the back (convention-card's `secondPage`): none,
    // the ACBL's own (acbl), or the card's notes (notes).
    add_column_if_missing(
        pool,
        "convention_cards",
        "print_second_page",
        "TEXT NOT NULL DEFAULT 'none'",
    )
    .await?;
    sqlx::query(r#"CREATE UNIQUE INDEX IF NOT EXISTS idx_cards_print_token ON convention_cards(print_token)"#)
        .execute(pool)
        .await
        .map_err(|e| DbError::Migration(e.to_string()))?;

    // A print link's PDF, as last made: by a member's browser when they save
    // the card (the editor renders it), or by card-pdf-service when a link is
    // opened and none is current. Served while `version`, `template` and
    // `second_page` are the card's. One row per card.
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS card_print_pdfs (
            card_id TEXT PRIMARY KEY REFERENCES convention_cards(id),
            version INTEGER NOT NULL,
            template TEXT NOT NULL,
            pdf BLOB NOT NULL,
            made_by TEXT REFERENCES users(id),
            made_at TEXT NOT NULL
        )
        "#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;
    add_column_if_missing(
        pool,
        "card_print_pdfs",
        "second_page",
        "TEXT NOT NULL DEFAULT 'none'",
    )
    .await?;

    // Print PDFs of cards deleted before delete_card removed them too.
    sqlx::query(
        "DELETE FROM card_print_pdfs WHERE card_id NOT IN (SELECT id FROM convention_cards)",
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    // Each card's current state as its first recorded version (idempotent).
    sqlx::query(
        r#"
        INSERT OR IGNORE INTO card_versions (card_id, version, card_data, saved_by, saved_at)
        SELECT id, version, card_data, owner_id, updated_at FROM convention_cards
        "#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    // ---- Role column on users table ----
    let has_role_column: bool = sqlx::query_scalar(
        r#"SELECT COUNT(*) > 0 FROM pragma_table_info('users') WHERE name = 'role'"#,
    )
    .fetch_one(pool)
    .await
    .unwrap_or(false);

    if !has_role_column {
        sqlx::query(r#"ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'student'"#)
            .execute(pool)
            .await
            .map_err(|e| DbError::Migration(e.to_string()))?;
        tracing::info!("Added role column to users table");
    }

    let has_teacher_terms_column: bool = sqlx::query_scalar(
        r#"SELECT COUNT(*) > 0 FROM pragma_table_info('users') WHERE name = 'teacher_terms_accepted_at'"#,
    )
    .fetch_one(pool)
    .await
    .unwrap_or(false);

    if !has_teacher_terms_column {
        sqlx::query(r#"ALTER TABLE users ADD COLUMN teacher_terms_accepted_at TEXT"#)
            .execute(pool)
            .await
            .map_err(|e| DbError::Migration(e.to_string()))?;
        tracing::info!("Added teacher_terms_accepted_at column to users table");
    }

    // ---- Dashboard cleared-at columns on users table ----
    let has_attention_cleared: bool = sqlx::query_scalar(
        r#"SELECT COUNT(*) > 0 FROM pragma_table_info('users') WHERE name = 'attention_cleared_at'"#,
    )
    .fetch_one(pool)
    .await
    .unwrap_or(false);

    if !has_attention_cleared {
        sqlx::query(r#"ALTER TABLE users ADD COLUMN attention_cleared_at TEXT"#)
            .execute(pool)
            .await
            .map_err(|e| DbError::Migration(e.to_string()))?;
        tracing::info!("Added attention_cleared_at column to users table");
    }

    let has_activity_cleared: bool = sqlx::query_scalar(
        r#"SELECT COUNT(*) > 0 FROM pragma_table_info('users') WHERE name = 'activity_cleared_at'"#,
    )
    .fetch_one(pool)
    .await
    .unwrap_or(false);

    if !has_activity_cleared {
        sqlx::query(r#"ALTER TABLE users ADD COLUMN activity_cleared_at TEXT"#)
            .execute(pool)
            .await
            .map_err(|e| DbError::Migration(e.to_string()))?;
        tracing::info!("Added activity_cleared_at column to users table");
    }

    // ---- Admin name correction column on users table ----
    let has_name_corrected: bool = sqlx::query_scalar(
        r#"SELECT COUNT(*) > 0 FROM pragma_table_info('users') WHERE name = 'name_corrected_at'"#,
    )
    .fetch_one(pool)
    .await
    .unwrap_or(false);

    if !has_name_corrected {
        sqlx::query(r#"ALTER TABLE users ADD COLUMN name_corrected_at TEXT"#)
            .execute(pool)
            .await
            .map_err(|e| DbError::Migration(e.to_string()))?;
        tracing::info!("Added name_corrected_at column to users table");
    }

    // ---- Exercises table ----
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS exercises (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            description TEXT,
            created_by TEXT REFERENCES users(id),
            curriculum_path TEXT,
            visibility TEXT NOT NULL DEFAULT 'public',
            created_at TEXT NOT NULL
        )
        "#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    sqlx::query(r#"CREATE INDEX IF NOT EXISTS idx_exercises_created_by ON exercises(created_by)"#)
        .execute(pool)
        .await
        .map_err(|e| DbError::Migration(e.to_string()))?;

    sqlx::query(
        r#"CREATE INDEX IF NOT EXISTS idx_exercises_curriculum ON exercises(curriculum_path)"#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    sqlx::query(r#"CREATE INDEX IF NOT EXISTS idx_exercises_visibility ON exercises(visibility)"#)
        .execute(pool)
        .await
        .map_err(|e| DbError::Migration(e.to_string()))?;

    // ---- Exercise boards junction table ----
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS exercise_boards (
            exercise_id TEXT NOT NULL REFERENCES exercises(id) ON DELETE CASCADE,
            deal_subfolder TEXT NOT NULL,
            deal_number INTEGER NOT NULL,
            sort_order INTEGER NOT NULL,
            collection_id TEXT,
            PRIMARY KEY (exercise_id, deal_subfolder, deal_number)
        )
        "#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    sqlx::query(r#"CREATE INDEX IF NOT EXISTS idx_exercise_boards_deal ON exercise_boards(deal_subfolder, deal_number)"#)
        .execute(pool)
        .await
        .map_err(|e| DbError::Migration(e.to_string()))?;

    // ---- Classrooms table ----
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS classrooms (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            description TEXT,
            teacher_id TEXT NOT NULL REFERENCES users(id),
            join_code TEXT NOT NULL UNIQUE,
            created_at TEXT NOT NULL
        )
        "#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    sqlx::query(r#"CREATE INDEX IF NOT EXISTS idx_classrooms_teacher ON classrooms(teacher_id)"#)
        .execute(pool)
        .await
        .map_err(|e| DbError::Migration(e.to_string()))?;

    sqlx::query(r#"CREATE INDEX IF NOT EXISTS idx_classrooms_join_code ON classrooms(join_code)"#)
        .execute(pool)
        .await
        .map_err(|e| DbError::Migration(e.to_string()))?;

    // ---- Classroom members table ----
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS classroom_members (
            classroom_id TEXT NOT NULL REFERENCES classrooms(id) ON DELETE CASCADE,
            student_id TEXT NOT NULL REFERENCES users(id),
            joined_at TEXT NOT NULL,
            PRIMARY KEY (classroom_id, student_id)
        )
        "#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    sqlx::query(r#"CREATE INDEX IF NOT EXISTS idx_classroom_members_student ON classroom_members(student_id)"#)
        .execute(pool)
        .await
        .map_err(|e| DbError::Migration(e.to_string()))?;

    // ---- Assignments table ----
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS assignments (
            id TEXT PRIMARY KEY,
            exercise_id TEXT NOT NULL REFERENCES exercises(id),
            classroom_id TEXT REFERENCES classrooms(id),
            student_id TEXT REFERENCES users(id),
            assigned_by TEXT NOT NULL REFERENCES users(id),
            assigned_at TEXT NOT NULL,
            due_at TEXT,
            sort_order INTEGER,
            CHECK (
                (classroom_id IS NOT NULL AND student_id IS NULL) OR
                (classroom_id IS NULL AND student_id IS NOT NULL)
            )
        )
        "#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    sqlx::query(
        r#"CREATE INDEX IF NOT EXISTS idx_assignments_classroom ON assignments(classroom_id)"#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    sqlx::query(r#"CREATE INDEX IF NOT EXISTS idx_assignments_student ON assignments(student_id)"#)
        .execute(pool)
        .await
        .map_err(|e| DbError::Migration(e.to_string()))?;

    sqlx::query(
        r#"CREATE INDEX IF NOT EXISTS idx_assignments_exercise ON assignments(exercise_id)"#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    sqlx::query(
        r#"CREATE INDEX IF NOT EXISTS idx_assignments_assigned_by ON assignments(assigned_by)"#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    // ---- Announcements table ----
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS announcements (
            id TEXT PRIMARY KEY,
            message TEXT NOT NULL,
            type TEXT NOT NULL DEFAULT 'info',
            created_by TEXT NOT NULL,
            created_at TEXT NOT NULL,
            expires_at TEXT,
            active INTEGER NOT NULL DEFAULT 1
        )
        "#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    // ---- Compound index on observations for assignment progress queries ----
    sqlx::query(r#"CREATE INDEX IF NOT EXISTS idx_observations_deal_user ON observations(deal_subfolder, deal_number, user_id)"#)
        .execute(pool)
        .await
        .map_err(|e| DbError::Migration(e.to_string()))?;

    // ---- board_result column on observations ----
    let has_board_result: bool = sqlx::query_scalar(
        r#"SELECT COUNT(*) > 0 FROM pragma_table_info('observations') WHERE name = 'board_result'"#,
    )
    .fetch_one(pool)
    .await
    .unwrap_or(false);

    if !has_board_result {
        sqlx::query(r#"ALTER TABLE observations ADD COLUMN board_result TEXT"#)
            .execute(pool)
            .await
            .map_err(|e| DbError::Migration(e.to_string()))?;
        tracing::info!("Added board_result column to observations table");
    }

    // ---- collection_id + prerelease on observations (ADR-0001) ----
    // Board identity gains a collection dimension (subfolder names collide
    // across collections), and prerelease-flagged observations (beta boards)
    // are recorded but excluded from mastery and platform statistics.
    // See documentation/adr/. `board_version_token` is the opaque, rotation-
    // canonical PBN stamp BC records but never computes or compares (ADR-0001 §5).
    add_column_if_missing(pool, "observations", "collection_id", "TEXT").await?;
    add_column_if_missing(
        pool,
        "observations",
        "prerelease",
        "INTEGER NOT NULL DEFAULT 0",
    )
    .await?;
    add_column_if_missing(pool, "observations", "board_version_token", "TEXT").await?;

    // One-time backfill of existing rows, classified by the current skill_path
    // taxonomy: David's Practice-Bidding-Scenarios content is the
    // `uncategorized/*` set (prerelease beta); everything else is Baker Bridge.
    // Idempotent — only touches rows not yet classified (collection_id IS NULL),
    // so any rows the write path hasn't tagged yet are healed on the next boot
    // until the frontend supplies real values.
    let unclassified: i64 =
        sqlx::query_scalar(r#"SELECT COUNT(*) FROM observations WHERE collection_id IS NULL"#)
            .fetch_one(pool)
            .await
            .unwrap_or(0);
    if unclassified > 0 {
        sqlx::query(
            r#"
            UPDATE observations
            SET collection_id = CASE
                    WHEN skill_path LIKE 'uncategorized/%' THEN 'pbs-coaching'
                    ELSE 'baker-bridge'
                END,
                prerelease = CASE
                    WHEN skill_path LIKE 'uncategorized/%' THEN 1
                    ELSE 0
                END
            WHERE collection_id IS NULL
            "#,
        )
        .execute(pool)
        .await
        .map_err(|e| DbError::Migration(e.to_string()))?;
        tracing::info!(
            "Backfilled collection_id + prerelease on {} observation rows",
            unclassified
        );
    }

    // ---- Board status table ----
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS board_status (
            user_id TEXT NOT NULL,
            deal_subfolder TEXT NOT NULL,
            deal_number INTEGER NOT NULL,
            status TEXT NOT NULL DEFAULT 'not_attempted',
            achievement TEXT NOT NULL DEFAULT 'none',
            last_observation_at TEXT,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (user_id, deal_subfolder, deal_number)
        )
        "#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    sqlx::query(r#"CREATE INDEX IF NOT EXISTS idx_board_status_user_subfolder ON board_status(user_id, deal_subfolder)"#)
        .execute(pool)
        .await
        .map_err(|e| DbError::Migration(e.to_string()))?;

    // ---- Assignment-scoped board status (rollup parallel to board_status) ----
    // One row per (user, assignment, board). Holds the §5 status of the work the
    // student did INSIDE the assignment (observations tagged with assignment_id),
    // so the assignment progress bar reads a canonical rollup instead of querying
    // observations. Status-only — the bar needs just the 4-colour breakdown.
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS assignment_board_status (
            user_id TEXT NOT NULL,
            assignment_id TEXT NOT NULL,
            deal_subfolder TEXT NOT NULL,
            deal_number INTEGER NOT NULL,
            status TEXT NOT NULL DEFAULT 'not_attempted',
            last_observation_at TEXT,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (user_id, assignment_id, deal_subfolder, deal_number)
        )
        "#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    // Per-board active-time rollup columns (idle-capped). first_pass_ms = the
    // first attempt's time; total_ms = sum across all attempts/replays. Summed
    // by the assignment panel so it never scans observations for durations.
    add_column_if_missing(pool, "assignment_board_status", "first_pass_ms", "INTEGER").await?;
    add_column_if_missing(pool, "assignment_board_status", "total_ms", "INTEGER").await?;

    // The FIRST attempt's §5 status per board (teacher-only forensics). `status`
    // follows the normal latest-wins/cooldown rules; `initial_status` is frozen at
    // the first observation so the teacher grid can flag a board the student
    // originally stumbled on even after a later clean redo cleaned `status` to green.
    // Backfill (below, schema_meta-gated) re-runs the assignment recompute so
    // existing rows get it.
    add_column_if_missing(
        pool,
        "assignment_board_status",
        "initial_status",
        "TEXT NOT NULL DEFAULT 'not_attempted'",
    )
    .await?;

    sqlx::query(r#"CREATE INDEX IF NOT EXISTS idx_abs_user_assignment ON assignment_board_status(user_id, assignment_id)"#)
        .execute(pool)
        .await
        .map_err(|e| DbError::Migration(e.to_string()))?;

    // ===============================================================
    // Correctness & Mastery v2 — see documentation/CORRECTNESS_AND_MASTERY.md
    // (issue #2). Adds clear-text context fields to observations,
    // expands board_status with per-board achievement state, adds
    // schema_meta to gate one-shot data backfills, and adds
    // student_summary for teacher-dashboard rollups (§14.2).
    // ===============================================================

    // ---- New observations columns (per CORRECTNESS_AND_MASTERY.md §16) ----
    // status / wilderness populated by the recompute walker. The three
    // context fields (exercise_id, assignment_id, jungle) are set by the
    // client at insert time and used by the backend to derive wilderness.
    add_column_if_missing(pool, "observations", "status", "TEXT").await?;
    add_column_if_missing(pool, "observations", "wilderness", "TEXT").await?;
    add_column_if_missing(pool, "observations", "exercise_id", "TEXT").await?;
    add_column_if_missing(pool, "observations", "assignment_id", "TEXT").await?;
    add_column_if_missing(pool, "observations", "jungle", "INTEGER NOT NULL DEFAULT 0").await?;

    // Per-play total time spent on the board, in milliseconds (issue #7).
    // Sum of prompts[].time_ms for board-level observations, falling
    // back to result.time_taken_ms for prompt-level. Populated by the
    // frontend on insert; backfilled once at startup from the encrypted
    // blob for pre-existing rows.
    add_column_if_missing(pool, "observations", "time_taken_ms", "INTEGER").await?;

    // ---- New board_status columns (per CORRECTNESS_AND_MASTERY.md §6, §7) ----
    // The old `achievement` column is intentionally left in place; the
    // new model replaces it with the (max_stars, wild_achievement) pair,
    // and code stops reading the old column.
    add_column_if_missing(
        pool,
        "board_status",
        "wilderness",
        "TEXT NOT NULL DEFAULT 'Tame'",
    )
    .await?;
    add_column_if_missing(pool, "board_status", "last_error_date", "TEXT").await?;
    add_column_if_missing(
        pool,
        "board_status",
        "star_count",
        "INTEGER NOT NULL DEFAULT 0",
    )
    .await?;
    add_column_if_missing(
        pool,
        "board_status",
        "max_stars",
        "INTEGER NOT NULL DEFAULT 0",
    )
    .await?;
    add_column_if_missing(pool, "board_status", "last_star_update", "TEXT").await?;
    add_column_if_missing(pool, "board_status", "wild_achievement", "TEXT").await?;

    // ---- board_status.prerelease (ADR-0001) ----
    // Mirrors the observation's prerelease flag onto the per-board rollup so
    // mastery reads can exclude beta boards while the board stays navigable.
    // Manual (not add_column_if_missing) so the one-time backfill runs exactly
    // once, when the column is first created. Going forward recompute stamps it.
    let has_bs_prerelease: bool = sqlx::query_scalar(
        r#"SELECT COUNT(*) > 0 FROM pragma_table_info('board_status') WHERE name = 'prerelease'"#,
    )
    .fetch_one(pool)
    .await
    .unwrap_or(false);
    if !has_bs_prerelease {
        sqlx::query(r#"ALTER TABLE board_status ADD COLUMN prerelease INTEGER NOT NULL DEFAULT 0"#)
            .execute(pool)
            .await
            .map_err(|e| DbError::Migration(e.to_string()))?;
        // Seed from the board's most recent observation (its current release
        // state), matching how recompute_board_history stamps it going forward.
        sqlx::query(
            r#"
            UPDATE board_status
            SET prerelease = COALESCE((
                SELECT o.prerelease FROM observations o
                WHERE o.user_id = board_status.user_id
                  AND o.deal_subfolder = board_status.deal_subfolder
                  AND o.deal_number = board_status.deal_number
                ORDER BY o.timestamp DESC
                LIMIT 1
            ), 0)
            "#,
        )
        .execute(pool)
        .await
        .map_err(|e| DbError::Migration(e.to_string()))?;
        tracing::info!("Added board_status.prerelease and backfilled from observations");
    }

    // ---- Exercise soft-delete (issue #15) ----
    // Soft-delete keeps observation history intact when a teacher deletes
    // an exercise. Listings filter on `deleted_at IS NULL`; observations
    // retain their `exercise_id` text value, which references the
    // tombstoned row.
    add_column_if_missing(pool, "exercises", "deleted_at", "TEXT").await?;

    // ---- Assignment close/archive ----
    // A teacher-controlled archive flag. When set (RFC3339 timestamp), the
    // assignment stops counting as "open" work: it drops off the teacher
    // dashboard's open count + classroom cards, and the student panel shows
    // it as "Closed" (review-only) rather than current homework. NULL = open.
    // Non-destructive and reversible (reopen sets it back to NULL) — distinct
    // from DELETE, which discards the record and its results.
    add_column_if_missing(pool, "assignments", "closed_at", "TEXT").await?;

    // Indexes for the exercise usage rollup (issue #15): when listing a
    // teacher's exercises we look up assignment / observation / student
    // counts per exercise_id.
    sqlx::query(
        r#"CREATE INDEX IF NOT EXISTS idx_observations_exercise ON observations(exercise_id)"#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    // §C10: assignment_id is the hot filter for compute_assignment_stats, the
    // duration rollups, recompute_assignment_boards (per board), and the grid
    // query — all previously full-scanning the largest table. Index it.
    sqlx::query(
        r#"CREATE INDEX IF NOT EXISTS idx_observations_assignment ON observations(assignment_id)"#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    // §C9: create observations_decrypted in migrations so it always exists. It
    // was previously created only as a side effect of the admin decrypt endpoint,
    // so merge_accounts (which DELETEs from it) 500'd on any DB where decrypt had
    // never been run (fresh install / clean restore). The admin endpoint still
    // DROP+CREATEs it on each run to refresh the schema; this just guarantees a
    // baseline table is present.
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS observations_decrypted (
            observation_id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            timestamp TEXT,
            deal_subfolder TEXT,
            deal_number INTEGER,
            prompt_index INTEGER,
            correct INTEGER,
            board_result_metadata TEXT,
            board_result_payload TEXT,
            inferred_board_result TEXT,
            had_wrong_prompt INTEGER,
            prompt_count INTEGER,
            student_bid TEXT,
            expected_bid TEXT,
            student_hand TEXT,
            full_auction TEXT,
            auction_so_far TEXT,
            skill_path TEXT,
            session_id TEXT,
            decrypted_json TEXT,
            created_at TEXT DEFAULT (datetime('now'))
        )
        "#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    // ---- Index for the "is the board cold?" check (CORRECTNESS_AND_MASTERY.md §7.2) ----
    // Supports the wild_achievement promotion lookup: for a given
    // (user, board), are there any observations in [t - 6 days, t)?
    sqlx::query(
        r#"CREATE INDEX IF NOT EXISTS idx_observations_user_board_ts
           ON observations(user_id, deal_subfolder, deal_number, timestamp)"#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    // ===============================================================
    // Multiplayer table sessions (plan: multiplayer bridge tables,
    // phases 2-3). The Mac API is the system of record for session
    // metadata; live table state lives in bridge-table-service memory.
    // ===============================================================

    // Persistent join-URL codes on users. `host_code` backs the teacher's
    // evergreen /play/:hostCode URL; `invite_code` backs a player's social
    // /table/:inviteCode URL. SQLite can't add a UNIQUE column via ALTER
    // TABLE, so uniqueness is enforced with partial unique indexes below.
    add_column_if_missing(pool, "users", "host_code", "TEXT").await?;
    add_column_if_missing(pool, "users", "invite_code", "TEXT").await?;

    sqlx::query(
        r#"CREATE UNIQUE INDEX IF NOT EXISTS idx_users_host_code
           ON users(host_code) WHERE host_code IS NOT NULL"#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    sqlx::query(
        r#"CREATE UNIQUE INDEX IF NOT EXISTS idx_users_invite_code
           ON users(invite_code) WHERE invite_code IS NOT NULL"#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    // ---- Table sessions ----
    // One row per multiplayer session. Boards are NOT stored here — session
    // creation streams the raw PBN straight to the table service, which
    // parses it (bridge-encodings) and holds it in memory (v1: no result
    // persistence). seat_policy is the JSON blob the service interprets,
    // e.g. {"mode":"manual"} or
    // {"mode":"auto","pattern":"one_per_seat","seats":["S"]}.
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS table_sessions (
            id TEXT PRIMARY KEY,
            kind TEXT NOT NULL CHECK (kind IN ('teacher_set', 'adhoc')),
            owner_user_id TEXT NOT NULL REFERENCES users(id),
            classroom_id TEXT REFERENCES classrooms(id),
            exercise_id TEXT REFERENCES exercises(id),
            status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
            seat_policy TEXT NOT NULL,
            table_count INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL,
            closed_at TEXT
        )
        "#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    // Hot lookup: "the owner's open session" (join-URL resolution enforces
    // at most one open session per owner at create time).
    sqlx::query(
        r#"CREATE INDEX IF NOT EXISTS idx_table_sessions_owner_status
           ON table_sessions(owner_user_id, status)"#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    // ---- Table invitations (friendship Phase 4) ----
    // A host invites an online friend onto a seat: a reservation is placed on
    // the table service and a pending invitation persisted here so accept/decline
    // survive a reload. Ephemeral by nature (the reservation is in-memory on the
    // service), so no long history is kept — a row is resolved and left as record.
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS table_invitations (
            id           TEXT PRIMARY KEY,
            session_id   TEXT NOT NULL,
            seat         TEXT NOT NULL,
            from_user_id TEXT NOT NULL REFERENCES users(id),
            to_user_id   TEXT NOT NULL REFERENCES users(id),
            status       TEXT NOT NULL DEFAULT 'pending'
                         CHECK (status IN ('pending','accepted','declined','expired')),
            created_at   TEXT NOT NULL,
            expires_at   TEXT NOT NULL
        )
        "#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    // Hot lookup: a user's pending invitations.
    sqlx::query(
        r#"CREATE INDEX IF NOT EXISTS idx_table_invitations_to_status
           ON table_invitations(to_user_id, status)"#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    // ---- Guest users ----
    // Shark-style type-a-name guests. One row per minted guest identity so
    // the display name survives the ticket and can be linked to a real
    // account later (linked_user_id, via the merge.rs machinery — later
    // phase). No FK on session_id: guests may join demo/dev sessions that
    // have no table_sessions row.
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS guest_users (
            id TEXT PRIMARY KEY,
            display_name TEXT NOT NULL,
            session_id TEXT NOT NULL,
            linked_user_id TEXT REFERENCES users(id),
            created_at TEXT NOT NULL
        )
        "#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    sqlx::query(
        r#"CREATE INDEX IF NOT EXISTS idx_guest_users_session
           ON guest_users(session_id)"#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    // ---- Friendships (ADR-0005) ----
    // One UNDIRECTED edge per relationship, stored with the pair in canonical
    // order (user_a_id < user_b_id) as the PK. That makes ADR-0005 §1's symmetry
    // a property of the SCHEMA rather than an application invariant: a half-edge
    // is unrepresentable, and "either party may remove it" is a single DELETE.
    //
    // Both endpoints REFERENCE users(id), which is how §2 ("only enrolled members
    // can be friends") is enforced structurally — a guest has no users row, so a
    // guest edge cannot be written at all.
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS friendships (
            user_a_id  TEXT NOT NULL REFERENCES users(id),
            user_b_id  TEXT NOT NULL REFERENCES users(id),
            created_at TEXT NOT NULL,
            PRIMARY KEY (user_a_id, user_b_id),
            CHECK (user_a_id < user_b_id)
        )
        "#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    // "Who are B's friends?" — the a-side is already covered by the PK.
    sqlx::query(r#"CREATE INDEX IF NOT EXISTS idx_friendships_b ON friendships(user_b_id)"#)
        .execute(pool)
        .await
        .map_err(|e| DbError::Migration(e.to_string()))?;

    // Friend requests: the pending state, which needs its own table because a
    // request outlives the table session that produced it and has a lifecycle the
    // edge doesn't.
    //
    // `to_guest_id` is the enrollment-pending path (ADR-0005 §4): a request
    // addressed to a guest is held until they enroll. The COLUMN exists now so
    // the schema doesn't have to change later, but no route writes it yet —
    // materializing those on enrollment is Phase 5, and a pending row nothing can
    // resolve would just be a dead row.
    //
    // `declined` rows are RETAINED rather than deleted, but purely as history —
    // they do NOT bar a later request from the same sender. Treating one decline
    // as permanent gets the likely failure mode backwards here: someone declines
    // an unfamiliar prompt and is then unfriendable forever with no way to undo
    // it. Blocking is deliberately not implemented at this stage.
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS friend_requests (
            id           TEXT PRIMARY KEY,
            from_user_id TEXT NOT NULL REFERENCES users(id),
            to_user_id   TEXT REFERENCES users(id),
            to_guest_id  TEXT REFERENCES guest_users(id),
            status       TEXT NOT NULL DEFAULT 'pending'
                         CHECK (status IN ('pending','accepted','declined','expired')),
            created_at   TEXT NOT NULL,
            responded_at TEXT,
            CHECK ((to_user_id IS NOT NULL) <> (to_guest_id IS NOT NULL)),
            CHECK (from_user_id <> to_user_id)
        )
        "#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    // At most ONE pending request per ordered pair — the DB, not the handler, is
    // what stops a spam loop of duplicate pendings.
    sqlx::query(
        r#"CREATE UNIQUE INDEX IF NOT EXISTS idx_friend_requests_pending_pair
           ON friend_requests(from_user_id, to_user_id)
           WHERE status = 'pending' AND to_user_id IS NOT NULL"#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    // Inbox lookup: "my pending inbound requests".
    sqlx::query(
        r#"CREATE INDEX IF NOT EXISTS idx_friend_requests_to
           ON friend_requests(to_user_id, status)"#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    // ---- Teacher deal library (Phase 2.5) ----
    // A per-teacher hierarchy of deal material. One table covers the
    // library, favorites, AND playlists via `kind`:
    //   kind=folder → hierarchy ("Tuesday class" / "Week 3"); payload NULL.
    //   kind=file   → MATERIALIZED PBN text (uploads and playlists — the
    //                 boards are copied in at creation, never live refs, so
    //                 they can't silently diverge). payload = PBN.
    //   kind=link   → live REFERENCE to an external, evolving source
    //                 (github lesson, PBS scenario/script, random). payload
    //                 = JSON descriptor. Favorites = a folder of links; they
    //                 intentionally track the current source rather than a
    //                 frozen copy.
    // `settings` is a per-entry JSON blob applied when the entry is dealt or
    // loaded into a session (rotate with semantic labels, default board
    // mode, bot mode) — file/link only; NULL on folders. Strictly
    // per-teacher in v1 (no sharing): `owner` is NOT NULL and every
    // endpoint scopes to it. `deleted_at` soft-deletes; folder deletes
    // cascade to descendants in code — sqlx enables PRAGMA foreign_keys, but
    // a soft-delete is an UPDATE, which never fires an ON DELETE cascade, so
    // `parent_id` deliberately has no ON DELETE clause and the route walks
    // the subtree itself.
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS deal_library (
            id TEXT PRIMARY KEY,
            owner TEXT NOT NULL REFERENCES users(id),
            parent_id TEXT REFERENCES deal_library(id),
            kind TEXT NOT NULL CHECK (kind IN ('folder', 'file', 'link')),
            name TEXT NOT NULL,
            payload TEXT,
            settings TEXT,
            sort_order INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT,
            deleted_at TEXT
        )
        "#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    sqlx::query(
        r#"CREATE INDEX IF NOT EXISTS idx_deal_library_owner
           ON deal_library(owner)"#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    sqlx::query(
        r#"CREATE INDEX IF NOT EXISTS idx_deal_library_parent
           ON deal_library(parent_id)"#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    // ---- Club games (app-architecture.md M3 / D13) ----
    // Registered users' analyzed club games, stored in the extractor's NATIVE
    // normalized JSON (not flattened to PBN) so they carry event metadata and
    // the analysis rollups. This is the rich analyzed-event archive — distinct
    // from `deal_library` (curated materialized board sets) and
    // `exercise_boards` (tracked lesson references). PBN is derived on demand
    // when a board is sent to a table. Anonymous users keep games only in the
    // browser (IndexedDB); saving here is the registered-tier durability
    // benefit. `event_key` is a per-owner stable id (from the extractor) used
    // to upsert so re-loading the same game doesn't duplicate it.
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS club_games (
            id TEXT PRIMARY KEY,
            owner TEXT NOT NULL REFERENCES users(id),
            event_key TEXT,
            event_name TEXT,
            event_date TEXT,
            location TEXT,
            board_count INTEGER,
            payload TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT,
            deleted_at TEXT
        )
        "#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    sqlx::query(r#"CREATE INDEX IF NOT EXISTS idx_club_games_owner ON club_games(owner)"#)
        .execute(pool)
        .await
        .map_err(|e| DbError::Migration(e.to_string()))?;

    sqlx::query(
        r#"CREATE INDEX IF NOT EXISTS idx_club_games_owner_event
           ON club_games(owner, event_key)"#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    // ---- schema_meta — gates one-shot data migrations ----
    // Each row records that a named migration has run. Used to keep
    // the v2 backfill (in a follow-up commit) from re-running on every
    // server startup.
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS schema_meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL,
            completed_at TEXT NOT NULL
        )
        "#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    // ---- student_summary — denormalised per-student rollup (§14.2) ----
    // A cache, not source of truth: rebuildable from board_status and
    // observations at any time. Read by the teacher dashboard so the
    // GUI never spans observations across multiple students.
    sqlx::query(
        r#"
        CREATE TABLE IF NOT EXISTS student_summary (
            user_id              TEXT PRIMARY KEY,
            last_observation_at  TEXT,
            total_observations   INTEGER NOT NULL DEFAULT 0,
            distinct_lessons     INTEGER NOT NULL DEFAULT 0,
            distinct_boards_seen INTEGER NOT NULL DEFAULT 0,

            boards_not_attempted INTEGER NOT NULL DEFAULT 0,
            boards_failed        INTEGER NOT NULL DEFAULT 0,
            boards_corrected     INTEGER NOT NULL DEFAULT 0,
            boards_close_correct INTEGER NOT NULL DEFAULT 0,
            boards_clean_correct INTEGER NOT NULL DEFAULT 0,

            boards_silver        INTEGER NOT NULL DEFAULT 0,
            boards_gold          INTEGER NOT NULL DEFAULT 0,
            on_star_track        INTEGER NOT NULL DEFAULT 0,

            boards_recent_paw    INTEGER NOT NULL DEFAULT 0,
            boards_fresh_paw     INTEGER NOT NULL DEFAULT 0,

            lessons_exploring    INTEGER NOT NULL DEFAULT 0,
            lessons_learning     INTEGER NOT NULL DEFAULT 0,
            lessons_retaining    INTEGER NOT NULL DEFAULT 0,
            lessons_mastering    INTEGER NOT NULL DEFAULT 0,

            updated_at           TEXT NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id)
        )
        "#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    // ---- View: board_status with human-readable username ----
    // DROP + CREATE rather than CREATE IF NOT EXISTS because the column
    // list has changed (issue #2, CORRECTNESS_AND_MASTERY.md §16). Used
    // by the DB browser for ad-hoc lookups where user IDs aren't
    // memorable; surface the new achievement fields here too.
    sqlx::query(r#"DROP VIEW IF EXISTS board_status_by_name"#)
        .execute(pool)
        .await
        .map_err(|e| DbError::Migration(e.to_string()))?;
    sqlx::query(
        r#"
        CREATE VIEW board_status_by_name AS
        SELECT
            bs.user_id,
            u.first_name || ' ' || u.last_name AS student_name,
            u.email                            AS student_email,
            bs.deal_subfolder,
            bs.deal_number,
            bs.status,
            bs.wilderness,
            bs.last_error_date,
            bs.star_count,
            bs.max_stars,
            bs.last_star_update,
            bs.wild_achievement,
            bs.last_observation_at,
            bs.updated_at
        FROM board_status bs
        JOIN users u ON u.id = bs.user_id
        "#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    // View: sharing grants with human-readable names
    sqlx::query(
        r#"
        CREATE VIEW IF NOT EXISTS grants_by_name AS
        SELECT
            g.id,
            u.first_name || ' ' || u.last_name AS grantor_name,
            u.email AS grantor_email,
            v.name AS grantee_name,
            v.role AS grantee_role,
            g.granted_at,
            g.revoked
        FROM sharing_grants g
        JOIN users u ON u.id = g.grantor_id
        JOIN viewers v ON v.id = g.grantee_id
        "#,
    )
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    // Seed the "2/1 Intermediate" system card if it doesn't exist
    let system_card_id = "system-21-intermediate";
    let card_exists: bool =
        sqlx::query_scalar(r#"SELECT COUNT(*) > 0 FROM convention_cards WHERE id = ?"#)
            .bind(system_card_id)
            .fetch_one(pool)
            .await
            .unwrap_or(false);

    if !card_exists {
        let now = chrono::Utc::now().to_rfc3339();
        let card_data = include_str!("../seed_data/21_intermediate_card.json");

        sqlx::query(
            r#"
            INSERT INTO convention_cards (id, name, description, format, owner_id, card_data, visibility, created_at, updated_at)
            VALUES (?, ?, ?, ?, NULL, ?, 'public', ?, ?)
            "#,
        )
        .bind(system_card_id)
        .bind("2/1 Intermediate")
        .bind("Standard 2/1 Game Force system with common conventions for intermediate players")
        .bind("bridge_classroom")
        .bind(card_data)
        .bind(&now)
        .bind(&now)
        .execute(pool)
        .await
        .map_err(|e| DbError::Migration(e.to_string()))?;

        tracing::info!("Created system convention card: 2/1 Intermediate");

        // Assign to all existing users as their primary card
        let users: Vec<(String,)> = sqlx::query_as("SELECT id FROM users")
            .fetch_all(pool)
            .await
            .map_err(|e| DbError::Migration(e.to_string()))?;

        for (user_id,) in users {
            let link_id = uuid::Uuid::new_v4().to_string();
            sqlx::query(
                r#"
                INSERT OR IGNORE INTO user_convention_cards (id, user_id, card_id, is_primary, label, linked_at)
                VALUES (?, ?, ?, 1, NULL, ?)
                "#,
            )
            .bind(&link_id)
            .bind(&user_id)
            .bind(system_card_id)
            .bind(&now)
            .execute(pool)
            .await
            .map_err(|e| DbError::Migration(e.to_string()))?;
        }

        tracing::info!("Assigned 2/1 Intermediate card to all existing users");
    }

    // The seed card's first version kept program codes in text fields, which
    // a printed card showed as typed. Fix the system card in place, as a new
    // version (so printed PDFs are made afresh). Idempotent.
    fix_system_card_codes(pool, system_card_id).await?;

    // Promote collection_id into the primary keys of the board-rollup tables so
    // the same subfolder in two collections (e.g. Drury) can't conflate. Runs
    // once (schema_meta-gated), before the recompute-based backfills below so
    // they populate the new-shape tables. ADR-0001 slice 3.
    run_collection_pk_migration(pool).await?;

    // One-shot data backfill for the Correctness & Mastery v2 schema
    // additions above. Gated by `schema_meta` so it runs exactly once.
    run_v2_backfill(pool).await?;

    // One-shot backfill for the assignment_board_status rollup. Separate
    // schema_meta gate so it runs once even on DBs already past v2.
    run_assignment_status_backfill(pool).await?;

    tracing::info!("Database migrations completed successfully");
    Ok(())
}

/// The values the seed card's first version held as codes, and what the
/// corrected seed holds instead (2026-11-30): `1nt_2nt_only` is Gerber's
/// "only over NT openings" box, `two_lower_unbid` is what Unusual 2NT means
/// anyway, and `ogust` is the convention's name.
fn fix_seed_codes(card: &mut serde_json::Value) -> bool {
    let mut changed = false;
    for suit in ["two_hearts", "two_spades"] {
        if let Some(v) = card.pointer_mut(&format!("/two_level/{suit}/rebid_2nt")) {
            if v == "ogust" {
                *v = serde_json::Value::from("Ogust");
                changed = true;
            }
        }
    }
    if let Some(gerber) = card
        .pointer_mut("/slam/gerber")
        .and_then(|g| g.as_object_mut())
    {
        if gerber.get("over").and_then(|v| v.as_str()) == Some("1nt_2nt_only") {
            gerber.remove("over");
            gerber.insert(
                "only_over_nt_openings".into(),
                serde_json::Value::Bool(true),
            );
            changed = true;
        }
    }
    if let Some(u) = card
        .pointer_mut("/competitive/unusual_2nt")
        .and_then(|g| g.as_object_mut())
    {
        if u.get("shows").and_then(|v| v.as_str()) == Some("two_lower_unbid") {
            u.remove("shows");
            changed = true;
        }
    }
    changed
}

async fn fix_system_card_codes(pool: &Pool<Sqlite>, card_id: &str) -> Result<(), DbError> {
    let row: Option<(String, i64)> =
        sqlx::query_as("SELECT card_data, version FROM convention_cards WHERE id = ?")
            .bind(card_id)
            .fetch_optional(pool)
            .await
            .map_err(|e| DbError::Migration(e.to_string()))?;
    let Some((data, version)) = row else {
        return Ok(());
    };
    let Ok(mut card) = serde_json::from_str::<serde_json::Value>(&data) else {
        return Ok(());
    };
    if !fix_seed_codes(&mut card) {
        return Ok(());
    }
    let fixed =
        serde_json::to_string_pretty(&card).map_err(|e| DbError::Migration(e.to_string()))?;
    let now = chrono::Utc::now().to_rfc3339();
    let next = version + 1;
    sqlx::query(
        "UPDATE convention_cards SET card_data = ?, version = ?, updated_at = ? WHERE id = ?",
    )
    .bind(&fixed)
    .bind(next)
    .bind(&now)
    .bind(card_id)
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;
    sqlx::query(
        "INSERT OR REPLACE INTO card_versions (card_id, version, card_data, saved_by, saved_at) VALUES (?, ?, ?, NULL, ?)",
    )
    .bind(card_id)
    .bind(next)
    .bind(&fixed)
    .bind(&now)
    .execute(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;
    tracing::info!("Fixed the codes in system card {card_id} (version {next})");
    Ok(())
}

#[cfg(test)]
mod seed_code_tests {
    use super::fix_seed_codes;

    #[test]
    fn fixes_the_first_seed_and_leaves_the_corrected_one() {
        let old = include_str!("../seed_data/21_intermediate_card.json")
            .replace("\"rebid_2nt\": \"Ogust\"", "\"rebid_2nt\": \"ogust\"")
            .replace(
                "\"only_over_nt_openings\": true",
                "\"over\": \"1nt_2nt_only\"",
            );
        let mut card: serde_json::Value = serde_json::from_str(&old).unwrap();
        card["competitive"]["unusual_2nt"]["shows"] = "two_lower_unbid".into();
        assert!(fix_seed_codes(&mut card));
        let seed: serde_json::Value =
            serde_json::from_str(include_str!("../seed_data/21_intermediate_card.json")).unwrap();
        assert_eq!(card, seed);
        assert!(!fix_seed_codes(&mut card));
    }
}

/// ADR-0001 slice 3: promote `collection_id` into the primary keys of
/// `board_status`, `exercise_boards`, and `assignment_board_status`. SQLite can't
/// alter a PK, so each is a create-new → copy → drop → rename inside one
/// transaction. Gated by `schema_meta` so it runs exactly once. The backfill
/// derives each board's collection from its observations (unambiguous — no user
/// straddles collections on the same board), defaulting orphans to `baker-bridge`.
/// Runs after all board_status column adds, so the copy sees the full schema.
async fn run_collection_pk_migration(pool: &Pool<Sqlite>) -> Result<(), DbError> {
    let already_done: bool = sqlx::query_scalar(
        r#"SELECT COUNT(*) > 0 FROM schema_meta WHERE key = 'collection_id_pk_v1'"#,
    )
    .fetch_one(pool)
    .await
    .unwrap_or(false);
    if already_done {
        return Ok(());
    }

    tracing::info!("Running collection_id PK migration (slice 3)...");
    let started = std::time::Instant::now();
    let mut tx = pool
        .begin()
        .await
        .map_err(|e| DbError::Migration(format!("begin collection_pk tx: {e}")))?;

    // ---- board_status ----
    // The board_status_by_name view (created ungated earlier this boot) depends on
    // board_status; drop it before the rebuild and recreate it after.
    sqlx::query("DROP VIEW IF EXISTS board_status_by_name")
        .execute(&mut *tx)
        .await
        .map_err(|e| DbError::Migration(e.to_string()))?;
    sqlx::query(
        r#"
        CREATE TABLE board_status_new (
            user_id TEXT NOT NULL,
            collection_id TEXT NOT NULL DEFAULT 'baker-bridge',
            deal_subfolder TEXT NOT NULL,
            deal_number INTEGER NOT NULL,
            status TEXT NOT NULL DEFAULT 'not_attempted',
            achievement TEXT NOT NULL DEFAULT 'none',
            last_observation_at TEXT,
            updated_at TEXT NOT NULL,
            wilderness TEXT NOT NULL DEFAULT 'Tame',
            last_error_date TEXT,
            star_count INTEGER NOT NULL DEFAULT 0,
            max_stars INTEGER NOT NULL DEFAULT 0,
            last_star_update TEXT,
            wild_achievement TEXT,
            prerelease INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (user_id, collection_id, deal_subfolder, deal_number)
        )
        "#,
    )
    .execute(&mut *tx)
    .await
    .map_err(|e| DbError::Migration(format!("board_status_new: {e}")))?;

    sqlx::query(
        r#"
        INSERT INTO board_status_new
            (user_id, collection_id, deal_subfolder, deal_number, status, achievement,
             last_observation_at, updated_at, wilderness, last_error_date, star_count,
             max_stars, last_star_update, wild_achievement, prerelease)
        SELECT bs.user_id,
               COALESCE((SELECT o.collection_id FROM observations o
                         WHERE o.user_id = bs.user_id AND o.deal_subfolder = bs.deal_subfolder
                           AND o.deal_number = bs.deal_number AND o.collection_id IS NOT NULL
                         LIMIT 1), 'baker-bridge'),
               bs.deal_subfolder, bs.deal_number, bs.status, bs.achievement,
               bs.last_observation_at, bs.updated_at, bs.wilderness, bs.last_error_date,
               bs.star_count, bs.max_stars, bs.last_star_update, bs.wild_achievement, bs.prerelease
        FROM board_status bs
        "#,
    )
    .execute(&mut *tx)
    .await
    .map_err(|e| DbError::Migration(format!("board_status copy: {e}")))?;

    sqlx::query("DROP TABLE board_status")
        .execute(&mut *tx)
        .await
        .map_err(|e| DbError::Migration(e.to_string()))?;
    sqlx::query("ALTER TABLE board_status_new RENAME TO board_status")
        .execute(&mut *tx)
        .await
        .map_err(|e| DbError::Migration(e.to_string()))?;
    sqlx::query(r#"CREATE INDEX IF NOT EXISTS idx_board_status_user_subfolder ON board_status(user_id, deal_subfolder)"#).execute(&mut *tx).await.map_err(|e| DbError::Migration(e.to_string()))?;
    sqlx::query(
        r#"
        CREATE VIEW board_status_by_name AS
        SELECT bs.user_id,
               u.first_name || ' ' || u.last_name AS student_name,
               u.email AS student_email,
               bs.collection_id, bs.deal_subfolder, bs.deal_number, bs.status,
               bs.wilderness, bs.last_error_date, bs.star_count, bs.max_stars,
               bs.last_star_update, bs.wild_achievement, bs.prerelease,
               bs.last_observation_at, bs.updated_at
        FROM board_status bs JOIN users u ON u.id = bs.user_id
        "#,
    )
    .execute(&mut *tx)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    // ---- exercise_boards (collection_id column already exists) ----
    sqlx::query(
        r#"
        CREATE TABLE exercise_boards_new (
            exercise_id TEXT NOT NULL REFERENCES exercises(id) ON DELETE CASCADE,
            collection_id TEXT NOT NULL DEFAULT 'baker-bridge',
            deal_subfolder TEXT NOT NULL,
            deal_number INTEGER NOT NULL,
            sort_order INTEGER NOT NULL,
            PRIMARY KEY (exercise_id, collection_id, deal_subfolder, deal_number)
        )
        "#,
    )
    .execute(&mut *tx)
    .await
    .map_err(|e| DbError::Migration(format!("exercise_boards_new: {e}")))?;

    sqlx::query(
        r#"
        INSERT INTO exercise_boards_new
            (exercise_id, collection_id, deal_subfolder, deal_number, sort_order)
        SELECT exercise_id, COALESCE(NULLIF(collection_id, ''), 'baker-bridge'),
               deal_subfolder, deal_number, sort_order
        FROM exercise_boards
        "#,
    )
    .execute(&mut *tx)
    .await
    .map_err(|e| DbError::Migration(format!("exercise_boards copy: {e}")))?;

    sqlx::query("DROP TABLE exercise_boards")
        .execute(&mut *tx)
        .await
        .map_err(|e| DbError::Migration(e.to_string()))?;
    sqlx::query("ALTER TABLE exercise_boards_new RENAME TO exercise_boards")
        .execute(&mut *tx)
        .await
        .map_err(|e| DbError::Migration(e.to_string()))?;
    sqlx::query(r#"CREATE INDEX IF NOT EXISTS idx_exercise_boards_deal ON exercise_boards(deal_subfolder, deal_number)"#).execute(&mut *tx).await.map_err(|e| DbError::Migration(e.to_string()))?;

    // ---- assignment_board_status ----
    sqlx::query(
        r#"
        CREATE TABLE assignment_board_status_new (
            user_id TEXT NOT NULL,
            assignment_id TEXT NOT NULL,
            collection_id TEXT NOT NULL DEFAULT 'baker-bridge',
            deal_subfolder TEXT NOT NULL,
            deal_number INTEGER NOT NULL,
            status TEXT NOT NULL DEFAULT 'not_attempted',
            last_observation_at TEXT,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (user_id, assignment_id, collection_id, deal_subfolder, deal_number)
        )
        "#,
    )
    .execute(&mut *tx)
    .await
    .map_err(|e| DbError::Migration(format!("assignment_board_status_new: {e}")))?;

    sqlx::query(
        r#"
        INSERT INTO assignment_board_status_new
            (user_id, assignment_id, collection_id, deal_subfolder, deal_number,
             status, last_observation_at, updated_at)
        SELECT a.user_id, a.assignment_id,
               COALESCE((SELECT o.collection_id FROM observations o
                         WHERE o.user_id = a.user_id AND o.deal_subfolder = a.deal_subfolder
                           AND o.deal_number = a.deal_number AND o.collection_id IS NOT NULL
                         LIMIT 1), 'baker-bridge'),
               a.deal_subfolder, a.deal_number, a.status, a.last_observation_at, a.updated_at
        FROM assignment_board_status a
        "#,
    )
    .execute(&mut *tx)
    .await
    .map_err(|e| DbError::Migration(format!("assignment_board_status copy: {e}")))?;

    sqlx::query("DROP TABLE assignment_board_status")
        .execute(&mut *tx)
        .await
        .map_err(|e| DbError::Migration(e.to_string()))?;
    sqlx::query("ALTER TABLE assignment_board_status_new RENAME TO assignment_board_status")
        .execute(&mut *tx)
        .await
        .map_err(|e| DbError::Migration(e.to_string()))?;
    sqlx::query(r#"CREATE INDEX IF NOT EXISTS idx_abs_user_assignment ON assignment_board_status(user_id, assignment_id)"#).execute(&mut *tx).await.map_err(|e| DbError::Migration(e.to_string()))?;

    let now = chrono::Utc::now().to_rfc3339();
    sqlx::query(r#"INSERT INTO schema_meta (key, value, completed_at) VALUES (?, ?, ?)"#)
        .bind("collection_id_pk_v1")
        .bind("done")
        .bind(&now)
        .execute(&mut *tx)
        .await
        .map_err(|e| DbError::Migration(e.to_string()))?;

    tx.commit()
        .await
        .map_err(|e| DbError::Migration(format!("commit collection_pk tx: {e}")))?;
    tracing::info!(
        "collection_id PK migration complete in {:?}",
        started.elapsed()
    );
    Ok(())
}

/// One-shot backfill for `assignment_board_status`: projects existing
/// assignment-tagged observations into the per-(user, assignment, board)
/// rollup via `recompute_assignment_boards`. Gated by its own `schema_meta`
/// key so it runs exactly once, independent of the v2 backfill gate.
///
/// Gate bumped to `_v2` on 2026-07-08: the original run (2026-06-14) predated
/// the `prerelease` column, and after ADR-0001 slice-2 added it,
/// `recompute_assignment_boards`'s SELECT was missing it — so every recompute
/// crashed on the first board with observations, freezing the rollup. Re-run
/// once now that the SELECT is fixed to un-freeze all stale rollups.
///
/// Gate bumped to `_v3` on 2026-07-28: `recompute_assignment_boards` now also
/// writes `initial_status` (the first attempt's status, for the teacher
/// stumbled-marker). Existing rows have the column's DEFAULT ('not_attempted');
/// re-run once to populate it from history.
async fn run_assignment_status_backfill(pool: &Pool<Sqlite>) -> Result<(), DbError> {
    let already_done: bool = sqlx::query_scalar(
        r#"SELECT COUNT(*) > 0 FROM schema_meta WHERE key = 'assignment_board_status_backfill_v3'"#,
    )
    .fetch_one(pool)
    .await
    .unwrap_or(false);

    if already_done {
        tracing::debug!("assignment_board_status_backfill already complete, skipping");
        return Ok(());
    }

    tracing::info!("Running assignment_board_status_backfill...");
    let started = std::time::Instant::now();

    let pairs: Vec<(String, String)> = sqlx::query_as(
        r#"
        SELECT DISTINCT user_id, assignment_id
        FROM observations
        WHERE assignment_id IS NOT NULL
        "#,
    )
    .fetch_all(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    tracing::info!(
        "assignment backfill: recomputing {} (user, assignment) pairs",
        pairs.len()
    );

    let mut failed = 0_usize;
    for (user_id, assignment_id) in &pairs {
        if let Err(e) =
            crate::routes::board_status::recompute_assignment_boards(pool, user_id, assignment_id)
                .await
        {
            tracing::error!(
                "assignment backfill: recompute failed for {}/{}: {}",
                user_id,
                assignment_id,
                e
            );
            failed += 1;
        }
    }
    if failed > 0 {
        tracing::warn!("assignment backfill: {} pairs failed", failed);
    }

    let now = chrono::Utc::now().to_rfc3339();
    sqlx::query(r#"INSERT INTO schema_meta (key, value, completed_at) VALUES (?, ?, ?)"#)
        .bind("assignment_board_status_backfill_v3")
        .bind("done")
        .bind(&now)
        .execute(pool)
        .await
        .map_err(|e| DbError::Migration(e.to_string()))?;

    tracing::info!(
        "assignment_board_status_backfill complete in {:.2}s",
        started.elapsed().as_secs_f64()
    );
    Ok(())
}

/// One-shot backfill for the Correctness & Mastery v2 columns added in
/// the section above. Walks every (user, board) tuple with observations
/// through `recompute_board_history`, then rebuilds `student_summary`
/// for every user with observations. Records completion in `schema_meta`
/// so subsequent startups no-op.
///
/// See `documentation/CORRECTNESS_AND_MASTERY.md` §16 for the migration
/// plan and §14.2 for the summary table shape.
async fn run_v2_backfill(pool: &Pool<Sqlite>) -> Result<(), DbError> {
    let already_done: bool = sqlx::query_scalar(
        r#"SELECT COUNT(*) > 0 FROM schema_meta WHERE key = 'correctness_v2_backfill'"#,
    )
    .fetch_one(pool)
    .await
    .unwrap_or(false);

    if already_done {
        tracing::debug!("correctness_v2_backfill already complete, skipping");
        return Ok(());
    }

    tracing::info!("Running correctness_v2_backfill...");
    let started = std::time::Instant::now();

    // 1. Recompute board_status (and per-observation status/wilderness)
    //    for every distinct (user, board) tuple that appears in EITHER
    //    table. UNION with board_status catches orphan rows whose
    //    observations have been deleted — those get recomputed to
    //    `not_attempted` under the new rules instead of stranding stale
    //    enum values (e.g. `fresh_correct`) from the old model.
    let boards: Vec<(String, String, String, i32)> = sqlx::query_as(
        r#"
        SELECT DISTINCT user_id, COALESCE(collection_id, 'baker-bridge'), deal_subfolder, deal_number
        FROM observations
        WHERE deal_subfolder IS NOT NULL AND deal_number IS NOT NULL
        UNION
        SELECT user_id, collection_id, deal_subfolder, deal_number FROM board_status
        "#,
    )
    .fetch_all(pool)
    .await
    .map_err(|e| DbError::Migration(e.to_string()))?;

    tracing::info!(
        "v2 backfill: recomputing {} (user, board) tuples",
        boards.len()
    );

    let mut board_succeeded = 0_usize;
    let mut board_failed = 0_usize;
    for (user_id, collection_id, subfolder, deal_number) in &boards {
        match crate::routes::board_status::recompute_board_history(
            pool,
            user_id,
            collection_id,
            subfolder,
            *deal_number,
        )
        .await
        {
            Ok(()) => board_succeeded += 1,
            Err(e) => {
                tracing::error!(
                    "v2 backfill: recompute failed for {}/{}/{}/{}: {}",
                    user_id,
                    collection_id,
                    subfolder,
                    deal_number,
                    e
                );
                board_failed += 1;
            }
        }
    }
    tracing::info!(
        "v2 backfill: board_status — {} succeeded, {} failed",
        board_succeeded,
        board_failed
    );

    // 2. Build student_summary from the rebuilt board_status.
    let users_with_obs: Vec<String> =
        sqlx::query_scalar(r#"SELECT DISTINCT user_id FROM observations"#)
            .fetch_all(pool)
            .await
            .map_err(|e| DbError::Migration(e.to_string()))?;

    tracing::info!(
        "v2 backfill: building student_summary for {} users",
        users_with_obs.len()
    );

    let mut summary_failed = 0_usize;
    for user_id in &users_with_obs {
        if let Err(e) = crate::student_summary::recompute_student_summary(pool, user_id).await {
            tracing::error!("v2 backfill: summary failed for {}: {}", user_id, e);
            summary_failed += 1;
        }
    }
    if summary_failed > 0 {
        tracing::warn!(
            "v2 backfill: {} student_summary rows failed",
            summary_failed
        );
    }

    // 3. Mark complete so subsequent startups skip Steps 1 & 2.
    let now = chrono::Utc::now().to_rfc3339();
    sqlx::query(r#"INSERT INTO schema_meta (key, value, completed_at) VALUES (?, ?, ?)"#)
        .bind("correctness_v2_backfill")
        .bind("done")
        .bind(&now)
        .execute(pool)
        .await
        .map_err(|e| DbError::Migration(e.to_string()))?;

    tracing::info!(
        "correctness_v2_backfill complete in {:.2}s",
        started.elapsed().as_secs_f64()
    );
    Ok(())
}

#[derive(Debug, thiserror::Error)]
pub enum DbError {
    #[error("Failed to initialize database: {0}")]
    Init(String),

    #[error("Failed to connect to database: {0}")]
    Connection(String),

    #[error("Migration failed: {0}")]
    Migration(String),

    #[allow(dead_code)]
    #[error("Query failed: {0}")]
    Query(String),
}
