# Server Down

A real-time co-op party game for 3–5 phones. Your team is the on-call crew for a simulated IT outage. Talk out loud or type in the room chat, share what each screen shows, and fix all three stages before the 5-minute limit or three mistakes.

**Play now:** https://server-down-8y7qrj.freebuff.site

## How to play

1. **Host a room.** Pick "Host a room", enter a display name, and share the room code or invite link with your team.
2. **Join the room.** Teammates pick "Join a room" and enter the code (the invite link fills it in).
3. **Start the outage.** The host starts when 3–5 players are connected.
4. **Talk and solve.** Every player gets a secret role that sees only one piece of the answer. No one has the whole answer alone. If you cannot talk out loud, use the in-room text chat.

### Host-only controls

The host is always the **Operator**, the only role with tap controls. Everyone else reads clues aloud. In 5-player mode, the Operator holds every control, and the **Console Op** gets read-only readouts: LED states (stage 1), Panel Mode and a port snapshot (stage 2), and WAL status (stage 3). That is why every phone must work together.

### Roles by player count

| Players | Roles |
| --- | --- |
| 3 | Operator (host), Diagnostics, Manual Reader |
| 4 | Operator (host), Diagnostics, Manual · Part A, Manual · Part B |
| 5 | Operator (host), Console Op, Diagnostics, Manual · Part A, Manual · Part B |

### Stages

1. **Breaker Panel** — Diagnostics reads the error code. Console Op reads which LED is blinking. Manual finds the wire rule. The host cuts that wire.
2. **Port Firewall** — Diagnostics reads the incident profile and replication status. Console Op (or Operator in 3–4 player mode) reads Panel Mode and port states. Manual applies the rules and overrides. The host toggles ports and presses Apply.
3. **Database Rollback** — Manual reads the tier table and shard rules. Console Op (5-player) or Diagnostics (3–4 player) reads the WAL checksum. The host presses the three rollback tokens in order.

### Rules and scoring

- 5-minute limit (300 seconds). One wrong move adds a 20-second penalty and one mistake.
- Three mistakes end the match at once: System Meltdown.
- **Final score = time taken + (mistakes × 20 s).** Lower is faster.
- A wrong wire, a rejected firewall Apply, or a wrong token counts as a mistake. Toggling ports is free.
- Both the client and the server ignore accidental double taps, so a duplicate tap never costs a penalty.

### In-room text chat

Every room has a small text chat, so teams that cannot talk out loud can still share clues. Tap **Chat** at the bottom right on the lobby, game, or debrief screen. Messages go to every player in the room and show the sender name and, during an outage, the elapsed time.

- Each message can have 1–200 characters. Chat is plain text.
- Chat never changes the stage, clock, mistakes, or score.
- The server keeps the last 100 messages for the room.
- Chat stays when the first outage starts, and clears when the host starts a replay after a finished game.

The server checks the session token, trims the text, and rejects empty, over-long, or unexpected input.

### Daily Challenge

The start screen shows today's daily seed, for example `DAILY-20261229`. The daily seed rolls over at 00:00 UTC, so every team gets the same three puzzles. Press "Host Daily Challenge" to create a room with that seed, then compare final scores with other teams. The host can also enter any custom seed in the lobby or replay with a new one.

### No accounts

No sign-up and no downloads. A tab keeps its session token in `sessionStorage` and its display name in `localStorage`. Refreshing the page keeps your seat and role.

## Tech stack

- TypeScript, React 19, Vite 7, Lucide icons
- Cloudflare Worker (single fetch handler) with static assets
- Cloudflare D1 for room, player, audit, and chat storage
- No game framework: plain `fetch` API and a 750 ms state poll

The server is authoritative. Clients send intents only. The server checks every field, applies the rules, and builds a separate view for each role. Puzzle answers and player tokens never go to the client. Room updates use a version check and a unique commit ID so two fast actions cannot both win. Chat messages are stored in their own table and do not change the room version.

## Project layout

```
src/
  worker.ts                 Worker fetch handler and CSP headers
  server/
    api.ts                  Strict intent parser
    service.ts              Game rules, projections, scoring, concurrency guard
    engine.ts               Deterministic puzzle generator and role views
    d1-store.ts             D1 persistence
    memory-store.ts         In-memory store for tests
    store.ts                Store interfaces and record types
  shared/
    types.ts                Shared game types and constants
    daily.ts                Daily challenge seed helper
  client/
    App.tsx                 App state, polling, routing between screens
    api.ts                  API client
    components/             Start/lobby, game, role views, debrief, room chat
    styles.css              Mobile-first styles
tests/
  game.test.ts              Service tests: solve, penalties, concurrency, rollback
  engine.test.ts            Seed determinism, solvability over 1,000 seeds, daily seed
public/_headers             CSP header (allows Cloudflare analytics)
sites.manifest.json         Freebuff Sites deploy manifest
wrangler.jsonc              Worker config and D1 binding
```

## Run locally

Requirements: Node.js 20 or newer.

```bash
npm install
npm run build        # type-check and build the client into dist/
npm run worker:dev   # start the Worker and site on http://127.0.0.1:8787
```

`wrangler dev` creates a local D1 database on first start. Open `http://127.0.0.1:8787` in several tabs or phones on your network.

For UI-only work, run `npm run dev` (Vite on port 5173). Most game actions need the Worker, so use `worker:dev` for full games.

## Tests

```bash
npm test        # 16 tests
npm run typecheck
```

The tests cover:
- Puzzle generation is deterministic for a seed, and equivalent seeds match.
- Every sampled seed is solvable in 3-, 4-, and 5-player modes using only role views (1,000 seeds).
- Role views never leak secrets such as the target wire during stage 1.
- Host-only control rules: non-operators get 403 and no penalty.
- Penalties, three-strike failure, and time-out failure.
- Concurrent duplicate actions cause one penalty only; duplicate taps inside 400 ms are non-penalizing.
- Database rollback reset after a wrong token, across 50 seeds.
- Daily seed format and same-day determinism.
- In-room chat: trimmed messages reach every player, invalid input is rejected, chat does not affect play, and a replay clears chat.

## API

All game calls are `POST` JSON requests.

| Endpoint | Body | Purpose |
| --- | --- | --- |
| `/api/intent` | `{ intent: "createRoom", display_name, seed? }` | Host creates a room; server picks the code |
| `/api/intent` | `{ intent: "joinRoom", display_name, room_code }` | Join an existing room |
| `/api/intent` | `{ intent: "startGame", room_code, player_token, seed? }` | Host starts or replays |
| `/api/intent` | `{ intent: "submitAction", room_code, player_token, op, payload }` | Game move (`cut_wire`, `toggle_port`, `apply_firewall`, `push_token`) |
| `/api/intent` | `{ intent: "sendChat", room_code, player_token, text }` | Send a chat message (1–200 characters) |
| `/api/intent` | `{ intent: "leave", room_code, player_token }` | Leave the room |
| `/api/state` | `{ room_code, player_token }` | Poll your role view, including the latest chat messages |

Unknown fields are rejected. `createRoom` and `joinRoom` return the `player_token` once; it must stay on the client.

## Deploy

The live site runs on Freebuff Sites (Cloudflare Workers + D1) and uses `sites.manifest.json`.

1. `npm run build`
2. Bundle the Worker: `npx wrangler deploy --dry-run --outdir .wrangler/worker-dry`
3. Copy the worker bundle from `.wrangler/worker-dry` to `sites-build/worker.js` (skip the `README.md` that Wrangler writes there)
4. Deploy the `sites.manifest.json` project with the Sites tool for the `server-down` site, preview first, then production.

The D1 table schema is created automatically on the first request.

## Notes

- The CSP in `public/_headers` allows the Cloudflare analytics script and beacon.
- `npm audit`/dependency updates are not part of the build.
