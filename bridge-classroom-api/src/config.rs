use std::collections::HashMap;
use std::env;

/// Application configuration loaded from environment variables
#[derive(Debug, Clone)]
pub struct Config {
    /// Database URL (SQLite path)
    pub database_url: String,

    /// API key for authenticating requests
    pub api_key: String,

    /// Teacher's public key (base64-encoded SPKI)
    pub teacher_public_key: String,

    /// Teacher's password for dashboard access
    pub teacher_password: String,

    /// Comma-separated list of allowed CORS origins
    pub allowed_origins: Vec<String>,

    /// Server host
    pub host: String,

    /// Server port
    pub port: u16,

    /// Secret for encrypting recovery keys (optional)
    pub recovery_secret: Option<String>,

    /// Interim admin gate secret, superseded by signed-request auth (ADR-0003).
    /// Retained (loaded but intentionally unread) so the value stays provisioned
    /// in the plist and the old gate can be reinstated without re-minting.
    #[allow(dead_code)]
    pub admin_secret: Option<String>,

    /// Resend API key for sending emails (optional)
    pub resend_api_key: Option<String>,

    /// From email address for recovery emails
    pub from_email: String,

    /// Gmail account that sends recovery emails over SMTP (optional). Preferred
    /// over Resend when set with `gmail_app_password`: Comcast/AT&T/Yahoo refuse
    /// connections from Resend's shared SES servers (421 4.4.1), delaying codes
    /// by hours, but accept Gmail's. Resend stays as the fallback.
    pub gmail_smtp_user: Option<String>,

    /// Google app password for `gmail_smtp_user` (needs 2-Step Verification).
    pub gmail_app_password: Option<String>,

    /// Default GitHub token for "Report a Problem" issues (optional). Owned by
    /// the platform maintainer (Rick); files baker-bridge + default-repo reports,
    /// so those issues are authored by Rick. Scoped to Issues:write on those
    /// repos. When the selected token is unset, the endpoint degrades gracefully
    /// (503) so the UI can say so.
    pub github_issues_token: Option<String>,

    /// PBS-specific token (optional). Owned by David; files `pbs-coaching`
    /// reports so they're authored by *David* — which means GitHub doesn't email
    /// him a "new issue" notification for reports on his own content (his own
    /// action), matching the pre-multi-repo behavior. Falls back to
    /// `github_issues_token` when unset.
    pub github_issues_token_pbs: Option<String>,

    /// owner/repo that classroom-feedback issues are filed into when the
    /// collection is unknown/absent (the catch-all). Filed under the default
    /// token, so it should be a repo that token owns.
    pub github_issues_repo: String,

    /// PAT for the in-app bug-report "beetle" (issue path). Owned by Rick,
    /// fine-grained, scoped to the private artifacts repo with Contents +
    /// Issues read/write. When unset the /api/bug-report endpoint degrades
    /// gracefully (503). Distinct from the content-report tokens above —
    /// beetle reports are about the *app*, not lesson content.
    pub bug_artifacts_token: Option<String>,

    /// owner/repo the beetle commits bundles into and files issues in
    /// (same repo, so inline screenshots render off the viewer's session).
    /// Private; maintainers only.
    pub bug_artifacts_repo: String,

    /// Public mirror of beetle reports, by `context.env.app`: the app name to
    /// the public `owner/repo` that also gets an issue (the note, board and
    /// cards, never the reporter's name, email or screenshot) when the client
    /// asks (`context.report.public`). Parsed from `BUG_PUBLIC_REPOS`, e.g.
    /// `auction-explorer=bridge-craftwork/rusty-bidding-bot`; empty (the
    /// default) means no app has a public repo.
    pub bug_public_repos: HashMap<String, String>,

    /// PAT for those public issues (optional): fine-grained, Issues
    /// read/write on the public repos only. Falls back to `bug_artifacts_token`
    /// when unset (which then needs access to them).
    pub bug_public_token: Option<String>,

    /// HMAC secret for minting table-service join tickets (optional).
    /// Shared with bridge-table-service, which verifies tickets offline.
    /// When unset, POST /api/table-tickets degrades gracefully (503).
    /// Doubles as the X-Service-Secret for the table service's admin
    /// endpoints (session create/close).
    pub table_ticket_secret: Option<String>,

    /// Base URL of bridge-table-service, used for the session-create /
    /// session-close admin calls. The Mac↔droplet seam is deliberately
    /// thin: this plus the ticket mint are the only integration points.
    pub table_service_url: String,

    /// Base URL of card-pdf-service, the generic convention card renderer
    /// (POST a card, get its ACBL PDF). A print link's PDF is made there:
    /// GET /api/cards/print/:token.pdf.
    pub card_pdf_url: String,

    /// This API's key for card-pdf-service (optional), sent as
    /// `X-Render-Key`: it exempts the API's calls from the per-IP rate limit
    /// the service puts on everyone else.
    pub card_pdf_key: Option<String>,

    /// Whether the durable session cookie (ADR-0004) is marked `Secure` and
    /// uses the `__Host-` prefix. True in prod (behind Cloudflare HTTPS).
    /// Set `COOKIE_SECURE=false` for plain-http local dev if the browser
    /// refuses to store the cookie; defaults to true.
    pub cookie_secure: bool,

    /// HMAC secret shared with the zoom-tokens Worker (optional). The API signs
    /// a short note naming a signed-in teacher (POST /api/zoom/note); the Worker
    /// checks it offline before using that teacher's Zoom credentials. When
    /// unset, the note endpoint answers 503 and the class video is unavailable.
    pub zoom_note_secret: Option<String>,
}

impl Config {
    /// Load configuration from environment variables
    pub fn from_env() -> Result<Self, ConfigError> {
        // Load .env file if it exists (for development)
        let _ = dotenvy::dotenv();

        let database_url = env::var("DATABASE_URL")
            .unwrap_or_else(|_| "sqlite:./data/bridge_classroom.db".to_string());

        let api_key = env::var("API_KEY").map_err(|_| ConfigError::MissingEnvVar("API_KEY"))?;

        let teacher_public_key = env::var("TEACHER_PUBLIC_KEY").unwrap_or_default(); // Optional - can be empty initially

        let teacher_password =
            env::var("TEACHER_PASSWORD").unwrap_or_else(|_| "changeme".to_string()); // Default for development

        // Dev default covers the Vite dev ports (5173, and lane2's 5174) plus
        // the Vite preview port (4173). Prod sets the full pinned list incl. the
        // real domains via the launchd plist. Keep this list explicit (no "*")
        // so the credentialed CORS branch (ADR-0004) is used by default.
        let allowed_origins = env::var("ALLOWED_ORIGINS")
            .unwrap_or_else(|_| {
                "http://localhost:5173,http://localhost:5174,http://localhost:4173".to_string()
            })
            .split(',')
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();

        let host = env::var("HOST").unwrap_or_else(|_| "127.0.0.1".to_string());

        let port = env::var("PORT")
            .unwrap_or_else(|_| "3000".to_string())
            .parse()
            .map_err(|_| ConfigError::InvalidPort)?;

        let recovery_secret = env::var("RECOVERY_SECRET").ok();
        // Treat empty ADMIN_SECRET the same as unset (fail closed downstream).
        let admin_secret = env::var("ADMIN_SECRET")
            .ok()
            .filter(|s| !s.trim().is_empty());
        let resend_api_key = env::var("RESEND_API_KEY").ok();
        let from_email = env::var("FROM_EMAIL")
            .unwrap_or_else(|_| "Bridge Classroom <noreply@mail.bridge-classroom.org>".to_string());
        let gmail_smtp_user = env::var("GMAIL_SMTP_USER")
            .ok()
            .filter(|s| !s.trim().is_empty());
        // Google shows app passwords in groups of four ("abcd efgh ..."); accept
        // them pasted with the spaces.
        let gmail_app_password = env::var("GMAIL_APP_PASSWORD")
            .ok()
            .map(|s| s.split_whitespace().collect::<String>())
            .filter(|s| !s.is_empty());

        // Treat an empty GITHUB_ISSUES_TOKEN the same as unset.
        let github_issues_token = env::var("GITHUB_ISSUES_TOKEN")
            .ok()
            .filter(|s| !s.trim().is_empty());
        // Optional PBS-only token (David's PAT). Empty == unset == fall back to
        // the default token for PBS reports.
        let github_issues_token_pbs = env::var("GITHUB_ISSUES_TOKEN_PBS")
            .ok()
            .filter(|s| !s.trim().is_empty());
        // Catch-all repo for unknown/absent collections. Filed under the default
        // token, so it defaults to the app repo (Rick's), NOT David's PBS repo —
        // a mis-tagged report shouldn't land on David. Must be a repo the default
        // token can write to. GITHUB_ISSUES_REPO can override.
        let github_issues_repo = env::var("GITHUB_ISSUES_REPO")
            .unwrap_or_else(|_| "bridge-craftwork/Bridge-Classroom".to_string());

        // Beetle bug-report token (Rick's PAT for the private artifacts repo).
        // Empty == unset == the /api/bug-report endpoint 503s.
        let bug_artifacts_token = env::var("BUG_ARTIFACTS_TOKEN")
            .ok()
            .filter(|s| !s.trim().is_empty());
        let bug_artifacts_repo = env::var("BUG_ARTIFACTS_REPO")
            .unwrap_or_else(|_| "bridge-craftwork/bridge-classroom-bug-artifacts".to_string());

        let bug_public_repos =
            parse_public_repos(&env::var("BUG_PUBLIC_REPOS").unwrap_or_default());
        let bug_public_token = env::var("BUG_PUBLIC_TOKEN")
            .ok()
            .filter(|s| !s.trim().is_empty());

        // Treat an empty TABLE_TICKET_SECRET the same as unset.
        let table_ticket_secret = env::var("TABLE_TICKET_SECRET")
            .ok()
            .filter(|s| !s.trim().is_empty());

        let table_service_url = env::var("TABLE_SERVICE_URL")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "https://tables.bridge-craftwork.com".to_string());

        let card_pdf_url = env::var("CARD_PDF_URL")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "https://card-pdf.bridge-craftwork.com".to_string());

        let card_pdf_key = env::var("CARD_PDF_KEY")
            .ok()
            .filter(|s| !s.trim().is_empty());

        // Defaults to true (prod). Only an explicit "false"/"0" disables it.
        let zoom_note_secret = env::var("ZOOM_NOTE_SECRET")
            .ok()
            .filter(|s| !s.trim().is_empty());

        let cookie_secure = env::var("COOKIE_SECURE")
            .map(|v| !matches!(v.trim(), "false" | "0"))
            .unwrap_or(true);

        Ok(Config {
            database_url,
            api_key,
            teacher_public_key,
            teacher_password,
            allowed_origins,
            host,
            port,
            recovery_secret,
            admin_secret,
            resend_api_key,
            from_email,
            gmail_smtp_user,
            gmail_app_password,
            github_issues_token,
            github_issues_token_pbs,
            github_issues_repo,
            bug_artifacts_token,
            bug_artifacts_repo,
            bug_public_repos,
            bug_public_token,
            table_ticket_secret,
            table_service_url,
            card_pdf_url,
            card_pdf_key,
            cookie_secure,
            zoom_note_secret,
        })
    }

    /// Get the server address as a string
    pub fn server_addr(&self) -> String {
        format!("{}:{}", self.host, self.port)
    }
}

#[derive(Debug, thiserror::Error)]
pub enum ConfigError {
    #[error("Missing required environment variable: {0}")]
    MissingEnvVar(&'static str),

    #[error("Invalid port number")]
    InvalidPort,
}

/// Parse `BUG_PUBLIC_REPOS`: comma-separated `app=owner/repo` pairs. Blank
/// entries, entries without `=`, and repos that are not exactly `owner/repo`
/// are skipped, so a typo disables one mapping instead of the service.
pub fn parse_public_repos(raw: &str) -> HashMap<String, String> {
    let mut out = HashMap::new();
    for pair in raw.split(',') {
        let Some((app, repo)) = pair.split_once('=') else {
            continue;
        };
        let (app, repo) = (app.trim(), repo.trim());
        let mut parts = repo.split('/');
        let ok = matches!((parts.next(), parts.next(), parts.next()), (Some(o), Some(r), None) if !o.is_empty() && !r.is_empty())
            && repo
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || "-_./".contains(c));
        if !app.is_empty() && ok {
            out.insert(app.to_string(), repo.to_string());
        }
    }
    out
}

#[cfg(test)]
mod public_repos_tests {
    use super::parse_public_repos;

    #[test]
    fn parses_pairs_and_skips_bad_entries() {
        let m = parse_public_repos(
            " auction-explorer = bridge-craftwork/rusty-bidding-bot , other=o/r,nope,=x/y,bad=a/b/c,empty=,spaced=a b/c",
        );
        assert_eq!(m.len(), 2);
        assert_eq!(m["auction-explorer"], "bridge-craftwork/rusty-bidding-bot");
        assert_eq!(m["other"], "o/r");
        assert!(parse_public_repos("").is_empty());
    }
}
