// 📸 A student's screen, as they see it: the teacher asks over the table
// service, the student's page takes a picture of its own window (their layout
// at their window size, the video window and polls included) and sends it
// back. No prompt to the student.
//
//   console  → service  {t:'peek', sub}
//   service  → student  {t:'peek', id}
//   student  → service  {t:'peek_shot', id, image: 'data:image/jpeg;base64,…', w, h, dpr, ua}
//   service  → console  {t:'peek_shot', sub, name, id, image, w, h, dpr, ua}

/** The most the service passes on, as a data: URL's length. */
export const MAX_SHOT_CHARS = 3_000_000
/** Widest picture sent, in pixels. */
export const MAX_SHOT_W = 1600

/** How long the console waits for a picture (a slow Chromebook can take a while). */
export const PEEK_TIMEOUT_MS = 30_000
/** How long the student's page tries before it says it couldn't. */
export const CAPTURE_DEADLINE_MS = 20_000

/** The scale to draw a window `w` CSS pixels wide at: sharp on a retina screen, at most MAX_SHOT_W wide. */
export function shotScale(w, dpr = 1) {
  return Math.max(0.1, Math.min(dpr || 1, MAX_SHOT_W / Math.max(1, w)))
}

/** JPEG qualities to try, then each again at a smaller size, until it fits. */
export const SHOT_STEPS = [
  { q: 0.72, s: 1 }, { q: 0.55, s: 1 }, { q: 0.45, s: 0.75 }, { q: 0.4, s: 0.5 }, { q: 0.35, s: 0.35 },
]

/** The first encoding that fits under `max` characters (encode(q, s) → data URL), or null. */
export function fitShot(encode, max = MAX_SHOT_CHARS) {
  for (const { q, s } of SHOT_STEPS) {
    const url = encode(q, s)
    if (url && url.length <= max) return url
  }
  return null
}

/** "iPad Safari", "Mac Chrome", "Windows Edge"… from a user agent. */
export function describeBrowser(ua = '') {
  const device = /iPad/.test(ua) ? 'iPad'
    : /iPhone/.test(ua) ? 'iPhone'
      : /Android/.test(ua) ? 'Android'
        : /CrOS/.test(ua) ? 'Chromebook'
          : /Windows/.test(ua) ? 'Windows'
            : /Macintosh|Mac OS X/.test(ua) ? 'Mac'
              : /Linux/.test(ua) ? 'Linux' : ''
  const browser = /Edg(e|A|iOS)?\//.test(ua) ? 'Edge'
    : /Firefox|FxiOS/.test(ua) ? 'Firefox'
      : /OPR\//.test(ua) ? 'Opera'
        : /Chrome|CriOS/.test(ua) ? 'Chrome'
          : /Safari/.test(ua) ? 'Safari' : ''
  return [device, browser].filter(Boolean).join(' ')
}

/** "1024×768 @2x, iPad Safari". */
export function describeWindow({ w, h, dpr, ua } = {}) {
  const size = w && h ? `${Math.round(w)}×${Math.round(h)}` : ''
  const d = Number(dpr) || 1
  const scale = d !== 1 ? ` @${Math.round(d * 100) / 100}x` : ''
  return [size + scale, describeBrowser(ua)].filter(Boolean).join(', ')
}

/**
 * Take a picture of this window as the student sees it: the page at the
 * viewport's size, fixed overlays included. (Video and canvases can come out
 * blank.) Returns {image, w, h, dpr, ua}.
 */
export async function captureWindow() {
  const w = window.innerWidth
  const h = window.innerHeight
  const dpr = window.devicePixelRatio || 1
  const freeze = document.createElement('style')
  freeze.textContent = '*,*::before,*::after{transition:none!important;animation:none!important;caret-color:transparent!important}'
  document.head.appendChild(freeze)
  try {
    const { domToCanvas } = await import('modern-screenshot')
    const root = document.documentElement
    const canvas = await domToCanvas(root, {
      // leave out the class video: Zoom's players and their GPU canvases are
      // what a picture can't copy (it came out blank at best, and none of the
      // class's pictures arrived on 2026-12-23, when everyone had video on)
      filter: (node) => !SKIP_IN_SHOT.test(node?.nodeName || ''),
      width: w,
      height: h,
      scale: shotScale(w, dpr),
      backgroundColor: getComputedStyle(document.body).backgroundColor || '#ffffff',
      timeout: 4000,
      // what's scrolled into view, not the page's top
      style: window.scrollX || window.scrollY ? { transform: `translate(${-window.scrollX}px, ${-window.scrollY}px)` } : null,
    })
    const image = fitShot((q, s) => {
      if (s === 1) return canvas.toDataURL('image/jpeg', q)
      const c = document.createElement('canvas')
      c.width = Math.max(1, Math.round(canvas.width * s))
      c.height = Math.max(1, Math.round(canvas.height * s))
      c.getContext('2d').drawImage(canvas, 0, 0, c.width, c.height)
      return c.toDataURL('image/jpeg', q)
    })
    if (!image) throw new Error('the picture is too big to send')
    return { image, w, h, dpr, ua: navigator.userAgent }
  } finally {
    freeze.remove()
  }
}

/** Elements a picture leaves out: video and what draws it. */
export const SKIP_IN_SHOT = /^(VIDEO|VIDEO-PLAYER|VIDEO-PLAYER-CONTAINER|IFRAME)$/i

/** A file name for a saved picture: "Ana Lopez screen 2026-12-22 14.05.09.jpg". */
export function shotFileName(name, at = new Date()) {
  const d = at instanceof Date ? at : new Date(at)
  const p = (n) => String(n).padStart(2, '0')
  const who = String(name || 'student').replace(/[/\\:*?"<>|]+/g, ' ').trim() || 'student'
  return `${who} screen ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}.${p(d.getSeconds())}.jpg`
}
