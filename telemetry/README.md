# Live telemetry

The "live from my desktop" panel on [danoak.dev](https://danoak.dev/#now) is real, but deliberately boring: a Python script reads a few facts, POSTs them to a Cloudflare Pages Function, and the static site reads them back.

```
┌────────────────┐   POST /api/report    ┌──────────────────┐   GET /api/now   ┌──────────┐
│ report.py      │ ────────────────────► │ Pages Function   │ ◄──────────────── │ browser  │
│ systemd timer  │  Bearer REPORT_TOKEN  │ validates → KV   │   30s edge cache  │ (fetch)  │
└────────────────┘                       └──────────────────┘                   └──────────┘
```

If the API is unreachable, the site falls back to the build-time snapshot in `data/now.json` and labels it "cached snapshot". Nothing breaks.

## What leaves the machine

| Field | Example | Notes |
| --- | --- | --- |
| `distro`, `distroId` | CachyOS, cachyos | `/etc/os-release` |
| `kernel` | 6.17.4-2-cachyos | `platform.release()` |
| `desktop` | KDE Plasma · Wayland | `XDG_CURRENT_DESKTOP`, `XDG_SESSION_TYPE` |
| `uptimeSeconds` | 18720 | `/proc/uptime` |
| `editor`, `editorVersion` | OpenCode, 1.2.3 | detected, or set in config |
| `project`, `language` | Open G Hub, Rust | inferred from the OpenCode process cwd and its manifest |
| `nowPlaying` | title, artist, source | optional; `playerctl` or a JSON file, only while playing |
| `lastPlayedSong` | title, artist, source, playedAt | last non-null track remembered in local state |
| `recentGame` | Path of Exile 2 | most recent `LastPlayed` in Steam's app manifests |
| `steam` | installed games, library size, recent games | local Steam manifests; no key required |
| `gw2` | account, world, playtime, WvW rank, fractal, mastery points, legendary items, characters, gold | optional; requires a GW2 API key with `account`, `characters`, `wallet` and `unlocks` scopes |
| `nas` | host, uptime, load, memory, temperature | optional; SSH key auth to the NAS |
| `immich` | version, photos, videos, usage, disk, last upload | optional; read-only Immich API key |
| `reportedAt` | server timestamp | set by the function, not the client |

**Never sent:** hostname, username, IP address, file paths, window titles, shell history, browser history, Steam credentials, the Guild Wars 2 API key, or any other person's data. `host` is a static label from your config (default `"desktop"`).

The read endpoint is public because the data is public by design. The write endpoint requires a bearer token stored as a Cloudflare secret.

## 1. Cloudflare setup

You need the Pages project that already serves the site.

1. **Create a KV namespace**

   Dashboard → Storage & Databases → KV → Create namespace. Call it `TELEMETRY`.
   Using Wrangler:

   ```sh
   npx wrangler kv namespace create TELEMETRY
   ```

   Note the namespace ID.

2. **Bind the namespace to the Pages project**

   Pages project → Settings → Functions → KV namespace bindings → Add:

   - Variable name: `TELEMETRY`
   - KV namespace: the one you just created

3. **Add the reporter secret**

   Pages project → Settings → Environment variables → Add:

   - `REPORT_TOKEN`: a long random value, marked **Secret**. Generate one with `openssl rand -hex 32`.
   - `ALLOWED_ORIGIN` *(optional)*: defaults to `*` for the read-only endpoint. Set to `https://danoak.dev` if you want to lock it down.

4. **Deploy**

   The functions live in `functions/api/now.ts` and `functions/api/report.ts` at the repository root. Pages detects them automatically; no separate Worker is required.

   Important: after adding or changing a KV binding or secret, trigger a new deployment. Existing deployments do not pick up environment changes on their own.

   Build settings:

   | Setting | Value |
   | --- | --- |
   | Build command | `./bin/build.sh` |
   | Build output directory | `public` |
   | `HUGO_VERSION` (env) | `0.161.1` (optional; `build.sh` pins it) |

5. **Verify**

   ```sh
   curl -i https://danoak.dev/api/now
   # 200 {"stale":true} until the first report arrives
   ```

## 2. Install the reporter

```sh
cd telemetry
./install.sh
```

The installer copies `report.py` to `~/.local/bin/oak-telemetry`, creates `~/.config/oak-telemetry/config.json` (mode `0600`), installs a systemd **user** service and timer, and enables the timer. It does not start a long-running daemon.

Edit the config and set the token:

```json
{
  "api": "https://danoak.dev/api/report",
  "token": "the-value-of-REPORT_TOKEN",
  "host": "desktop"
}
```

Then run it once:

```sh
oak-telemetry --once --verbose
```

Check it on the site, or read it back:

```sh
curl -s https://danoak.dev/api/now | jq
systemctl --user list-timers oak-telemetry.timer
journalctl --user -u oak-telemetry.service -n 20
```

The timer sends a report on boot and every five minutes.

### Manual use

```sh
# print the payload, send nothing
python3 report.py --dry-run

# one report to a local mock
python3 report.py --api http://127.0.0.1:8788/api/report --token dev-token

# no systemd, just a loop
python3 report.py --loop 300
```

## 3. Steam

No API key is required. The reporter reads `appmanifest_*.acf` files across your Steam libraries, picks the highest `LastPlayed`, counts installed games, sums `SizeOnDisk`, and lists the three most recently played titles. This works for native Steam and the Flatpak. The owned-game total and lifetime playtime would need the optional Steam API key and SteamID.

Optionally, set `steam.api_key` and `steam.steam_id` in the config to query `GetRecentlyPlayedGames` as a fallback (useful if the game library is on another machine).

## 4. YouTube Music

There is no public listening-history API, so the reporter supports two local sources:

1. **MPRIS via `playerctl`**: install `playerctl` and run YouTube Music in an app that exposes media metadata. The reporter accepts a player whose name or URL identifies YouTube Music. This works out of the box with **Firefox** on `music.youtube.com` (the player appears as `firefox.instance_*` and the URL contains `music.youtube.com`), and with the [Pear Desktop app](https://github.com/pear-devs/pear-desktop) (formerly YouTube Music Desktop App), which registers an MPRIS player called `YouTubeMusic`.
   If Firefox omits the URL, the reporter also checks the active PipeWire/Pulse sink for a `media.name` containing “YouTube Music”.
2. **A JSON file**: anything that can write `~/.config/oak-telemetry/now-playing.json` becomes a source:

   ```json
   { "title": "Song", "artist": "Artist", "album": "Album", "source": "YouTube Music" }
   ```

   The file is ignored if it has not been touched for two hours, so stale tracks disappear on their own.

If neither source has a track, `nowPlaying` is null. The reporter remembers the last non-null track in `~/.local/state/oak-telemetry/state.json` (or `$STATE_DIRECTORY` under systemd) and sends it as `lastPlayedSong`. The site shows that separately from the most recent Steam game. Only the latest track is kept, not a listening history. While the same track is currently playing, the site hides the last-played-song block so it does not duplicate the Now Playing tile. It reappears when playback stops.

The systemd service uses `StateDirectory=oak-telemetry` so it can write this file while the rest of the home directory stays read-only.

## 5. Guild Wars 2

Optional. Create an API key at [account.arena.net/applications](https://account.arena.net/applications) with the `account`, `characters`, `wallet` and `unlocks` scopes.

Add it to `~/.config/oak-telemetry/config.json`:

```json
"gw2": {
  "api_key": "your-key"
}
```

Or set `GW2_API_KEY` in the environment.

The reporter calls the official Guild Wars 2 API on each run and sends only a summary: account name, world, playtime, WvW rank, fractal level, mastery points, legendary item count, character count and coin balance. The key stays on the desktop, is never sent to Cloudflare, and the browser never calls the GW2 API directly.

If a scope is missing, the related field is omitted. You can check what a key is allowed to read with the `/v2/tokeninfo` endpoint.

## 6. NAS and Immich

Optional. The reporter can read basic hardware stats from an SSH-accessible NAS and aggregate library stats from Immich.

```json
"nas": {
  "host": "dannas.local",
  "user": "dan",
  "port": 2424,
  "ssh_key": "~/.ssh/oak_nas_ed25519"
},
"immich": {
  "url": "http://dannas.local:2283",
  "api_key": "..."
}
```

**NAS:** SSH key authentication is required, so the timer never needs a password. The reporter calls `ssh -F /dev/null` directly with the configured host, user, port and key, so it does not depend on `~/.ssh/config` and works inside the hardened systemd sandbox. Use the real hostname or IP for `host`, not a `~/.ssh/config` alias. The reporter runs a small read-only command for uptime, load average, memory and thermal temperature. No files are read and no shell access is stored.

**Immich:** create a read-only API key with `asset.read`, `asset.statistics`, `server.about` and `server.storage`. `server.statistics` is admin-only and optional; without it the photo and video counts are scoped to the API key's user. The reporter sends only aggregate counts, library usage, disk free space, Immich version and the latest upload time. It never sends thumbnails, filenames, albums, people or user names.

The NAS SSH key and Immich API key stay on the desktop and are never sent to Cloudflare or the browser.

## 7. Local development

Two options.

**Mock API (no Cloudflare account needed):**

```sh
python3 telemetry/devserver.py --port 8788
```

Then point Hugo at it:

```sh
HUGO_PARAMS_TELEMETRY_ENDPOINT=http://127.0.0.1:8788/api/now \
  hugo server
```

Send a report:

```sh
python3 telemetry/report.py \
  --api http://127.0.0.1:8788/api/report \
  --token dev-token --verbose
```

**Real Pages Functions:**

```sh
cp telemetry/wrangler.toml.example wrangler.toml   # set the KV id
cp telemetry/.dev.vars.example .dev.vars           # set REPORT_TOKEN
npx wrangler pages dev public --kv TELEMETRY
```

(The site must be built into `public/` first.)

## 8. Endpoint contract

### `POST /api/report`

- `Authorization: Bearer <REPORT_TOKEN>` required
- `Content-Type: application/json` required
- Body limit: 8 KiB
- Unknown fields are dropped; strings are trimmed, control characters stripped, and lengths capped
- `reportedAt` is assigned server-side
- Returns `204` on success, `401` on a bad token, `422` if no usable fields

```sh
curl -X POST https://danoak.dev/api/report \
  -H "Authorization: Bearer $REPORT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"distro":"CachyOS","editor":"OpenCode","project":"Open G Hub","language":"Rust"}'
```

### `GET /api/now`

Public, read-only, cached for 30 seconds at the edge.

```json
{
  "distro": "CachyOS",
  "kernel": "7.3.8-1-cachyos",
  "desktop": "KDE Plasma · Wayland",
  "uptimeSeconds": 5635,
  "editor": "OpenCode",
  "project": "Open G Hub",
  "language": "Rust",
  "nowPlaying": null,
  "lastPlayedSong": { "title": "…", "artist": "…", "source": "YouTube Music", "playedAt": "…" },
  "recentGame": { "name": "Path of Exile 2", "source": "Steam", "playedAt": "…" },
  "gw2": { "account": "…", "world": "Gandara", "wvwRank": 853, "fractalLevel": 100, "characters": 23, "goldCoins": 2098157 },
  "reportedAt": "2026-12-14T14:47:47Z",
  "stale": false,
  "version": 1
}
```

`stale` becomes `true` after 20 minutes without a report. The UI then dims the live dot and shows "last seen …".

## 9. Security notes

- The write token is a Pages secret; it is not in this repository and never logged by the reporter.
- Tokens are compared in constant time in the function.
- The payload is rebuilt from an allow-list, so a compromised reporter cannot inject arbitrary HTML or oversized values into the page.
- The read endpoint has no secrets. Treat everything it returns as public.
- Rotate `REPORT_TOKEN` by updating the Pages secret and the local config. The old token stops working immediately.
- To remove the reporter: `./install.sh --uninstall`.
