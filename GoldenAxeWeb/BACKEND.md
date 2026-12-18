# Backend brief: high scores, registration and game data

For the backend developer who will build and host the server side of *Battle Axe 3D: The Rescue of Ziklag*. You need not know the game's code: this file says which parts to read.

The game runs in the browser (plain JavaScript and Three.js, no build step). A first version of the score service is already in `backend/`. It is tested but has never been hosted. The work comes in three parts:

| Part | What the player gets | State on 18 December 2026 | Your work |
| --- | --- | --- | --- |
| 1. High scores live | A name at the start, and a High scores table | Built and tested, never hosted | Host it |
| 2. Registration | Their record survives a cleared browser and follows them to other devices | A player is a nickname in one browser | Build sign-in by email |
| 3. Game data | Their own record; the owner sees how each chapter is played | Only won campaigns are sent | Build chapter results and a player record |

Do part 1 first: it is useful on its own. Some questions only the owner can answer. They are listed under [Decisions for the owner](#decisions-for-the-owner), and part 2 needs those answers before it starts.

## 1. Get the code from GitHub

The repository is public: <https://github.com/dosrd/rescue-of-ziklag>. Work from the branch **`ziklag-campaign`**. `main` is what visitors see on GitHub, and a push to it runs an unrelated Java build.

You need git 2.35 or newer and Node 22.13 or newer. To play the game on your own computer you also need Python 3.

### Only what the backend needs (about 4 MB)

The whole repository is close to 1 GB of models, sound and older projects. These commands leave all of that out:

```bash
git clone --filter=blob:none --no-checkout --branch ziklag-campaign https://github.com/dosrd/rescue-of-ziklag.git
cd rescue-of-ziklag
git sparse-checkout set --no-cone '/README.md' '/GoldenAxeWeb/*.md' '/GoldenAxeWeb/index.html' \
  '/GoldenAxeWeb/style.css' '/GoldenAxeWeb/server.py' '/GoldenAxeWeb/backend/' '/GoldenAxeWeb/src/' '/GoldenAxeWeb/tools/'
git checkout ziklag-campaign
cd GoldenAxeWeb
node --test backend/service.test.mjs tools/high-scores.test.mjs      # 18 tests, all pass
```

All the commands from here on are run from `GoldenAxeWeb`.

### The whole game, to play it against your service

The game also needs its pictures, models and sound, about 900 MB more:

```bash
git sparse-checkout disable
python3 server.py            # the game on http://127.0.0.1:8080
```

Or start with a plain `git clone --depth 1 --branch ziklag-campaign https://github.com/dosrd/rescue-of-ziklag.git`.

### Sending your work back

Ask the owner to add you as a collaborator (on GitHub: the repository's Settings, then Collaborators), or fork the repository. Then:

```bash
git switch -c backend/registration
# work and commit
git push -u origin backend/registration
```

Open a pull request into `ziklag-campaign`. Never commit a database (`backend/data/` is ignored for that reason), a `.env` file or a mail password.

## 2. What to read

Read them in this order. Line numbers change, so search for the names given.

| File | Why |
| --- | --- |
| This file | What to build |
| [DEPLOY.md](DEPLOY.md) | How to host the service as it is: step by step, with its settings, admin commands and fixes |
| [backend/service.mjs](backend/service.mjs) | The calls, what is checked, the rate limits |
| [backend/store.mjs](backend/store.mjs) | The database tables, and how the high score tables are ranked (`BOARDS`) |
| [backend/service.test.mjs](backend/service.test.mjs) | What is tested |
| [src/playerName.js](src/playerName.js) | What a name may be. The game and the service share this file |
| [src/highScores.js](src/highScores.js) | The game's side: when it calls, what it sends, what it does when the service is down |
| [src/scoreboard.js](src/scoreboard.js) | The name card and the tables on screen |
| [src/game.js](src/game.js) | Search for `runId`, `attacksUsed` and `scoreboard.finish`: where a campaign begins, how attacks are counted, where a won campaign is sent |
| [index.html](index.html) | `<meta name="high-scores">` tells the game where the service is |

## 3. How it works today

1. On the live site, the game asks for a name the first time a player presses Begin. It makes a secret key for that browser (32 hex characters, kept in localStorage as `ziklag.player.v1`) and sends `{key, name}`. The service keeps only a SHA-256 hash of the key. The key is the only proof of who the player is.
2. When a campaign begun at Chapter I is won, the game sends the run. If the service cannot be reached, the run waits in the browser (`ziklag.runs.v1`) and goes the next time the game is opened.
3. The High scores button reads the tables.

Played from `localhost`, a local network address or a file, the game asks for no name and calls nothing. To try the high scores on your own computer anyway, see "On your own computer" in DEPLOY.md.

### The calls

Every answer is JSON. A request with a body must be `Content-Type: application/json` and at most 4 KB.

| Call | Sends | Answers |
| --- | --- | --- |
| `GET /api/health` | | `{"ok": true}` |
| `POST /api/players` | `{key, name}` | `{player, name}`. Takes a player in, or renames them |
| `POST /api/runs` | `{key, name, run, freed, captives, timeMs, attacks, difficulty}` | `{player, name, standing: {freed, time, attacks}}`: the player's place on each table |
| `GET /api/scores?by=freed\|time\|attacks&limit=50&player=12` | | `{by, rows: [{rank, player, name, freed, captives, timeMs, attacks, difficulty, finishedAt}]}` |

- `key` and `run` are 16 to 64 letters, figures, `_` or `-`. The game makes 32 hex characters.
- A run is refused when `freed` is more than `captives`, `captives` is over 1000, the time is under `MIN_RUN_SECONDS` (300) or over 30 days, or `attacks` is under `MIN_RUN_ATTACKS` (30). A run sent twice is kept once.
- Each table shows every player once, with their best run for that table. Ties are settled by the other two figures, as `BOARDS` in `store.mjs` says.
- `player=` makes sure that player's own row is in the answer, however far down it is. `limit` is 1 to 100.
- An error is `{"error": "…"}`. **The game gives up on a run answered 400, 413 or 422, and tries again later after any other error.** Keep that meaning: use 400, 413 and 422 only for a request that can never be accepted.

### Rules

Set by the owner. Do not change them:

- A player gives a name at the beginning. It is the name on the high score tables.
- Three tables: slaves freed, time to finish, fewest attacks used.
- High scores exist only in the live game. Played locally, the game asks for nothing, sends nothing and behaves as it always has.
- A High scores button opens the tables, with names and scores.

Chosen by whoever built the first version. Ask the owner before changing them:

- Only campaigns begun at Chapter I and won are counted.
- Time and attacks include chapters that were lost and played again.
- Every blow, shot, kick, sweep and call on grace is an attack, whether it lands or not.
- Two players may have the same name.
- Node and SQLite.

These must stay true whatever you build:

- The game never waits for the service. A slow or missing service costs the player the table and nothing else.
- The four calls above keep answering as they do now, because players already have this version of the game in their browsers.
- No email address, IP address or key appears in any public answer.

You may replace Node and SQLite with another stack, as long as you keep these calls and rules and carry the tests across.

## 4. Part 1: put the high scores live

DEPLOY.md has the steps. First choose where things run:

| | Layout | Good for |
| --- | --- | --- |
| A | One server serves both the game and `/api`. DEPLOY.md: "One server for everything" | The simplest setup. The game loads as fast as that server allows |
| B | The game stays on GitHub Pages (<https://dosrd.github.io/rescue-of-ziklag/>) and only the service is hosted, for example at `https://scores.<domain>`, with `ALLOWED_ORIGINS=https://dosrd.github.io`. DEPLOY.md: "The game and the service in different places" | The least to run. The owner then republishes the Pages copy with the service's address in its `index.html`. Today that copy is published with high scores `off` |

The service needs very little: 1 CPU, 512 MB of memory and 1 GB of disk will last a long time. Serving the game is different. A player downloads about 250 MB to play it through, so for layout A choose a host whose traffic allowance fits, or put a CDN in front.

The Dockerfile, the Caddy configuration and the systemd unit in DEPLOY.md were written with care but have never been run. Correct DEPLOY.md wherever they need it. Then add what it lacks:

- A daily backup made with `admin.mjs backup` (cron or a systemd timer), copied off the server, and one restore tried.
- An uptime check on `https://<site>/api/health`.

To see a run reach the tables without playing all nine chapters:

```bash
curl -X POST https://<site>/api/runs -H 'Content-Type: application/json' \
  -d '{"key":"test-key-0000000000000001","name":"Test","run":"test-run-00000000000001","freed":30,"captives":34,"timeMs":4800000,"attacks":2200,"difficulty":"warrior"}'
```

Afterwards take the test player out with `admin.mjs list` and `admin.mjs remove <number>`.

Part 1 is done when:

- [ ] Every step of DEPLOY.md's "Check it" list passes on the live address.
- [ ] A run appears in all three tables, and is gone again after `remove`.
- [ ] With the service stopped, the game still plays, and the table says it cannot be reached.
- [ ] A backup has been taken, and restored once.
- [ ] Played from `http://127.0.0.1:8080` (`python3 server.py`), the game asks for no name and sends nothing to the service.
- [ ] The owner has brought the game's privacy policy up to date (see [Privacy](#privacy)).

## 5. Part 2: registration

Today a player is a nickname and a key in one browser. If they clear the browser or play on another device, they become a new player and lose sight of their record. Registration fixes that.

**Build: optional sign-in by email, with a one-time code.** There are no passwords, so there is nothing secret to store and nothing to reset. The same steps register a player, sign them in on a new device and recover a lost record.

- A name is still required at the start. An email address is optional: a player who gives none plays and appears on the tables as now, as a guest.
- A registered player can be signed in on any number of devices. Each device keeps its own key.

### The steps

1. The player types an email address on the Player screen. The game sends `POST /api/account/code {key, email}`, and the service emails a 6-digit code.
2. The player types the code. The game sends `POST /api/account/verify {key, email, code}`.
   - If the address is new, it is joined to this player, who is now registered.
   - If the address already belongs to a player, this device's key moves to that player, along with the runs and chapter results made on this device. The guest it was is deleted, and the device now shows the account's name.

   In both cases the key on the device stays the same.
3. **Sign out:** `POST /api/account/signout {key}`. The key stops working, and the game makes a new one and plays as a guest.
4. **Delete:** `POST /api/account/delete {key}`. The player, their email address, devices, runs and chapter results are gone for good.

### New calls

The key goes in the body, never in the address, so it is not written into anyone's logs. That is why `/api/me` is a POST.

| Call | Sends | Answers |
| --- | --- | --- |
| `POST /api/account/code` | `{key, email}`, or `{email}` alone from the deletion page | `{sent: true}`. The same answer when that address has had too many codes |
| `POST /api/account/verify` | `{key, email, code}` | `{player, name, email}`, or 422 for a wrong or expired code |
| `POST /api/me` | `{key}` | The player's own record (part 3). For now `{player, name, email, since}`, with `email` null for a guest |
| `POST /api/account/signout` | `{key}` | `{ok: true}` |
| `POST /api/account/delete` | `{key}`, or `{email, code}` from the deletion page | `{ok: true}` |

A key that was signed out, or whose player was deleted, is answered **401** by every call, the four old ones included. Keep its hash in a list of revoked keys, and never quietly make it into a new player. The game will be taught to start again with a new key when it gets a 401.

### Codes and email

- A code is 6 random digits (`crypto.randomInt`). Keep it hashed. It is good for 10 minutes and 5 tries, and asking for a new code ends the old one.
- Send one code a minute at most to an address, and 5 an hour, on top of today's limits per caller.
- Store addresses trimmed and lower-cased, one player per address. Never put them in `/api/scores`, the logs or an error message.
- Send through a transactional mail service, by SMTP or its API. The owner chooses and pays for it. Set up SPF and DKIM for the sending domain, or the codes will land in spam.
- The mail says only what the code is, that it works for 10 minutes, and that it can be ignored by anyone who did not ask for it.
- Its settings come from the environment, from a file only the service's user can read and never from the repository: `MAIL_MODE` (`log` prints codes to the console, for your own computer and the tests; `smtp` sends them), `SMTP_URL` and `MAIL_FROM`. Add them to the settings table in DEPLOY.md.

### Database

- `devices`: one row per key, holding the player, the key's hash, and when it was first and last seen. Move today's `players.key_hash` into it with a migration that runs on start, is safe to run twice and keeps every existing player.
- `players`: add `email` (unique, may be empty) and `email_verified_at`.
- `codes`: the address, the code's hash, when it expires, how many tries are left.
- `revoked_keys`: a key's hash and when it was revoked.

### Deletion without the game

Google Play requires an app that lets people make accounts to offer deletion both inside the app and on a web page, and players may also write to ask. So add a small page, for example `/account/delete` on the service, where a player gives their address, receives a code and deletes their record. Also add `admin.mjs find <email>`, which gives the player's number for a request that comes by mail. `admin.mjs list` should show whether each player is registered, but not their address.

### The game's side

The game's side is not part of this brief. Once your calls run on a test address, tell the owner, and give them an example `curl` for each call. The game's Player screen will then get the email and code boxes, Sign out and Delete my record, and the handling of 401.

Part 2 is done when:

- [ ] A player registered in one browser and signed in with the same address in another sees the same name in both, and a run won in either counts for the one player.
- [ ] A guest with runs who signs in to an existing account brings the runs along, and the guest is gone from the tables.
- [ ] A code stops working after 5 wrong tries, and after 10 minutes.
- [ ] After sign out, and after delete, the old key gets 401 from every call.
- [ ] After delete, nothing of the player is left in any table of the database.
- [ ] No email address appears in `/api/scores`, the logs or any error.
- [ ] The old tests still pass unchanged, and new tests cover all of the above with `MAIL_MODE=log`, sending no mail.
- [ ] The owner has brought the privacy policy up to date for email addresses.

## 6. Part 3: game data

Two things are wanted: each player sees their own record, and the owner sees how each chapter is played.

### Chapter results

The game will send one each time a chapter ends: `POST /api/chapters`.

```json
{ "key": "…", "name": "…", "campaign": "…", "attempt": "…",
  "chapter": 3, "hero": "lyra", "difficulty": "warrior", "result": "won",
  "timeMs": 412000, "attacks": 310, "freed": 4, "lost": 1, "score": 18250 }
```

| Field | Values |
| --- | --- |
| `campaign` | The campaign's id, in the same form as a key, and the same in every chapter of one campaign |
| `attempt` | Made by the game for each try at a chapter, so that a result sent twice is kept once |
| `chapter` | 1 to 9, from the list below |
| `hero` | `kael`, `tirza`, `boran`, `lyra` or `jael` (David, Deborah, Adino, Ruth and Jael on screen). The hero can change between chapters |
| `difficulty` | `story`, `warrior` or `champion` |
| `result` | `won`; `lost` (out of lives); `left` (went back to the title or closed the game; some of these never arrive) |
| `timeMs`, `attacks`, `freed`, `lost` | For this chapter only |
| `score` | The score when the chapter ended |

The answer is `{ok: true}`. Answer 422 for anything outside the lists above, or with figures outside generous ranges (for example up to 6 hours, 100,000 attacks and 1,000 captives). Every campaign is sent, including one begun after Chapter I; only the high score tables are limited to campaigns begun at Chapter I.

The chapters: 1 Ashes of Ziklag, 2 The Negev Road, 3 Brook Besor, 4 The Thornwood, 5 The Night Pass, 6 The Hollow, 7 The Raiders' Feast, 8 The Hall of Spoils, 9 The Warlord's Stand.

### The player's own record

`POST /api/me {key}` gains:

```json
{ "player": 12, "name": "Asahel", "email": null, "since": "2026-12-20T18:04:11.000Z",
  "best": { "freed": { "rank": 3, "freed": 31, "captives": 34, "timeMs": 4810000, "attacks": 2210 },
            "time": null, "attacks": null },
  "campaigns": [ { "finishedAt": "2026-12-21T20:15:00.000Z", "freed": 31, "captives": 34,
                   "timeMs": 4810000, "attacks": 2210, "difficulty": "warrior" } ],
  "chapters": [ { "chapter": 1, "played": 4, "won": 3, "lost": 1, "left": 0, "bestTimeMs": 351000 } ] }
```

`best` holds the player's best run and place on each table, or null where they have none. `campaigns` lists their last 20 won campaigns. Only the player can see this record, with their own key.

### The owner's view

Add `admin.mjs stats`. It prints the number of players, registered players, players seen in the last 7 and 30 days and campaigns won, and, for each chapter, how often it was played, won, lost and left, with the median time. A command is enough for now. A web dashboard would need its own sign-in, and whether to have one is the owner's call.

Keep chapter results for 12 months unless the owner decides otherwise, and always delete them with the player.

Part 3 is done when:

- [ ] A chapter result out of range is refused, one sent twice is kept once, and results are deleted with their player.
- [ ] `/api/me` gives the record above, and one player's key never shows another player's record.
- [ ] `admin.mjs stats` prints the figures.

## 7. Hosting the finished service

- HTTPS only. Keys and codes travel in request bodies, and plain HTTP would give them away.
- Run one copy while the database is SQLite. Several copies need a database server first.
- Settings and secrets come from the environment, read from a file only the service's user can read. List every setting in DEPLOY.md.
- Logs record requests and errors, never keys, codes or email addresses.
- Make a backup every day and keep it off the server. Make another before every upgrade.
- Migrations run on start and never lose data.
- Keep DEPLOY.md up to date as you go, so that the next person can host the service from that file alone.

### The apps

An Android app and a Windows app are on the way. They are not in the repository yet, and both have high scores off. If the owner wants them on the same tables, their addresses go in `ALLOWED_ORIGINS`: `https://localhost` for Android and `game://battleaxe` for Windows. Those are what they should send, but check the `Origin` header they actually send. The apps' side of this is the owner's.

## Privacy

The game's privacy policy says today that nothing is collected and no name is asked for. That stops being true once part 1 is live (names and finished campaigns) and again with part 2 (email addresses). Google Play's Data safety form must match it as well. Give the owner the exact list of what the service keeps, why and for how long, and do not put a part live before its policy is updated.

## Decisions for the owner

| Question | Suggested answer |
| --- | --- |
| Layout A or B, and on which domain? | B: there is only the service to run. Move the game later if GitHub Pages proves too slow |
| Registration by email? | Yes, optional. Without email, the alternative is a recovery code that the player writes down |
| Who is the game for? Children under 13 too? | If so, many countries require a parent's consent before taking a child's email address. The simplest course is not to ask children for one |
| Which mail service, and which sender address? | Any transactional mail service, sending from a `no-reply@` address on the game's domain |
| How long are chapter results kept? | 12 months |
| Should the apps share the tables? | After the web game has run for a while |

## When you hand over

Tell the owner the live address, where the database and its backups are, how to run the admin commands, which settings you set and what you changed in DEPLOY.md.
