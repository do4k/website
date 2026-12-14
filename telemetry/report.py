#!/usr/bin/env python3
"""
oak-telemetry, a deliberately small desktop reporter for danoak.dev.

Collects a narrow snapshot (distro, desktop, uptime, editor, current project,
an optional now-playing track and most recent Steam game) and POSTs it to a
Cloudflare Pages Function. No third-party packages, no daemon, no database.

Usage:
    oak-telemetry --once
    oak-telemetry --once --dry-run
    oak-telemetry --loop 300 --verbose

Configuration (first match wins):
    ~/.config/oak-telemetry/config.json
    $OAK_TELEMETRY_CONFIG
    command line flags
    environment variables

Environment:
    OAK_TELEMETRY_API           endpoint (default https://danoak.dev/api/report)
    OAK_TELEMETRY_TOKEN         bearer token (prefer the config file, chmod 600)
    OAK_TELEMETRY_HOST          label shown on the site (default "desktop")
    OAK_TELEMETRY_PROJECT       override detected project
    OAK_TELEMETRY_LANGUAGE      override detected language

Privacy: the payload contains no hostname, IP, username, file paths, window
titles or shell history. A static label ("desktop") is sent instead.
"""

from __future__ import annotations

import argparse
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

VERSION = "1.0.0"
DEFAULT_API = "https://danoak.dev/api/report"
DEFAULT_CONFIG = Path(os.environ.get("XDG_CONFIG_HOME", Path.home() / ".config")) / "oak-telemetry" / "config.json"

SPECIAL_PROJECTS = {
    "openghub": "Open G Hub",
    "openfingerreader": "OpenFingerReader",
    "openlinkhub": "OpenLinkHub",
    "openwealth": "OpenWealth",
    "oaktree": "OakTree",
    "oaktioneer": "Oaktioneer",
    "website": "danoak.dev",
    "acorn": "Acorn",
    "eolens": "eolens",
    "ghtop": "ghtop",
}

DESKTOP_NAMES = {
    "KDE": "KDE Plasma",
    "GNOME": "GNOME",
    "XFCE": "XFCE",
    "X-Cinnamon": "Cinnamon",
    "MATE": "MATE",
    "LXQt": "LXQt",
    "sway": "Sway",
    "Hyprland": "Hyprland",
    "river": "River",
    "bspwm": "bspwm",
    "i3": "i3",
}


def now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def log(message: str, verbose: bool = True) -> None:
    if verbose:
        print(f"[{datetime.now().strftime('%H:%M:%S')}] {message}", flush=True)


def run(cmd: list[str], timeout: float = 2.0) -> str:
    """Run a command and return stdout, or an empty string on any failure."""
    try:
        result = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
            env=os.environ.copy(),
        )
        return result.stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return ""


def load_config(path: str | None) -> dict:
    candidates = []
    if path:
        candidates.append(Path(path).expanduser())
    if os.environ.get("OAK_TELEMETRY_CONFIG"):
        candidates.append(Path(os.environ["OAK_TELEMETRY_CONFIG"]).expanduser())
    candidates.append(DEFAULT_CONFIG)
    for candidate in candidates:
        try:
            with candidate.open("r", encoding="utf-8") as handle:
                data = json.load(handle)
            if isinstance(data, dict):
                return data
        except FileNotFoundError:
            continue
        except (OSError, json.JSONDecodeError) as error:
            print(f"warning: could not read {candidate}: {error}", file=sys.stderr)
    return {}


def os_release() -> tuple[str, str]:
    fields: dict[str, str] = {}
    try:
        with open("/etc/os-release", "r", encoding="utf-8") as handle:
            for line in handle:
                if "=" not in line:
                    continue
                key, value = line.rstrip("\n").split("=", 1)
                fields[key] = value.strip().strip('"').strip("'")
    except OSError:
        pass
    if not fields:
        name = platform.system()
        return name, name.lower()
    return fields.get("PRETTY_NAME") or fields.get("NAME") or platform.system(), fields.get("ID", "")


def desktop_name() -> str:
    raw = os.environ.get("XDG_CURRENT_DESKTOP") or os.environ.get("DESKTOP_SESSION") or ""
    parts = [part for part in re.split(r"[:;]", raw) if part]
    pretty = []
    for part in parts:
        pretty.append(DESKTOP_NAMES.get(part, DESKTOP_NAMES.get(part.lower(), part)))
    label = pretty[-1] if pretty else ""
    session = os.environ.get("XDG_SESSION_TYPE", "").lower()
    if not session:
        session = "wayland" if os.environ.get("WAYLAND_DISPLAY") else "x11" if os.environ.get("DISPLAY") else ""
    if session == "x11":
        session = "X11"
    elif session:
        session = session[:1].upper() + session[1:]
    if label and session:
        return f"{label} · {session}"
    return label or session


def uptime_seconds() -> int:
    try:
        with open("/proc/uptime", "r", encoding="ascii") as handle:
            return int(float(handle.read().split()[0]))
    except (OSError, ValueError, IndexError):
        return 0


def opencode_version() -> str:
    if not shutil.which("opencode"):
        return ""
    raw = run(["opencode", "--version"], timeout=3)
    match = re.search(r"(\d+\.\d+(?:\.\d+)?)", raw)
    return match.group(1) if match else raw.splitlines()[0][:40] if raw else ""


def opencode_running() -> bool:
    try:
        for entry in Path("/proc").iterdir():
            if not entry.name.isdigit():
                continue
            try:
                cmdline = (entry / "cmdline").read_bytes().replace(b"\x00", b" ").decode("utf-8", "ignore")
            except OSError:
                continue
            if "opencode" in cmdline and str(os.getpid()) != entry.name:
                return True
    except OSError:
        pass
    return bool(shutil.which("opencode"))


def detecting_editor(config: dict) -> tuple[str, str]:
    editor = str(config.get("editor") or os.environ.get("OAK_TELEMETRY_EDITOR") or "").strip()
    version = ""
    if not editor:
        if opencode_running():
            editor = "OpenCode"
            version = opencode_version()
        elif shutil.which("code"):
            editor = "VS Code"
        elif shutil.which("rider"):
            editor = "Rider"
        else:
            editor = "terminal"
    return editor, version


def find_manifest(start: Path) -> Path | None:
    current = start
    for _ in range(4):
        if not current.is_dir():
            return None
        for marker in ("Cargo.toml", "go.mod", "package.json", "pyproject.toml", "hugo.toml", "config.toml"):
            if (current / marker).exists():
                return current
        if (current / "config" / "_default").is_dir():
            return current
        if any(current.glob("*.sln")) or any(current.glob("*.csproj")):
            return current
        if current.parent == current:
            break
        current = current.parent
    return None


def opencode_cwds() -> list[Path]:
    found: list[Path] = []
    try:
        for entry in Path("/proc").iterdir():
            if not entry.name.isdigit() or entry.name == str(os.getpid()):
                continue
            try:
                cmdline = (entry / "cmdline").read_bytes().replace(b"\x00", b" ").decode("utf-8", "ignore")
            except OSError:
                continue
            if "opencode" not in cmdline:
                continue
            try:
                cwd = os.readlink(entry / "cwd")
            except OSError:
                continue
            path = Path(cwd)
            if path.is_dir() and path != Path.home():
                found.append(path)
    except OSError:
        pass
    return found


def language_for(path: Path) -> str:
    if (path / "Cargo.toml").exists():
        return "Rust"
    if any(path.glob("*.sln")) or any(path.glob("*.csproj")):
        return "C#"
    if (path / "go.mod").exists():
        return "Go"
    if (path / "tsconfig.json").exists() or (path / "package.json").exists():
        return "TypeScript"
    if (path / "pyproject.toml").exists():
        return "Python"
    if (path / "hugo.toml").exists() or (path / "config.toml").exists() or (path / "config" / "_default").is_dir():
        return "Hugo"
    return ""


def pretty_project(path: Path, config: dict) -> str:
    key = path.name.lower().replace("_", "").replace("-", "")
    overrides = config.get("project_names") if isinstance(config.get("project_names"), dict) else {}
    if key in overrides:
        return str(overrides[key])
    if key in SPECIAL_PROJECTS:
        return SPECIAL_PROJECTS[key]
    name = re.sub(r"[-_]+", " ", path.name).strip()
    return name[:1].upper() + name[1:] if name else ""


def detect_project(config: dict) -> tuple[str, str]:
    override_name = str(config.get("project") or os.environ.get("OAK_TELEMETRY_PROJECT") or "").strip()
    override_language = str(config.get("language") or os.environ.get("OAK_TELEMETRY_LANGUAGE") or "").strip()
    if override_name:
        return override_name[:80], override_language[:24]

    for cwd in opencode_cwds():
        manifest = find_manifest(cwd)
        if manifest:
            project = pretty_project(manifest, config)
            language = override_language or language_for(manifest)
            if project:
                return project, language

    for cwd in opencode_cwds():
        project = pretty_project(cwd, config)
        if project:
            return project, override_language
    return "", override_language


def steam_roots() -> list[Path]:
    home = Path.home()
    candidates = [
        home / ".steam" / "steam",
        home / ".local" / "share" / "Steam",
        home / ".var" / "app" / "com.valvesoftware.Steam" / "data" / "Steam",
    ]
    roots: list[Path] = []
    for candidate in candidates:
        if not (candidate / "steamapps").is_dir():
            continue
        roots.append(candidate)
        folders = candidate / "steamapps" / "libraryfolders.vdf"
        try:
            text = folders.read_text(encoding="utf-8", errors="ignore")
        except OSError:
            continue
        for match in re.finditer(r'"path"\s+"([^"]+)"', text):
            path = Path(match.group(1)) / "steamapps"
            if path.is_dir() and path.parent not in roots:
                roots.append(path.parent)
    return roots


def recent_steam_game(config: dict) -> dict | None:
    best: dict | None = None
    best_ts = 0
    for root in steam_roots():
        for manifest in (root / "steamapps").glob("appmanifest_*.acf"):
            try:
                text = manifest.read_text(encoding="utf-8", errors="ignore")
            except OSError:
                continue
            name = re.search(r'"name"\s+"([^"]+)"', text)
            played = re.search(r'"LastPlayed"\s+"(\d+)"', text)
            if not name:
                continue
            timestamp = int(played.group(1)) if played else 0
            if timestamp > best_ts:
                best_ts = timestamp
                best = {
                    "name": name.group(1)[:120],
                    "appId": int(re.search(r'"appid"\s+"(\d+)"', text).group(1)) if re.search(r'"appid"\s+"(\d+)"', text) else None,
                    "source": "Steam",
                    "playedAt": datetime.fromtimestamp(timestamp, tz=timezone.utc).isoformat().replace("+00:00", "Z") if timestamp else "",
                }

    steam_cfg = config.get("steam") if isinstance(config.get("steam"), dict) else {}
    key = str(steam_cfg.get("api_key") or os.environ.get("STEAM_API_KEY") or "").strip()
    steam_id = str(steam_cfg.get("steam_id") or os.environ.get("STEAM_ID") or "").strip()
    if key and steam_id:
        url = (
            "https://api.steampowered.com/IPlayerService/GetRecentlyPlayedGames/v1/"
            f"?key={key}&steamid={steam_id}&count=1&format=json"
        )
        try:
            with urllib.request.urlopen(url, timeout=8) as response:
                payload = json.loads(response.read().decode("utf-8"))
            games = payload.get("response", {}).get("games") or []
            if games and not best:
                game = games[0]
                best = {
                    "name": str(game.get("name", ""))[:120],
                    "appId": game.get("appid"),
                    "source": "Steam",
                    "playedAt": "",
                }
            elif games and best and not best.get("name"):
                best["name"] = str(games[0].get("name", ""))[:120]
        except (urllib.error.URLError, TimeoutError, ValueError, OSError):
            pass

    return best


def steam_library_stats() -> dict | None:
    """Installed Steam library size and the most recently played titles."""
    games: list[dict] = []
    for root in steam_roots():
        for manifest in (root / "steamapps").glob("appmanifest_*.acf"):
            try:
                text = manifest.read_text(encoding="utf-8", errors="ignore")
            except OSError:
                continue
            name = re.search(r'"name"\s+"([^"]+)"', text)
            if not name:
                continue
            appid = re.search(r'"appid"\s+"(\d+)"', text)
            played = re.search(r'"LastPlayed"\s+"(\d+)"', text)
            size = re.search(r'"SizeOnDisk"\s+"(\d+)"', text)
            games.append({
                "name": name.group(1)[:120],
                "appId": int(appid.group(1)) if appid else None,
                "lastPlayed": int(played.group(1)) if played else 0,
                "size": int(size.group(1)) if size else 0,
            })

    if not games:
        return None

    # The same install can appear in more than one Steam library root.
    unique: dict[object, dict] = {}
    for game in games:
        key = game["appId"] or game["name"]
        existing = unique.get(key)
        if (
            existing is None
            or game["lastPlayed"] > existing["lastPlayed"]
            or (game["lastPlayed"] == existing["lastPlayed"] and game["size"] > existing["size"])
        ):
            unique[key] = game
    games = list(unique.values())

    recent = sorted(
        (game for game in games if game["lastPlayed"] > 0),
        key=lambda game: game["lastPlayed"],
        reverse=True,
    )[:3]

    return {
        "installedGames": len(games),
        "libraryBytes": sum(game["size"] for game in games),
        "recentGames": [
            {
                "name": game["name"],
                "playedAt": datetime.fromtimestamp(game["lastPlayed"], tz=timezone.utc)
                .isoformat()
                .replace("+00:00", "Z"),
            }
            for game in recent
        ],
    }


def youtube_music_sink_active() -> bool:
    """True if an uncorked PipeWire/Pulse sink is labelled YouTube Music.

    Firefox's MPRIS metadata usually includes the page URL, but not always.
    The sink's media.name is a useful second signal ("Halo | YouTube Music").
    """
    if not shutil.which("pactl"):
        return False
    output = run(["pactl", "list", "sink-inputs"], timeout=2)
    for block in re.split(r"Sink Input #", output):
        if "Corked: yes" in block:
            continue
        media = re.search(r'media\.name = "([^"]+)"', block)
        if media and "youtube music" in media.group(1).lower():
            return True
    return False


def now_playing(config: dict) -> dict | None:
    yt = config.get("youtube_music") if isinstance(config.get("youtube_music"), dict) else {}
    file_value = yt.get("now_playing_file") or os.environ.get("OAK_NOW_PLAYING_FILE")
    path = Path(str(file_value)).expanduser() if file_value else Path.home() / ".config" / "oak-telemetry" / "now-playing.json"
    try:
        if path.exists() and time.time() - path.stat().st_mtime < 2 * 60 * 60:
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, dict) and data.get("title"):
                return {
                    "title": str(data["title"])[:120],
                    "artist": str(data.get("artist", ""))[:120],
                    "album": str(data.get("album", ""))[:120],
                    "source": str(data.get("source", "YouTube Music"))[:40],
                }
    except (OSError, ValueError):
        pass

    if not shutil.which("playerctl"):
        return None
    for player in [p for p in run(["playerctl", "-l"]).splitlines() if p.strip()]:
        meta = run(
            [
                "playerctl",
                "--player",
                player,
                "metadata",
                "--format",
                "{{status}}\t{{title}}\t{{artist}}\t{{album}}\t{{xesam:url}}",
            ],
            timeout=1.5,
        )
        if not meta:
            continue
        status, title, artist, album, url = (meta.split("\t") + ["", "", "", "", ""])[:5]
        if status and status.lower() != "playing":
            continue
        is_youtube = "youtube" in player.lower() or "music.youtube.com" in url.lower()
        if not is_youtube and ("firefox" in player.lower() or "chrom" in player.lower()):
            is_youtube = youtube_music_sink_active()
        if not is_youtube or not title.strip():
            continue
        return {
            "title": title.strip()[:120],
            "artist": artist.strip()[:120],
            "album": album.strip()[:120],
            "source": "YouTube Music",
        }
    return None


def state_directory() -> Path:
    direct = os.environ.get("STATE_DIRECTORY", "").split(":")[0].strip()
    if direct:
        return Path(direct)
    base = Path(os.environ.get("XDG_STATE_HOME", "") or (Path.home() / ".local" / "state"))
    return base / "oak-telemetry"


def read_state() -> dict:
    try:
        data = json.loads((state_directory() / "state.json").read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def write_state(state: dict) -> None:
    try:
        directory = state_directory()
        directory.mkdir(parents=True, exist_ok=True)
        path = directory / "state.json"
        path.write_text(json.dumps(state, indent=2) + "\n", encoding="utf-8")
        os.chmod(path, 0o600)
    except OSError:
        pass


def remember_last_song(current: dict | None) -> dict | None:
    state = read_state()
    if current and current.get("title"):
        entry = dict(current)
        entry["playedAt"] = now_iso()
        state["lastPlayedSong"] = entry
        write_state(state)
        return entry
    previous = state.get("lastPlayedSong")
    return previous if isinstance(previous, dict) and previous.get("title") else None


def gw2_stats(config: dict) -> dict | None:
    """Small Guild Wars 2 summary via the official API.

    The key is read from the local config or GW2_API_KEY and never leaves the
    reporter. Only the summary below is sent to the site.
    """
    gw2 = config.get("gw2") if isinstance(config.get("gw2"), dict) else {}
    key = str(gw2.get("api_key") or os.environ.get("GW2_API_KEY") or "").strip()
    if not key:
        return None

    base = "https://api.guildwars2.com"
    headers = {
        "Authorization": f"Bearer {key}",
        "Accept": "application/json",
        "User-Agent": f"oak-telemetry/{VERSION}",
    }

    def get(path: str):
        request = urllib.request.Request(base + path, headers=headers, method="GET")
        try:
            with urllib.request.urlopen(request, timeout=10) as response:
                if response.status != 200:
                    return response.status, None
                return 200, json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as error:
            return error.code, None
        except (urllib.error.URLError, TimeoutError, ValueError, OSError):
            return None, None

    def as_int(value) -> int:
        try:
            return max(0, int(value))
        except (TypeError, ValueError):
            return 0

    status, account = get("/v2/account")
    if status != 200 or not isinstance(account, dict):
        return None

    result = {
        "account": str(account.get("name", ""))[:60],
        "world": "",
        "wvwRank": as_int(account.get("wvw_rank")),
        "fractalLevel": as_int(account.get("fractal_level")),
        "playtimeSeconds": as_int(account.get("age")),
    }

    world_id = account.get("world")
    if isinstance(world_id, int) and world_id > 0:
        status, world = get(f"/v2/worlds/{world_id}")
        if status == 200 and isinstance(world, dict):
            result["world"] = str(world.get("name", ""))[:60]

    status, characters = get("/v2/characters")
    if status == 200 and isinstance(characters, list):
        result["characters"] = len(characters)

    status, wallet = get("/v2/account/wallet")
    if status == 200 and isinstance(wallet, list):
        for currency in wallet:
            if isinstance(currency, dict) and currency.get("id") == 1:
                coins = currency.get("value")
                if isinstance(coins, int) and coins >= 0:
                    result["goldCoins"] = coins
                break

    status, armory = get("/v2/account/legendaryarmory")
    if status == 200 and isinstance(armory, list):
        result["legendaryItems"] = sum(
            as_int(item.get("count", 1)) for item in armory if isinstance(item, dict)
        )

    status, mastery_points = get("/v2/account/mastery/points")
    if status == 200 and isinstance(mastery_points, dict):
        totals = mastery_points.get("totals")
        if isinstance(totals, list):
            result["masteryPoints"] = sum(
                as_int(item.get("spent")) for item in totals if isinstance(item, dict)
            )
            result["masteryPointsEarned"] = sum(
                as_int(item.get("earned")) for item in totals if isinstance(item, dict)
            )

    if not result["account"] and not result["world"]:
        return None
    return result


def collect(config: dict) -> dict:
    distro, distro_id = os_release()
    editor, editor_version = detecting_editor(config)
    project, language = detect_project(config)
    current_song = now_playing(config)
    last_song = remember_last_song(current_song)

    return {
        "host": str(config.get("host") or os.environ.get("OAK_TELEMETRY_HOST") or "desktop")[:32],
        "distro": distro[:120],
        "distroId": distro_id[:40],
        "kernel": platform.release()[:80],
        "desktop": desktop_name()[:80],
        "uptimeSeconds": uptime_seconds(),
        "editor": editor[:60],
        "editorVersion": editor_version[:40],
        "project": project[:80],
        "language": language[:24],
        "nowPlaying": current_song,
        "lastPlayedSong": last_song,
        "recentGame": recent_steam_game(config),
        "steam": steam_library_stats(),
        "gw2": gw2_stats(config),
    }


def post(api: str, token: str, payload: dict, attempts: int = 3) -> None:
    body = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    last_error: Exception | None = None

    for attempt in range(1, attempts + 1):
        request = urllib.request.Request(
            api,
            data=body,
            method="POST",
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {token}",
                "User-Agent": f"oak-telemetry/{VERSION}",
            },
        )
        try:
            with urllib.request.urlopen(request, timeout=12) as response:
                if response.status in (200, 201, 202, 204):
                    return
                raise RuntimeError(f"HTTP {response.status}")
        except urllib.error.HTTPError as error:
            detail = error.read().decode("utf-8", "ignore")[:200]
            if error.code in (401, 403):
                raise RuntimeError("reporter token rejected (check REPORT_TOKEN and config)") from error
            if error.code in (400, 413, 415, 422):
                raise RuntimeError(f"payload rejected: HTTP {error.code} {detail}") from error
            last_error = error
        except (urllib.error.URLError, TimeoutError, OSError, RuntimeError) as error:
            last_error = error
        if attempt < attempts:
            time.sleep(2 * attempt)

    raise RuntimeError(f"could not post telemetry: {last_error}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Report a small desktop snapshot to danoak.dev")
    parser.add_argument("--config", help="path to config.json")
    parser.add_argument("--api", help="report endpoint")
    parser.add_argument("--token", help="bearer token (or use the config file)")
    parser.add_argument("--dry-run", action="store_true", help="print the payload and exit")
    parser.add_argument("--once", action="store_true", help="send one report (default)")
    parser.add_argument("--loop", nargs="?", const=300, type=int, metavar="SECONDS", help="send reports forever")
    parser.add_argument("--verbose", action="store_true", help="log what is happening")
    parser.add_argument("--version", action="version", version=f"oak-telemetry {VERSION}")
    args = parser.parse_args(argv)

    config = load_config(args.config)
    api = args.api or os.environ.get("OAK_TELEMETRY_API") or config.get("api") or DEFAULT_API
    token = args.token or os.environ.get("OAK_TELEMETRY_TOKEN") or config.get("token") or ""

    if not args.dry_run and not token:
        print(
            "error: no reporter token. Add \"token\" to ~/.config/oak-telemetry/config.json "
            "or set OAK_TELEMETRY_TOKEN.",
            file=sys.stderr,
        )
        return 2

    def send_once() -> bool:
        payload = collect(config)
        if args.dry_run:
            print(json.dumps(payload, indent=2))
            return True
        try:
            post(api, token, payload)
            log(f"reported · {payload['distro']} · {payload['editor']} · {payload['project'] or 'no project'}", args.verbose)
            return True
        except RuntimeError as error:
            print(f"error: {error}", file=sys.stderr, flush=True)
            return False

    if args.loop:
        interval = max(60, args.loop)
        log(f"looping every {interval}s → {api}", True)
        while True:
            send_once()
            time.sleep(interval)

    return 0 if send_once() else 1


if __name__ == "__main__":
    raise SystemExit(main())
