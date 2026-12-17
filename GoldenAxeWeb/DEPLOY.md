# Deploying Battle Axe 3D

The live game has two parts:

| Part | What it is | Where it runs |
| --- | --- | --- |
| The game | Plain files: `index.html`, `style.css`, `src/`, `vendor/`, `assets/` (about 500 MB). Nothing to build. | Any web server or static host |
| The high score service | `backend/`: a small Node program that keeps players and finished campaigns in one SQLite file | Any machine that can run Node and has a disk that lasts |

The game can be put up without the service. It then plays as normal, but the high score table says it cannot be reached, and finished runs wait in each player's browser until the service is there. Set the high score address to `off` (see [Telling the game where the service is](#telling-the-game-where-the-service-is)) if there is never to be one.

## What you need

- A server with a domain name and HTTPS.
- Node 22.13 or newer. There are no packages to install: the database is the SQLite that comes with Node. Node prints a warning that its SQLite module is experimental; the commands below turn that warning off.
- A folder that survives restarts and new versions, for the database.

Run one copy of the service only. The database is a file, not a server, so it cannot be shared between machines.

## One server for everything

This is the simplest way. [Caddy](https://caddyserver.com) serves the game, gets the HTTPS certificate, and passes `/api` to the service. The steps are for Debian or Ubuntu; replace `play.example.com` and `you@server` with your own.

### 1. Make the folders, on the server

```bash
sudo useradd --system --no-create-home battleaxe
sudo mkdir -p /srv/battle-axe/web /srv/battle-axe/service /var/lib/battle-axe
sudo chown -R "$USER" /srv/battle-axe
sudo chown battleaxe /var/lib/battle-axe
```

### 2. Send the files, from the `GoldenAxeWeb` folder on your computer

```bash
rsync -av --delete index.html style.css src vendor assets you@server:/srv/battle-axe/web/
rsync -avR backend/*.mjs src/playerName.js you@server:/srv/battle-axe/service/
```

Send only these. The rest of the folder (the tools, the source models, a database from your own tests) does not belong on a public site.

### 3. Run the service

Create `/etc/systemd/system/battle-axe-scores.service`:

```ini
[Unit]
Description=Battle Axe 3D high scores
After=network.target

[Service]
User=battleaxe
WorkingDirectory=/srv/battle-axe/service
ExecStart=/usr/bin/node --disable-warning=ExperimentalWarning backend/server.mjs
Environment=DATABASE_FILE=/var/lib/battle-axe/scores.db
Environment=CLIENT_IP_HEADER=x-forwarded-for
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

If `which node` gives another path than `/usr/bin/node`, use that one. Then:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now battle-axe-scores
curl http://127.0.0.1:8090/api/health      # {"ok":true}
```

### 4. Serve the game

Put this in `/etc/caddy/Caddyfile` and run `sudo systemctl reload caddy`:

```caddyfile
play.example.com {
	handle /api/* {
		reverse_proxy 127.0.0.1:8090
	}
	handle {
		root * /srv/battle-axe/web
		header Cache-Control no-cache
		encode zstd gzip
		file_server
	}
}
```

`no-cache` lets browsers keep their copy but makes them ask whether it has changed. The game's files keep the same names from one version to the next, so without it players would run a mixture of old and new code.

Any other web server will do, as long as it passes `/api` on with the path unchanged and adds the caller's address to `X-Forwarded-For`.

### 5. Check it

1. `https://play.example.com/api/scores` gives `{"by":"freed","rows":[]}`.
2. Open the game. **High scores** on the title screen says nobody has finished yet.
3. Press **Begin the rescue**. The game asks for a name.
4. On the server, `list` (see [Looking after it](#looking-after-it)) shows the name you gave.

## The game and the service in different places

For a static host that cannot run Node, put the service somewhere else, such as `https://scores.example.com`:

1. Run the service there, with `ALLOWED_ORIGINS=https://play.example.com`. This is the address of the **game**: no path, no slash at the end. Without it browsers refuse to let the game talk to the service.
2. Tell the game where it is, as described next.

The service has to be on HTTPS too, or browsers will block it.

### With Docker

Build from the `GoldenAxeWeb` folder:

```bash
docker build -f backend/Dockerfile -t battle-axe-scores .
docker run -d --name battle-axe-scores --restart unless-stopped \
  -p 8090:8090 -v battle-axe-scores:/data \
  -e ALLOWED_ORIGINS=https://play.example.com \
  battle-axe-scores
```

On a container host, attach a lasting volume at `/data`. Without one, every new version starts with an empty table. Set `CLIENT_IP_HEADER` to the header your host puts the caller's address in, or all players will share one limit.

## Telling the game where the service is

One line near the top of `index.html`:

```html
<meta name="high-scores" content="/api" />
```

| Value | Meaning |
| --- | --- |
| `/api` | On the same site as the game. This is how it comes. |
| `https://scores.example.com/api` | Somewhere else. |
| `off` | No high scores: nobody is asked for a name. |

## Settings of the service

All are environment variables, and all can be left out.

| Name | If left out | What it does |
| --- | --- | --- |
| `DATABASE_FILE` | `backend/data/scores.db` | Where the database is. It is made on first start. Keep it outside the folder the web server serves. |
| `HOST` | `127.0.0.1` | The address to listen on. `0.0.0.0` to be reached from other machines, as in a container. |
| `PORT` | `8090` | The port to listen on. |
| `ALLOWED_ORIGINS` | none | Addresses of the game when it is on another site, separated by commas. |
| `CLIENT_IP_HEADER` | none | The header in which your proxy gives the caller's address. Set it only behind a proxy, as callers can otherwise make it up. |
| `WRITES_PER_MINUTE` | `30` | Names and runs taken from one address each minute. |
| `READS_PER_MINUTE` | `240` | Tables read by one address each minute. |
| `MIN_RUN_SECONDS` | `300` | A campaign finished faster than this is refused. |
| `MIN_RUN_ATTACKS` | `30` | A campaign finished with fewer attacks than this is refused. |

There are no passwords or keys to set.

## What is kept

- **Players:** a number, the name they chose, when they first played and when they were last seen. No email address, password or IP address.
- **Finished campaigns:** slaves freed and how many there were, time, attacks, difficulty, and when.

Each browser makes its own secret key, which is how a player is known again; the service keeps only a hash of it. Someone who clears their browser or changes computer is a new player, and two players may have the same name.

Only campaigns begun at Chapter I and won are sent. The time is time spent fighting, and it and the attacks include chapters that were lost and tried again.

The game runs in the player's browser, so a determined cheat can send a false run. The service refuses impossible ones; take out any other by hand, as below.

## Looking after it

On the server, with the same `DATABASE_FILE` as the service. It can be done while the service is running.

```bash
cd /srv/battle-axe/service
scores() { sudo -u battleaxe DATABASE_FILE=/var/lib/battle-axe/scores.db node --disable-warning=ExperimentalWarning backend/admin.mjs "$@"; }

scores list                    # every player, with their number
scores rename 12 "New name"    # for an offensive name; the player cannot change it back
scores remove 12               # a player and all their runs, for good
scores backup /var/lib/battle-axe/backup-$(date +%F).db
```

In Docker: `docker exec battle-axe-scores node backend/admin.mjs list`.

Take backups with `backup`, not by copying the file: the newest runs may still be in a second file beside it. To go back to one, stop the service, put the backup in place of `scores.db`, delete `scores.db-wal` and `scores.db-shm` if they are there, and start the service again.

**New version:** send the files again as in step 2, then `sudo systemctl restart battle-axe-scores`. The database is left as it is.

## On your own computer

`python3 server.py` runs the game as always. On `localhost` or a local network address there are no high scores: no name is asked for, nothing is sent, and no service is needed.

To try the high scores locally, start the service beside it:

```bash
ALLOWED_ORIGINS=http://127.0.0.1:8080 node --disable-warning=ExperimentalWarning backend/server.mjs
```

and open `http://127.0.0.1:8080/?scores=http://127.0.0.1:8090/api`. The game then behaves as it does live. `?scores=` works only on local addresses.

Tests:

```bash
node --test backend/service.test.mjs tools/high-scores.test.mjs
```

## When something is wrong

| What you see | Look at |
| --- | --- |
| "The high scores could not be reached" | `/api/health` on the live site. A page of HTML or a 404 means the web server is not passing `/api` on. A 502 means the service is not running: `journalctl -u battle-axe-scores`. |
| The same, but `/api/health` works | The service is on another site and `ALLOWED_ORIGINS` is not exactly the game's address. The browser's console says so. |
| The game never asks for a name | The `high-scores` line in `index.html` is missing or `off`, the game is open on a local address, or this browser has a name already (it is at the top of the title screen). |
| A finished run is not in the table | Only campaigns begun at Chapter I count. Otherwise the browser's console says why; a run that could not be sent goes the next time that browser opens the game. |
| The service stops with "unable to open database file" | The user it runs as cannot write to the folder of `DATABASE_FILE`. In Docker, a volume that belongs to root does this: give it to the user `node`, or run the container with `--user root`. |
| Many players get "Too many requests" at once | `CLIENT_IP_HEADER` is not set behind a proxy, so everybody counts as one address. |
