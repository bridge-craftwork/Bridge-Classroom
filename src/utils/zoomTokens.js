// The class video's tokens. Each teacher's Zoom Video SDK key and secret live,
// encrypted, in the zoom-tokens Cloudflare Worker (bridge-craftwork/zoom-tokens),
// which signs Video SDK tokens with them; usage bills to the teacher's own Zoom
// account. The Worker can't see our session cookie, so every call first gets a
// five-minute note from our API (POST /api/zoom/note) saying which signed-in
// teacher is asking.

import { apiFetch, API_URL } from './apiFetch.js'

export const ZOOM_TOKENS_URL = import.meta.env.VITE_ZOOM_TOKENS_URL || 'https://zoom-tokens.bridge-classroom.org'

async function note(userId) {
  const res = await apiFetch(`${API_URL}/zoom/note`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ acting_user_id: userId }),
  })
  if (res.status === 503) throw new Error('The class video isn’t set up on the server yet.')
  if (res.status === 401) throw new Error('Sign in again to use the class video (your sign-in on this device has expired).')
  if (res.status === 403) throw new Error('Only teachers can run the class video.')
  if (!res.ok) throw new Error(`Couldn’t check your sign-in (${res.status}).`)
  return (await res.json()).note
}

async function worker(path, userId, body = {}) {
  const n = await note(userId)
  let res
  try {
    res = await fetch(`${ZOOM_TOKENS_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ note: n, ...body }),
    })
  } catch {
    throw new Error('Couldn’t reach the Zoom token service.')
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new Error(data.error || `Zoom token service error (${res.status})`)
    err.status = res.status
    throw err
  }
  return data
}

/** {configured, key_hint}: whether this teacher has saved Zoom credentials. */
export const zoomStatus = (userId) => worker('/status', userId)
/** Save (or replace) this teacher's Video SDK key and secret. */
export const saveZoomCredentials = (userId, key, secret) => worker('/credentials', userId, { key, secret })
/** Remove this teacher's saved credentials. */
export const forgetZoomCredentials = (userId) => worker('/forget', userId)
/** {host, participant, exp}: tokens for a class video session. */
export const classTokens = (userId, session) => worker('/tokens', userId, { session })

/**
 * A class's early room, for students who arrive before the teacher: while the
 * teacher's room is open (a time window kept in the Worker), {open: true,
 * session, token}, a participant token for the session the teacher's console
 * will join; otherwise {open: false}. Needs no sign-in: the class code is the key.
 */
export async function earlyRoom(classCode) {
  try {
    const res = await fetch(`${ZOOM_TOKENS_URL}/early`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ class: classCode }),
    })
    return res.ok ? await res.json() : { open: false }
  } catch {
    return { open: false }
  }
}

/** The Zoom session name for a class: the same every week, so an early room and the teacher meet in it. */
export const classSession = (hostCode, sessionId) => (hostCode ? `class-${hostCode}` : sessionId)
