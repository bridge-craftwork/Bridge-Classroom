// The class link on the video check page (#/video-check). The teacher's email can
// name the class either way:
//
//   ?class=rick-NMDD                    the teacher's class code
//   ?game=<the class link, as pasted>   anything that ends in play/<code> or
//                                       table/<invite>, or a bare code
//
// `game` is read from the raw address rather than the router's query, so a whole
// URL pasted on the end WITHOUT encoding (its own `#` included) still works, as
// long as it comes last. Only the route is kept: the link is rebuilt on this
// site, so the parameter can't send anyone elsewhere.

const CODE = /[^A-Za-z0-9_-]/g

/** The hash route (`#/play/<code>` or `#/table/<code>`) the address names, or ''. */
export function classRouteFrom(href, classParam) {
  const game = /[?&]game=(.*)$/.exec(href || '')
  if (game) {
    let v = game[1]
    try { v = decodeURIComponent(v) } catch { /* keep it raw */ }
    const m = /(?:^|[#/])(play|table)\/([A-Za-z0-9_-]+)/.exec(v)
    if (m) return `#/${m[1]}/${m[2]}`
    const bare = v.replace(/[&#?].*$/, '').replace(CODE, '')
    if (bare) return `#/play/${bare}`
  }
  const code = typeof classParam === 'string' ? classParam.replace(CODE, '') : ''
  return code ? `#/play/${code}` : ''
}
