# Lesson boards at the class tables: the whole board, Baker Bridge, and seating

Status: steps 1 and 2 live; step 3 (the hot seat) and step 4
(moving students by hand) built 2026-12-20. Written 2026-12-16. Rick's requirements, from the session that
added polls on the teacher's page.

## What Rick asked for

1. Boards picked in the deal source picker keep **everything the file says**:
   the auction, the play (the opening lead), declarer and contract, and the
   **narrative**, which the teaching console shows.
2. The **Baker Bridge** lessons in the picker, beside Curated, for every app
   that uses the picker. (Shark has them; Rick uses them there.)
3. **Seating**: put each lesson's "hot seat" (the student's hand) where the
   students are.
   - **Manual**, as in Shark: "seat the players N", "N/S" or "E/W". For an
     opening-lead set Rick seats them E/W, so the players take turns on lead
     and still have a human partner.
   - **Auto**, from the data: count the people at each table (one, two or
     four), find each board's hot seat, and turn the board so it lands on
     them.
   - The narrative turns with the board, using **bridge-wrangler's rotation**
     (`src/commands/rotate_deals.rs`), ported to JavaScript where the client
     needs it.

## What happens today

- **The picker strips every board** to `[Board] [Dealer] [Vulnerable] [Deal]`
  (`dealToMinimalPbn`, in every branch of `resolveSetRef`). So the console's
  "use the file's auction" and "play the file's lead" (table-service #31) have
  nothing to follow, whatever the source. Verified: a pasted board with
  `[Auction]` and `[Play]` comes out of `materialize()` without them.
- **Baker Bridge**: the picker's refs already allow `repo: 'baker'`, and the
  resolver has a placeholder that throws "not yet wired". Baker's
  `bridge-classroom/toc.json` has the same shape as `coaching-curated/toc.json`
  (categories → lessons with id, name, description), and every board carries
  `[Auction]`, `[Play]` with the lead, and `[Student]`.
- **Hot seats in the files**: Baker writes `[Student]` per lesson (Third Hand
  E, Opening Leads W, Finesse S). PBS curated is all `[Student "S"]`, and has
  no `[Play]` yet (Practice-Bidding-Scenarios#357 asks for the lead).
- **Rotation in the service**: `rooms.rs` `rotate_board_one` turns the deal,
  dealer, vulnerability, play line and auction one seat clockwise, the same
  rules as wrangler's `rotate_board`. It is used only for the hosted table's
  "next deal" (`rotate` on the message). The **session boards** the console
  loads are dealt to every table unturned, and the service drops the
  narrative.
- **Rotation in the clients**: the solo table turns some deals 180° (a
  setting); the hosted table can turn each deal randomly. Nothing turns a
  board toward a hot seat.

## The plan

### 1. Keep the whole board (Bridge-Classroom)

`resolveSetRef` passes each board's own PBN through instead of rebuilding it:
every tag, the auction and play sections, and the commentary. The resolver
splits a file into boards at `[Board]` / `[Event]` boundaries and keeps the
text. Renumbering (`renumberBoard`) already edits just the `[Board]` tag.
Paste and Library get the same treatment. Club-game boards stay as they are
(their data isn't PBN).

The service parses what it understands (`read_pbn`) and ignores the rest, so
the narrative costs it nothing.

**The narrative in the console**: the console keeps the materialized PBN it
loaded (it has it already), parses each board's commentary with `pbnParser`,
and shows the current board's narrative in a console tab ("Lesson" or "Notes")
for the board on the tables. Students don't see it.

### 2. Baker Bridge in the picker (Bridge-Classroom)

- A **Baker Bridge** tab beside Curated. Its menu comes from Baker's
  `toc.json` through the same code as Curated (`fetchCuratedMenu`, given the
  collection's base URL, from `COLLECTIONS` in `useAppConfig.js`).
- Picks are `{ kind: 'scenario', repo: 'baker', file }`; the resolver fetches
  `<baseUrl>/<file>.pbn` and keeps whole boards (step 1).
- Draw order: sequential (a lesson's boards are in teaching order), unlike
  Scenarios and Curated.
- Every host of the picker gets the tab through `allow.tabs`: the console,
  the hosted and solo tables, and Bidding Practice. Bidding Practice uses only
  the auction; the solo table can also show the narrative (a later step).

### 3. Seating: the hot seat goes where the students are

**The hot seat of a board** is wrangler's `RotationBasis::Standard`:
`[RotationBasis]`, else `[Student]`, else `[Declarer]`, else the dealer. One
rule, used by the service and the client alike.

**Turning a board** is wrangler's rotation: deal, dealer, vulnerability (NS
↔ EW on a quarter turn), declarer, the auction and play sections' seats,
score and double-dummy tags, and the narrative. The service already does all
but the narrative and the DD/score tags, with the same rules.

**The console's choice** (Source tab, "Seat the hot seat"):

| Setting | What each table gets |
|---|---|
| **As dealt** | No turning (today's behaviour) |
| **Auto** (default for lesson sets) | From the people at that table: one person → the hot seat is theirs every board; two → it alternates between them board by board; three or four → it goes round them, a different person each board |
| **N**, **E**, **S** or **W** | The hot seat on that seat every board |
| **N/S** or **E/W** | The hot seat alternates between the two seats board by board, so partners take turns (Rick's opening-lead setup: E/W) |

Auto and the manual pairs both alternate, so everyone at a table gets the
lesson's decision in turn. Bots fill the other seats as now.

**Where it runs: the table service.** Each table's turn depends on who is
sitting there, and tables deal on their own, so the service decides at deal
time:

- `load_boards` keeps each board's hot seat (from `extra_tags`, the rule above).
- A session setting `seat_hot: "as-dealt" | "auto" | "N" | … | "NS" | "EW"`,
  set from the console (a new message, like `set_board_mode`).
- When a table deals board *k*, the service picks the target seat (from the
  setting, the table's humans and *k*) and turns the board
  `rotation_amount(hot, target)` with `rotate_board_one`, the play line and
  the auction included.
- The lobby frame and the table snapshot report each table's `rotation` for
  the board, so clients can turn what they show.

**The narrative turns in the client**, by the table's `rotation`: a
JavaScript port of wrangler's `rotate_commentary` (`src/utils/rotatePbn.js`),
with tests that check it against wrangler's output on the same files. Two
things the port adds, which wrangler doesn't turn today and which the
lessons use:

- seat letters in the lesson directives: `[show SE]`, `[showcards N:C6, E:C3]`,
  `[Student "E"]`;
- the `[Student]` tag itself (wrangler leaves it unturned).

They go back to wrangler too, so the two stay one rule.

**Sharing the Rust**: wrangler's rotation lives in a binary. Moving
`rotate_board` and its tag helpers into `bridge-encodings` (as `pbn::rotate`)
lets wrangler and the table service call the same code; the service's own
`rotate_board_one` then goes. Optional: the service's version already matches
on everything the tables use.

### 4. Moving students by hand (Rick, 2026-12-16)

The teacher drags a student's name in the console: to another seat at the
same table (a move, or a swap with whoever sits there), to a seat at another
table (the student leaves their old seat, which a bot takes), or to the
Lobby tab (the seat becomes a bot; the student waits in the lobby).

- **Today**: the nameplate menu offers "Boot to the lobby", and seating
  someone from the lobby sends `assign_seat` with `sub`, but the service
  places only by connection `token`, so that path is refused. Placing someone
  already seated elsewhere doesn't free their old seat.
- **Service**: `assign_seat` accepts `sub` (the lobby frame names students by
  sub), and a place at a new table vacates the person's other seats (→ bot)
  unless the teacher asks for a second seat.
- **Gallery**: nameplates on the console tiles and the Lobby tab's names
  become draggable (pointer events, both renderers); a drop emits
  `{ type: 'seatmove', from: { table, seat } | { lobby: sub }, to: { table, seat } | { lobby: true } }`.
- **Console**: turns a drop into `assign_seat` / `boot`.

## Step 3 as built (2026-12-20)

- The service's message is `{t:"seat_hot", seat}`; the lobby frame carries
  `seat_hot`, and each table's `rotation` and `hot_seat`.
- Class sessions start on **Auto**. Auto turns only boards that name a hand
  (`[RotationBasis]`, `[Student]` or `[Declarer]`); with the dealer fallback a
  lone student would deal every random board.
- A board nobody has bid or played on turns again when someone sits down and
  nobody holds the hot seat, and when the setting changes. Boards in progress
  are left alone until the next one.
- The narrative port (`src/utils/rotateText.js`) also swaps NS and EW, which
  wrangler doesn't. The directives aren't turned: the console strips them.
- When tables are turned differently, the notes use the first table's seats
  and say so.

## Step 4 as built (2026-12-20)

- `assign_seat` takes `from_table` + `from` (a person at another table) and
  `sub` (someone in the lobby). A bot takes the seat a person leaves; dropping
  one person on another makes them change places, at the same table or not.
  Someone from the lobby dropped on a person sends that person to the lobby.
- Anywhere on the console's side panel counts as the lobby, and anywhere on a
  tile counts as its nearest seat.
- Taking someone out of their seat now leaves a bot there; it used to leave an
  open chair, and the table waited on it.

## Order of work

1. Whole boards through the picker, and the narrative in the console
   (Bridge-Classroom). This fixes "use the file's auction" and "play the file's
   lead" for every source.
2. The Baker Bridge tab (Bridge-Classroom).
3. Hot-seat seating: the service setting and per-table turning
   (bridge-table-service); the console's control, the narrative port and the
   per-table turn in what clients show (Bridge-Classroom).
4. Moving students by hand (bridge-table-service, bridge-gallery,
   Bridge-Classroom).
5. Optional: the shared rotation in bridge-encodings.

## Open questions

- **Auto with two humans who aren't partners** (say N and E): the hot seat
  alternates between them, the same as partners. **Yes** (Rick, 2026-12-16).
- **Auto at a table of one with a defence lesson**: the student always holds
  the hot seat; their partner is a bot. Fine?
- **The narrative for students**: the console only, for now (Rick, 2026-12-16).
