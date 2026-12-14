# Board script and the display relay (2026-12-13; built: table-service #30 relay, #31 board script; client keys below)

Two pieces of work came out of comparing our class console with Shark Bridge's:

1. **The board script**: each board's auction and play can come from the source
   file. Rick's opening-lead and third-hand lessons depend on a specific auction,
   and the third-hand lessons also depend on a specific opening lead.
2. **The display relay**: the console sends a display setting (show all cards,
   hide the auction, Claim off, chat…) through the table service to one seat, one
   table or every table. The service stores it and passes it on **without
   understanding it**, so a new GUI-only feature needs no new service release.

The gallery shows both as planned controls (dashed purple): the
`c1-console-planned` scene, Source tab.

## What already exists

- **The service sends all four hands to every client**, and the client hides the
  ones its viewer can't see (`table.rs` `snapshot`, "friends-table model"; see
  bug-reporting-spec §8). Showing or hiding cards is therefore a client decision.
  This is a teacher-trust product: a player with devtools can look. That trade was
  accepted.
- **Board modes** (`rooms.rs` `BoardMode`): bid-and-play, bid-only (stop at the
  contract), and play-only. But play-only has **BBA bid every seat**; it ignores
  the file's auction. The console always loads boards as bid-and-play and has no
  switch for the mode.
- **The file's play** (`table.rs` `PlayLine`, from `[Play]`): robots follow it
  until the play leaves it. Humans are free.
- **The stage relay** (`stage.rs`, `docs/stage-protocol.md`): teacher → students
  frames that the service stores and replays to latecomers. It is the precedent
  for the display relay. The stage relay understands its frames; the display
  relay won't.
- The console's boards PBN goes through `materialize()` unchanged, so `[Auction]`,
  `[Play]`, `[Contract]` and `[Declarer]` reach the service.

## 1. The board script

Two settings for the whole set, chosen in the console's Source tab:

| Auction | Who does it |
|---|---|
| The students bid it (today) | — |
| Use the file's auction: go straight to the play | **service** (engine) |
| The students must bid the file's auction | **client**, via the relay |

| Play | Who does it |
|---|---|
| Play it out (today) | — |
| Play the file's opening lead, then play it out | **service** (engine) |
| The students must play the file's cards | **client**, via the relay |
| No play: stop at the contract | service (bid-only, exists) |

A play-only board with no auction in the file is bid by BBA, as before.
Robots follow the file's auction while the table does, in every mode, as they
already follow its `[Play]` line; so "must bid the file's auction" holds the
students to it while the robots bid it. A board with `[Contract]` and
`[Declarer]` but no `[Auction]` gets a made-up auction (passes, then the contract
bid by declarer, with X or XX if the contract says so), flagged so the GUI shows
"4♠ by South" rather than a fake auction.

**Service changes (one release):**
- `BoardSetup` keeps the file's auction (`[Auction]`, or the made-up one) next to
  `play_line`.
- `load_boards` and `set_board_mode` take `{ auction: 'bid'|'file', play:
  'free'|'lead'|'none' }`. With `auction: 'file'`, the engine applies the file's
  calls for **every** seat, humans included, as soon as the board is dealt.
  With `play: 'lead'`, it plays the file's opening lead whoever holds that seat.
- Snapshots carry the board's script (`script: { auction, play }`) so the
  client can enforce "must" and show "the lesson leads ♠K" afterwards.
- Rotation must turn the script with the deal. (`rotate_board_one` already drops
  the play line and keeps the vulnerability unchanged; fix both here.)

**Client changes:**
- Source tab: the two groups above (the gallery's design).
- "Must": the student table refuses a call or card that isn't the file's, and
  says what the lesson expected after the second try. The setting reaches the
  students through the relay (`script.must`).

## 2. The display relay

One new frame, from the console (or the host of a friends' table):

```json
{ "t": "display", "to": "all" | "table:<id>" | "seat:<id>:<S>" | "teacher",
  "key": "cards.show", "op": "set" | "append" | "clear", "value": <any JSON> }
```

**The service:**
- Checks who's sending. The teacher or host may send to anyone. A student may
  send only `to: "teacher"` (Help!, a question).
- Doesn't read `key` or `value`. It caps the size (4 KB) and the rate.
- `set` keeps the latest value for each (scope, key). `append` keeps the last 50
  (chat). `clear` removes the value. Everything is replayed to a client that joins
  or reconnects (`display_state` in the snapshot).
- Memory only, never written to disk (chat is private), and dropped when the
  session ends.

**The client:**
- `useDisplay()` merges the layers: seat over table over all. `servedScene` and
  the console read it. An unknown key is ignored, so an old client is harmless.

**First keys:**

| key | value | replaces Shark's |
|---|---|---|
| `cards.show` | `none` · `all` · `ns-at-contract` · `ew-at-contract` | Show All Cards, Show NS/EW at Contract |
| `auction.hide`, `trick.hideLast`, `dummy.hide` | bool | Hide Auction, Hide Last Trick, No Dummy |
| `claim.off`, `undo.off` | bool | Disable Claim, Disable Undo |
| `script.must` | `{ auction: bool, play: bool }` | Require specific bids / play |
| `chat` | append `{ from, text }` | Classroom Chat |
| `help` | append, to teacher | Messages from students |

**Built (client only, no service release):** `cards.show` (`all` only), `script.must`,
`auction.hide`, `trick.hideLast`, `claim.off`, `undo.off`, `chat`, and Help! — which
became `help.<table>.<seat>` set to `teacher` (one key per student, so the console
can mark each one done by clearing it) plus `help.ack` to the table, since a
student can't see frames addressed to the teacher. The console also sets `class`
(`{ teacher }`) for everyone, so the Help! button shows only at a class table.
Not built: `dummy.hide`, `cards.show` at the contract.

**What GUI-only means here:** Claim off and Undo off only hide the buttons; the
service would still accept a claim or an undo from a modified client. That's the
same teacher-trust trade as sending all the cards. A ruling the teacher makes
still goes through the service's own frames, as today.

## Order

1. The relay. One small service release, then every key above is client work.
2. The board script's service part (the file's auction, the file's lead,
   rotation fixes), with the Source tab controls.
3. The client keys, one at a time: `cards.show` and `script.must` first, for
   Rick's lessons.
