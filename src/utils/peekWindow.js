// 📸 in a window of its own, so the teacher sees the student's screen and the
// console side by side. The console opens it at the click (a window opened
// later, when the picture arrives, would be blocked as a pop-up) and fills it
// in as the picture or the reason it failed comes back.

const NAME = 'bc-peek'

/** Open (or reuse) the picture window. Call it inside the click. Null when the browser blocks it. */
export function openPeekWindow(win = window) {
  try {
    const w = win.open('', NAME, 'popup,width=1100,height=780')
    return w && !w.closed ? w : null
  } catch {
    return null
  }
}

const CSS = `
body { margin: 0; font-family: system-ui, sans-serif; color: #1d2a23; background: #eef1ee; display: flex; flex-direction: column; height: 100vh; }
header { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 10px 14px; background: #fff; border-bottom: 1px solid #e3e7e3; }
h1 { margin: 0; font-size: 18px; }
.meta { color: #55625a; font-size: 14px; }
.spacer { flex: 1; }
button { font: inherit; font-size: 14px; font-weight: 600; padding: 6px 12px; border-radius: 8px; border: 1px solid #d5dbd6; background: #fff; cursor: pointer; }
button:disabled { opacity: 0.5; cursor: default; }
main { flex: 1; min-height: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 12px; }
img { max-width: 100%; max-height: 100%; min-height: 0; object-fit: contain; border: 1px solid #c9d0ca; background: #fff; }
img.stale { opacity: 0.4; }
.wait { margin: 0; font-size: 16px; color: #2a6b47; font-weight: 600; }
.error { margin: 0; max-width: 520px; padding: 8px 12px; border-radius: 8px; background: #fde8e8; color: #8b1c1c; }
.note { margin: 0; padding: 6px 14px 10px; font-size: 13px; color: #6b7570; }
[hidden] { display: none !important; }
`

/**
 * Draw the picture window from the console's peek state.
 * `view`: { name, waiting, error, shot }; `meta`: the line under the title;
 * `fileName`: what Save names the file; `again`: take another.
 */
export function renderPeekWindow(w, { view, meta, fileName, again }) {
  if (!w || w.closed) return
  const d = w.document
  if (!d.getElementById('pv-root')) {
    d.open()
    d.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Screen</title><style>${CSS}</style></head><body id="pv-root">
<header><h1 id="pv-title"></h1><span class="meta" id="pv-meta"></span><span class="spacer"></span>
<button id="pv-save">Save</button><button id="pv-again">Take another</button><button id="pv-close">Close</button></header>
<main><p class="wait" id="pv-wait"></p><p class="error" id="pv-error"></p><img id="pv-img" alt=""></main>
<p class="note">Their own window, at their window’s size. Video and some drawings can show blank.</p></body></html>`)
    d.close()
  }
  const $ = (id) => d.getElementById(id)
  const name = view.name || 'the student'
  d.title = `📸 ${name}’s screen`
  $('pv-title').textContent = `📸 ${name}’s screen`
  $('pv-meta').textContent = view.shot ? meta || '' : ''
  $('pv-wait').textContent = `Waiting for ${name}’s picture…`
  $('pv-wait').hidden = !view.waiting
  $('pv-error').textContent = view.error || ''
  $('pv-error').hidden = view.waiting || !view.error
  const img = $('pv-img')
  img.hidden = !view.shot
  if (view.shot && img.getAttribute('src') !== view.shot.image) img.setAttribute('src', view.shot.image)
  img.alt = `${name}’s screen`
  img.className = view.waiting ? 'stale' : ''
  $('pv-save').hidden = !view.shot
  $('pv-again').disabled = !!view.waiting
  $('pv-again').onclick = () => again()
  $('pv-close').onclick = () => w.close()
  $('pv-save').onclick = () => {
    if (!view.shot) return
    const a = d.createElement('a')
    a.href = view.shot.image
    a.download = fileName || 'screen.jpg'
    d.body.appendChild(a)
    a.click()
    a.remove()
  }
}
