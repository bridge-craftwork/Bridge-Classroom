// A short two-note chime, made here (no file to download): the "test your
// speakers" sound on the video check page and in the class video's settings.

let url = null

/** The chime as a WAV object URL (made once). */
export function chimeUrl() {
  if (url) return url
  const rate = 22050
  const notes = [[659.25, 0.35], [880, 0.55]]
  const total = notes.reduce((k, [, d]) => k + d, 0)
  const n = Math.floor(rate * total)
  const data = new DataView(new ArrayBuffer(44 + n * 2))
  const str = (o, t) => [...t].forEach((c, i) => data.setUint8(o + i, c.charCodeAt(0)))
  str(0, 'RIFF'); data.setUint32(4, 36 + n * 2, true); str(8, 'WAVEfmt ')
  data.setUint32(16, 16, true); data.setUint16(20, 1, true); data.setUint16(22, 1, true)
  data.setUint32(24, rate, true); data.setUint32(28, rate * 2, true); data.setUint16(32, 2, true); data.setUint16(34, 16, true)
  str(36, 'data'); data.setUint32(40, n * 2, true)
  let i = 0
  for (const [f, d] of notes) {
    const len = Math.floor(rate * d)
    for (let j = 0; j < len && i < n; j++, i++) {
      const env = Math.min(1, j / 200) * Math.exp(-3 * j / len)
      data.setInt16(44 + i * 2, Math.sin((2 * Math.PI * f * j) / rate) * env * 0.6 * 32767, true)
    }
  }
  url = URL.createObjectURL(new Blob([data], { type: 'audio/wav' }))
  return url
}

/** Play the chime, on these speakers (a device id) where the browser can choose. */
export function playChime(speakerId = '') {
  const a = new Audio(chimeUrl())
  // Neither is awaited: on some outputs they settle only when the sound ends.
  const play = () => a.play().catch(() => {})
  if (speakerId && a.setSinkId) a.setSinkId(speakerId).then(play, play)
  else play()
}
