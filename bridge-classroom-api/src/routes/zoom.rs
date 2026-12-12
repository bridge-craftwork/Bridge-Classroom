//! Notes for the zoom-tokens Worker (the class video).
//!
//! Each teacher's Zoom Video SDK key and secret live, encrypted, in a
//! Cloudflare Worker (repo bridge-craftwork/zoom-tokens), which signs Video SDK
//! tokens with them. The Worker can't see our session cookie, so a teacher's
//! browser first gets a note from here: `{sub, name, role: "teacher", aud:
//! "zoom", exp}` for five minutes, signed with `ZOOM_NOTE_SECRET` in the same
//! format as the table tickets. The Worker checks it offline.

use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    Json,
};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use ring::hmac;
use serde::{Deserialize, Serialize};

use crate::routes::session::require_roster_member;
use crate::AppState;

/// A note only has to get from the browser to the Worker.
const NOTE_TTL_SECONDS: i64 = 5 * 60;

#[derive(Deserialize)]
pub struct ZoomNoteRequest {
    pub acting_user_id: String,
}

#[derive(Serialize)]
pub struct ZoomNoteResponse {
    pub note: String,
    pub expires_at: i64,
}

#[derive(Serialize)]
struct NotePayload<'a> {
    sub: &'a str,
    name: &'a str,
    role: &'a str,
    aud: &'a str,
    exp: i64,
}

/// POST /api/zoom/note — for the signed-in teacher only.
pub async fn mint_zoom_note(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(req): Json<ZoomNoteRequest>,
) -> Result<Json<ZoomNoteResponse>, (StatusCode, String)> {
    let Some(secret) = state.config.zoom_note_secret.as_deref() else {
        return Err((
            StatusCode::SERVICE_UNAVAILABLE,
            "the class video is not set up".to_string(),
        ));
    };
    // The cookie proves who this is; the acting user must be on its roster.
    require_roster_member(&state, &headers, &req.acting_user_id).await?;

    let row: Option<(String, String, String)> =
        sqlx::query_as("SELECT first_name, last_name, role FROM users WHERE id = ?")
            .bind(&req.acting_user_id)
            .fetch_optional(&state.db)
            .await
            .map_err(|e| {
                tracing::error!("zoom note user lookup failed: {e}");
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "lookup failed".to_string(),
                )
            })?;
    let Some((first, last, role)) = row else {
        return Err((StatusCode::NOT_FOUND, "user not found".to_string()));
    };
    if role != "teacher" && role != "admin" {
        return Err((
            StatusCode::FORBIDDEN,
            "only teachers run a class video".to_string(),
        ));
    }

    let name = format!("{first} {last}").trim().to_string();
    let exp = chrono::Utc::now().timestamp() + NOTE_TTL_SECONDS;
    let note = sign_note(
        &NotePayload {
            sub: &req.acting_user_id,
            name: &name,
            role: "teacher",
            aud: "zoom",
            exp,
        },
        secret,
    );
    Ok(Json(ZoomNoteResponse {
        note,
        expires_at: exp,
    }))
}

fn sign_note(payload: &NotePayload, secret: &str) -> String {
    let body = URL_SAFE_NO_PAD.encode(serde_json::to_vec(payload).unwrap());
    let key = hmac::Key::new(hmac::HMAC_SHA256, secret.as_bytes());
    let sig = URL_SAFE_NO_PAD.encode(hmac::sign(&key, body.as_bytes()).as_ref());
    format!("{body}.{sig}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_note_is_the_payload_and_its_signature() {
        let note = sign_note(
            &NotePayload {
                sub: "u1",
                name: "Rick",
                role: "teacher",
                aud: "zoom",
                exp: 1_800_000_000,
            },
            "s",
        );
        let (body, sig) = note.split_once('.').unwrap();
        let payload: serde_json::Value =
            serde_json::from_slice(&URL_SAFE_NO_PAD.decode(body).unwrap()).unwrap();
        assert_eq!(payload["aud"], "zoom");
        assert_eq!(payload["sub"], "u1");
        let key = hmac::Key::new(hmac::HMAC_SHA256, b"s");
        hmac::verify(&key, body.as_bytes(), &URL_SAFE_NO_PAD.decode(sig).unwrap()).unwrap();
    }
}
