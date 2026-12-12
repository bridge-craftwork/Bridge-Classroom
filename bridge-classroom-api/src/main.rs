use axum::{
    extract::DefaultBodyLimit,
    http::{header, Method},
    routing::{delete, get, patch, post, put},
    Router,
};
use sqlx::{Pool, Sqlite};
use std::sync::Arc;
use std::time::Instant;
use tower_http::{
    cors::{Any, CorsLayer},
    trace::TraceLayer,
};
use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt};

mod auth_sig;
mod config;
mod db;
mod models;
mod obs_crypto;
mod routes;
mod student_summary;

use config::Config;

/// Application state shared across handlers
#[derive(Clone)]
pub struct AppState {
    pub db: Pool<Sqlite>,
    pub config: Arc<Config>,
    pub started_at: Instant,
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    // Initialize tracing. Default is `info`, not `debug`: at debug, tower_http
    // emits a line per request carrying the full URI and User-Agent, which grew
    // the production log to 322 MB spanning six months — including ~130 email
    // addresses that /api/diagnostics passes in its query string. At info those
    // per-request lines are gone, but a WARN/ERROR still prints inside its
    // request span, so the URI and User-Agent are there exactly when something
    // failed and we need them. `RUST_LOG=bridge_classroom_api=debug,tower_http=debug`
    // restores the firehose for local debugging.
    tracing_subscriber::registry()
        .with(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "bridge_classroom_api=info,tower_http=info".into()),
        )
        .with(tracing_subscriber::fmt::layer())
        .init();

    // Load configuration
    let config = Config::from_env()?;
    tracing::info!("Loaded configuration");

    // Initialize database. The v2 backfill (CORRECTNESS_AND_MASTERY.md
    // §16) runs inside run_migrations and handles populating
    // board_status and student_summary from existing observations.
    let db = db::init_db(&config.database_url).await?;
    tracing::info!("Database initialized");

    // Build CORS layer
    let cors = build_cors_layer(&config);

    // Create application state
    let state = AppState {
        db,
        config: Arc::new(config.clone()),
        started_at: Instant::now(),
    };

    // Friend-presence staleness sweep (flips users whose heartbeat has gone
    // quiet to offline). In-process soft state; nothing to persist.
    routes::presence::spawn_sweeper(state.clone());

    // Build router
    let app = Router::new()
        // Root and health check
        .route("/", get(root))
        .route("/health", get(health_check))
        // Auth routes
        .route("/api/auth/teacher", post(routes::authenticate_teacher))
        // Keys routes
        .route("/api/keys/admin", get(routes::get_admin_key))
        // User routes
        .route("/api/users", post(routes::create_user))
        .route("/api/users", get(routes::get_users))
        .route("/api/users/:user_id", get(routes::get_user))
        .route("/api/users/me", patch(routes::upgrade_role))
        // Viewer routes (teachers, partners, admin)
        .route("/api/viewers", post(routes::create_viewer))
        .route("/api/viewers", get(routes::get_viewers))
        .route(
            "/api/viewers/:viewer_id/public-key",
            get(routes::get_viewer_public_key),
        )
        // Sharing grant routes
        .route("/api/grants", post(routes::create_grant))
        .route("/api/grants", get(routes::get_grants))
        .route("/api/grants/:grant_id", delete(routes::revoke_grant))
        // Observation routes
        .route("/api/observations", post(routes::submit_observations))
        .route("/api/observations", get(routes::get_observations))
        .route(
            "/api/observations/metadata",
            get(routes::get_observations_metadata),
        )
        // Report-a-Problem route (files a classroom-feedback GitHub issue)
        .route("/api/report", post(routes::create_report))
        .route("/api/bug-report", post(routes::create_bug_report))
        // Multiplayer table join tickets (verified offline by bridge-table-service)
        .route("/api/table-tickets", post(routes::mint_table_ticket))
        // Multiplayer table sessions (metadata here; live state in bridge-table-service)
        .route("/api/table-sessions", post(routes::create_table_session))
        .route(
            "/api/table-sessions/:id",
            get(routes::get_table_session).delete(routes::close_table_session),
        )
        // Public join-URL resolution (persistent per-user codes → open session)
        .route("/api/play/:host_code", get(routes::resolve_host_code))
        .route("/api/table/:invite_code", get(routes::resolve_invite_code))
        .route(
            "/api/users/:user_id/host-code",
            post(routes::generate_host_code),
        )
        .route(
            "/api/users/:user_id/invite-code",
            post(routes::generate_invite_code),
        )
        // Friendships (ADR-0005). Session-authorized: every handler proves the
        // supplied acting_user_id is on the cookie's device roster. There is
        // deliberately no user-search endpoint — a request can only be addressed
        // to someone whose id the caller already has (a table co-player).
        // The class video: a note for the zoom-tokens Worker (signed-in teachers)
        .route("/api/zoom/note", post(routes::mint_zoom_note))
        .route("/api/friends", get(routes::list_friends))
        .route("/api/friends/:user_id", delete(routes::remove_friend))
        .route(
            "/api/friends/requests",
            get(routes::list_requests).post(routes::create_request),
        )
        .route(
            "/api/friends/requests/:id/accept",
            post(routes::accept_request),
        )
        .route(
            "/api/friends/requests/:id/decline",
            post(routes::decline_request),
        )
        // Friend presence (Phase 3): SSE stream of friends' live state +
        // heartbeat. Cookie-authorized (EventSource can't send x-api-key).
        .route("/api/presence/stream", get(routes::presence_stream))
        .route("/api/presence", post(routes::presence_heartbeat))
        // Table invitations (Phase 4): host invites a friend onto a seat.
        .route(
            "/api/tables/:session_id/invitations",
            post(routes::create_invitation),
        )
        .route(
            "/api/invitations/:id/accept",
            post(routes::accept_invitation),
        )
        .route(
            "/api/invitations/:id/decline",
            post(routes::decline_invitation),
        )
        // Recovery routes
        .route("/api/recovery/request", post(routes::request_recovery))
        .route("/api/recovery/claim", post(routes::claim_recovery))
        .route("/api/recovery/claim-code", post(routes::claim_by_code))
        // Durable session (ADR-0004): who-am-I + sign-out. The cookie is minted
        // on recovery-claim (see recovery.rs); no login endpoint of its own yet.
        .route(
            "/api/session",
            get(routes::get_session).delete(routes::delete_session),
        )
        // Session-gated key redelivery (ADR-0004 §3): owner-only; unwraps the
        // session user's own escrowed AES key so lapsed Safari users rehydrate
        // silently instead of via an email round-trip.
        .route("/api/session/key", get(routes::get_session_key))
        // Fire-and-forget bookmark of the active roster member (never an authz input).
        .route("/api/session/active-user", post(routes::set_active_user))
        // Durable-session BACKFILL (ADR-0004 Phase 3b, Path A): an already-logged-in
        // teacher/viewer mints a cookie via an ADR-0003 signed request — no email.
        .route("/api/session/attach", post(routes::attach_session))
        // Path B: a student (AES key only) mints a cookie by proving key possession
        // via a challenge–response — no email. challenge issues, claim mints.
        .route(
            "/api/session/attach/challenge",
            post(routes::attach_challenge),
        )
        .route("/api/session/attach/claim", post(routes::attach_claim))
        // Convention card routes
        .route("/api/cards", get(routes::list_cards))
        .route("/api/cards", post(routes::create_card))
        .route("/api/cards/:card_id", get(routes::get_card))
        .route("/api/cards/:card_id", put(routes::update_card))
        .route("/api/cards/:card_id", delete(routes::delete_card))
        .route(
            "/api/cards/:card_id/versions",
            get(routes::list_card_versions),
        )
        .route(
            "/api/cards/:card_id/invitations",
            get(routes::list_card_invitations).post(routes::create_card_invitation),
        )
        .route(
            "/api/cards/:card_id/invitations/:token",
            delete(routes::revoke_card_invitation),
        )
        .route(
            "/api/cards/:card_id/members",
            get(routes::list_card_members),
        )
        .route(
            "/api/cards/:card_id/members/:user_id",
            patch(routes::change_card_member_role).delete(routes::remove_card_member),
        )
        .route(
            "/api/cards/:card_id/print-link",
            post(routes::card_print_link),
        )
        .route(
            "/api/cards/:card_id/print-pdf",
            put(routes::store_card_print_pdf).layer(DefaultBodyLimit::max(routes::PRINT_PDF_LIMIT)),
        )
        .route("/api/cards/print/:token", get(routes::print_card))
        .route(
            "/api/cards/join/:token",
            get(routes::preview_card_invitation).post(routes::join_card),
        )
        .route(
            "/api/cards/:card_id/versions/:version",
            get(routes::get_card_version),
        )
        .route("/api/users/:user_id/cards", get(routes::get_user_cards))
        .route("/api/users/:user_id/cards", post(routes::link_card_to_user))
        .route(
            "/api/users/:user_id/cards/:card_id",
            delete(routes::unlink_card_from_user),
        )
        // Classroom routes
        .route("/api/classrooms", post(routes::create_classroom))
        .route("/api/classrooms", get(routes::list_classrooms))
        .route("/api/classrooms/:id", get(routes::get_classroom))
        .route("/api/join/:join_code", get(routes::get_join_info))
        .route("/api/join/:join_code", post(routes::join_classroom))
        .route(
            "/api/classrooms/:id/members/:uid",
            delete(routes::remove_member),
        )
        .route(
            "/api/classrooms/:id/members/leave",
            post(routes::leave_classroom),
        )
        // Exercise routes
        .route(
            "/api/exercises",
            post(routes::create_exercise).get(routes::list_exercises),
        )
        .route(
            "/api/exercises/:id",
            get(routes::get_exercise)
                .put(routes::update_exercise)
                .delete(routes::delete_exercise),
        )
        // Teacher deal library routes (Phase 2.5)
        .route(
            "/api/deal-library",
            post(routes::create_deal_library_entry).get(routes::list_deal_library),
        )
        .route(
            "/api/deal-library/:id",
            get(routes::get_deal_library_entry)
                .put(routes::update_deal_library_entry)
                .delete(routes::delete_deal_library_entry),
        )
        // Club games — registered users' analyzed-event archive (M3)
        .route(
            "/api/club-games",
            post(routes::save_club_game).get(routes::list_club_games),
        )
        .route(
            "/api/club-games/:id",
            get(routes::get_club_game).delete(routes::delete_club_game),
        )
        // Assignment routes
        .route(
            "/api/assignments",
            post(routes::create_assignment).get(routes::list_assignments),
        )
        .route(
            "/api/assignments/:id",
            get(routes::get_assignment).delete(routes::delete_assignment),
        )
        .route(
            "/api/assignments/:id/closed",
            put(routes::set_assignment_closed),
        )
        .route("/api/assignments/:id/due", put(routes::set_assignment_due))
        // Board status routes
        .route("/api/board-status", get(routes::get_board_status))
        .route("/api/assignment-status", get(routes::get_assignment_status))
        .route("/api/student-summaries", get(routes::get_student_summaries))
        .route("/api/lesson-mastery", get(routes::get_lesson_mastery))
        // Teacher dashboard routes
        .route("/api/teacher/dashboard", get(routes::teacher_dashboard))
        .route(
            "/api/teacher/dashboard/clear",
            post(routes::clear_dashboard_panel),
        )
        // Announcement routes
        .route(
            "/api/announcements/active",
            get(routes::get_active_announcement),
        )
        .route(
            "/api/admin/announcement",
            post(routes::set_announcement).delete(routes::clear_announcement),
        )
        // Diagnostics routes
        .route(
            "/api/diagnostics",
            post(routes::log_diagnostics).get(routes::log_diagnostic_get),
        )
        // Admin routes
        .route("/api/admin/stats", get(routes::admin_stats))
        .route("/api/admin/health", get(routes::admin_health))
        .route("/api/admin/merge-dryrun", get(routes::merge_dry_run))
        .route("/api/admin/merge-accounts", post(routes::merge_accounts))
        .route("/api/account-handoff", get(routes::get_account_handoff))
        .route(
            "/api/account-handoff/consume",
            post(routes::consume_account_handoff),
        )
        .route("/api/admin/users/search", get(routes::admin_search_user))
        .route("/api/admin/users/:id", patch(routes::admin_correct_name))
        .route(
            "/api/admin/decrypt-observations",
            post(routes::admin_decrypt_observations),
        )
        .route(
            "/api/admin/backfill-active-time",
            post(routes::admin_backfill_active_time),
        )
        .layer(cors)
        .layer(
            TraceLayer::new_for_http().make_span_with(|request: &axum::http::Request<_>| {
                let ua = request
                    .headers()
                    .get(header::USER_AGENT)
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("-");
                tracing::info_span!(
                    "request",
                    method = %request.method(),
                    uri = %request.uri(),
                    version = ?request.version(),
                    user_agent = %ua,
                )
            }),
        )
        .with_state(state);

    // Start server
    let addr = config.server_addr();
    tracing::info!("Starting server on {}", addr);

    let listener = tokio::net::TcpListener::bind(&addr).await?;
    axum::serve(listener, app).await?;

    Ok(())
}

/// Build CORS layer from configuration.
///
/// ADR-0004 Phase 2: the pinned-origins branch allows credentials so the
/// durable session cookie rides on same-site API calls from the real origins.
/// This is **backward-compatible** — `allow_credentials(true)` is inert for
/// callers that send no credentials, and the explicit method/header/origin
/// lists keep it CORS-spec-legal (credentials forbid wildcards). The only
/// unsafe order is the frontend sending `credentials:'include'` *before* this
/// deploys; backend-first is safe.
fn build_cors_layer(config: &Config) -> CorsLayer {
    let origins = config.allowed_origins.clone();

    if origins.is_empty() || origins.iter().any(|o| o == "*") {
        // §S8 dev-only open fallback. Deliberately **without** credentials: an
        // `Any` (`*`) origin cannot carry a session cookie (the spec forbids
        // `*` + credentials), so this mode can never leak one. It should never
        // be reached in prod — prod pins an explicit origin list.
        tracing::warn!(
            "CORS is OPEN (allow_origin=Any) because ALLOWED_ORIGINS is empty or contains '*'. \
             Session cookies will NOT work in this mode; set an explicit origin list in prod (§S8)."
        );
        CorsLayer::new()
            .allow_origin(Any)
            .allow_methods([
                Method::GET,
                Method::POST,
                Method::PUT,
                Method::PATCH,
                Method::DELETE,
                Method::OPTIONS,
            ])
            // Includes the ADR-0003 signed-request headers (x-bc-*) so the
            // browser's CORS preflight for signed admin/teacher calls (e.g. the
            // account-merge GUI) isn't blocked. Without them the POST fails with
            // "Failed to fetch" even though the endpoint is reachable.
            .allow_headers([
                header::CONTENT_TYPE,
                header::AUTHORIZATION,
                "x-api-key".parse().unwrap(),
                "x-bc-user".parse().unwrap(),
                "x-bc-timestamp".parse().unwrap(),
                "x-bc-nonce".parse().unwrap(),
                "x-bc-signature".parse().unwrap(),
            ])
    } else {
        // Specific origins
        let allowed: Vec<_> = origins.iter().filter_map(|o| o.parse().ok()).collect();

        CorsLayer::new()
            .allow_origin(allowed)
            .allow_credentials(true)
            .allow_methods([
                Method::GET,
                Method::POST,
                Method::PUT,
                Method::PATCH,
                Method::DELETE,
                Method::OPTIONS,
            ])
            // Includes the ADR-0003 signed-request headers (x-bc-*) so the
            // browser's CORS preflight for signed admin/teacher calls (e.g. the
            // account-merge GUI) isn't blocked. Without them the POST fails with
            // "Failed to fetch" even though the endpoint is reachable.
            .allow_headers([
                header::CONTENT_TYPE,
                header::AUTHORIZATION,
                "x-api-key".parse().unwrap(),
                "x-bc-user".parse().unwrap(),
                "x-bc-timestamp".parse().unwrap(),
                "x-bc-nonce".parse().unwrap(),
                "x-bc-signature".parse().unwrap(),
            ])
    }
}

/// Health check endpoint
async fn root() -> &'static str {
    "Bridge Classroom API — an educational platform for learning the card game of bridge."
}

async fn health_check() -> &'static str {
    "OK"
}
