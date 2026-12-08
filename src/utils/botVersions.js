// The bots a table can use, for Table settings: name, version, date.
//
// Rusty's comes from the installed WASM package (scripts/rbb-wasm.release.json,
// through build-info.json). BBA and CardBot are services with no version endpoint,
// so theirs are written down here: update this when either is deployed.
//   BBA: BBA-tools release, installed at bba.harmonicsystems.com
//   CardBot: Thorvald Aagaard's ben-cardbot image, which the droplet's `ben`
//        service (ben.bridge-craftwork.com) runs since 2026-12-07 in place of
//        BEN (bridge-craftwork-platform/droplet/docker-compose.yml), dated by
//        its deployment. The id stays 'ben': the service and API kept the name.
import { RBB_WASM_INFO } from './rbbClient.js'

/** Rusty's rules, for its row: `rules 21`, and `(built in)` when the published ones could not be had. */
export function rulesNote(rules) {
  if (rules?.number == null) return ''
  return `rules ${rules.number}${rules.source === 'built-in' ? ' (built in)' : ''}`
}

export const SERVICE_BOTS = [
  { id: 'bba', name: 'BBA', version: 'v2.5.0', date: '2026-10-28' },
  { id: 'ben', name: 'CardBot', version: '0.9.0.7', date: '2026-12-07' },
]

function rustyRow(info) {
  if (!info) return { id: 'rusty', name: 'Rusty', version: 'not installed', date: '' }
  if (info.source === 'local') return { id: 'rusty', name: 'Rusty', version: `v${info.version}`, date: 'local build' }
  return { id: 'rusty', name: 'Rusty', version: info.tag || `v${info.version}`, date: info.date || '' }
}

export function botVersions(info = RBB_WASM_INFO) {
  return [rustyRow(info), ...SERVICE_BOTS]
}
