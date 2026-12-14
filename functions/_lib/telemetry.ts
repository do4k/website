// Shared helpers for the telemetry API.
//
// Deliberately dependency-free: Cloudflare Pages bundles this with esbuild,
// so there is no runtime package to keep patched.

export interface KVNamespaceLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

export interface TelemetryEnv {
  TELEMETRY: KVNamespaceLike;
  REPORT_TOKEN: string;
  ALLOWED_ORIGIN?: string;
}

export interface NowPlaying {
  title: string;
  artist: string;
  album?: string;
  source: string;
}

export interface LastPlayedSong {
  title: string;
  artist: string;
  album?: string;
  source: string;
  playedAt: string;
}

export interface SteamRecent {
  name: string;
  playedAt: string;
}

export interface SteamStats {
  installedGames: number;
  libraryBytes: number;
  recentGames: SteamRecent[];
}

export interface RecentGame {
  name: string;
  appId?: number;
  source: string;
  playedAt?: string;
}

export interface Gw2Stats {
  account: string;
  world: string;
  wvwRank: number;
  fractalLevel: number;
  playtimeSeconds?: number;
  legendaryItems?: number;
  masteryPoints?: number;
  masteryPointsEarned?: number;
  characters?: number;
  goldCoins?: number;
}

export interface NasStats {
  host: string;
  uptimeSeconds: number;
  load1: number;
  load5: number;
  load15: number;
  memoryTotalBytes: number;
  memoryUsedBytes: number;
  memoryAvailableBytes: number;
  temperatureC: number;
}

export interface ImmichStats {
  version: string;
  photos: number;
  videos: number;
  usageBytes: number;
  diskSizeBytes?: number;
  diskUsedBytes?: number;
  diskFreeBytes?: number;
  diskUsagePercent?: number;
  lastUploadAt?: string;
}

export interface Report {
  host: string;
  distro: string;
  distroId: string;
  kernel: string;
  desktop: string;
  uptimeSeconds: number;
  editor: string;
  editorVersion: string;
  project: string;
  language: string;
  nowPlaying: NowPlaying | null;
  lastPlayedSong: LastPlayedSong | null;
  recentGame: RecentGame | null;
  steam: SteamStats | null;
  gw2: Gw2Stats | null;
  nas: NasStats | null;
  immich: ImmichStats | null;
  reportedAt: string;
  version: number;
}

const MAX_BODY = 8192;
const MAX_STRING = 160;

export const KEY = "status:desktop";
export const REPORT_VERSION = 1;

export function corsHeaders(env: TelemetryEnv): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || "*",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  };
}

export function json(data: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extra,
    },
  });
}

/** Trim, strip control characters, cap the length. */
export function clean(value: unknown, max = MAX_STRING): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

export function cleanNumber(value: unknown, max: number): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(Math.round(n), max);
}

export function cleanFloat(value: unknown, max: number): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(Math.round(n * 100) / 100, max);
}

/** Constant-time-ish comparison for the bearer token. */
export function tokenMatches(provided: string, expected: string): boolean {
  if (!expected || provided.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < provided.length; i += 1) {
    diff |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

export function bearer(request: Request): string {
  const header = request.headers.get("Authorization") || "";
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : "";
}

function isoOrEmpty(value: unknown): string {
  const text = clean(value, 40);
  if (!text) return "";
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

export function sanitiseReport(input: unknown): Report | null {
  if (!input || typeof input !== "object") return null;
  const body = input as Record<string, unknown>;

  const nowPlayingRaw = body.nowPlaying;
  let nowPlaying: NowPlaying | null = null;
  if (nowPlayingRaw && typeof nowPlayingRaw === "object") {
    const np = nowPlayingRaw as Record<string, unknown>;
    if (clean(np.title)) {
      nowPlaying = {
        title: clean(np.title),
        artist: clean(np.artist),
        album: clean(np.album),
        source: clean(np.source) || "unknown",
      };
    }
  }

  const lastSongRaw = body.lastPlayedSong;
  let lastPlayedSong: LastPlayedSong | null = null;
  if (lastSongRaw && typeof lastSongRaw === "object") {
    const song = lastSongRaw as Record<string, unknown>;
    if (clean(song.title)) {
      lastPlayedSong = {
        title: clean(song.title),
        artist: clean(song.artist),
        album: clean(song.album),
        source: clean(song.source) || "unknown",
        playedAt: isoOrEmpty(song.playedAt),
      };
    }
  }

  const recentRaw = body.recentGame;
  let recentGame: RecentGame | null = null;
  if (recentRaw && typeof recentRaw === "object") {
    const game = recentRaw as Record<string, unknown>;
    if (clean(game.name)) {
      recentGame = {
        name: clean(game.name),
        appId: cleanNumber(game.appId, 10_000_000) || undefined,
        source: clean(game.source) || "Steam",
        playedAt: isoOrEmpty(game.playedAt),
      };
    }
  }

  const steamRaw = body.steam;
  let steam: SteamStats | null = null;
  if (steamRaw && typeof steamRaw === "object") {
    const st = steamRaw as Record<string, unknown>;
    const installedGames = cleanNumber(st.installedGames, 100_000);
    const libraryBytes = cleanNumber(st.libraryBytes, 1_000_000_000_000_000);
    const recentGames: SteamRecent[] = Array.isArray(st.recentGames)
      ? st.recentGames
          .slice(0, 5)
          .map((item) => {
            if (!item || typeof item !== "object") return null;
            const game = item as Record<string, unknown>;
            const name = clean(game.name, 120);
            if (!name) return null;
            return { name, playedAt: isoOrEmpty(game.playedAt) };
          })
          .filter((item): item is SteamRecent => item !== null)
      : [];
    if (installedGames || libraryBytes || recentGames.length) {
      steam = { installedGames, libraryBytes, recentGames };
    }
  }

  const gw2Raw = body.gw2;
  let gw2: Gw2Stats | null = null;
  if (gw2Raw && typeof gw2Raw === "object") {
    const g = gw2Raw as Record<string, unknown>;
    const account = clean(g.account, 60);
    const world = clean(g.world, 60);
    if (account || world) {
      gw2 = {
        account,
        world,
        wvwRank: cleanNumber(g.wvwRank, 100_000),
        fractalLevel: cleanNumber(g.fractalLevel, 1_000),
        playtimeSeconds: cleanNumber(g.playtimeSeconds, 60 * 60 * 24 * 365 * 20) || undefined,
        legendaryItems: cleanNumber(g.legendaryItems, 100_000) || undefined,
        masteryPoints: cleanNumber(g.masteryPoints, 100_000) || undefined,
        masteryPointsEarned: cleanNumber(g.masteryPointsEarned, 100_000) || undefined,
        characters: cleanNumber(g.characters, 1_000) || undefined,
        goldCoins: cleanNumber(g.goldCoins, 1_000_000_000_000) || undefined,
      };
    }
  }

  const nasRaw = body.nas;
  let nas: NasStats | null = null;
  if (nasRaw && typeof nasRaw === "object") {
    const n = nasRaw as Record<string, unknown>;
    const host = clean(n.host, 80);
    const uptimeSeconds = cleanNumber(n.uptimeSeconds, 60 * 60 * 24 * 365 * 20);
    const memoryTotalBytes = cleanNumber(n.memoryTotalBytes, 1_000_000_000_000_000);
    if (host || uptimeSeconds || memoryTotalBytes) {
      nas = {
        host,
        uptimeSeconds,
        load1: cleanFloat(n.load1, 10_000),
        load5: cleanFloat(n.load5, 10_000),
        load15: cleanFloat(n.load15, 10_000),
        memoryTotalBytes,
        memoryUsedBytes: cleanNumber(n.memoryUsedBytes, 1_000_000_000_000_000),
        memoryAvailableBytes: cleanNumber(n.memoryAvailableBytes, 1_000_000_000_000_000),
        temperatureC: cleanFloat(n.temperatureC, 200),
      };
    }
  }

  const immichRaw = body.immich;
  let immich: ImmichStats | null = null;
  if (immichRaw && typeof immichRaw === "object") {
    const im = immichRaw as Record<string, unknown>;
    const version = clean(im.version, 40);
    const photos = cleanNumber(im.photos, 10_000_000);
    const videos = cleanNumber(im.videos, 10_000_000);
    const usageBytes = cleanNumber(im.usageBytes, 1_000_000_000_000_000);
    if (version || photos || videos) {
      immich = {
        version,
        photos,
        videos,
        usageBytes,
        diskSizeBytes: cleanNumber(im.diskSizeBytes, 1_000_000_000_000_000) || undefined,
        diskUsedBytes: cleanNumber(im.diskUsedBytes, 1_000_000_000_000_000) || undefined,
        diskFreeBytes: cleanNumber(im.diskFreeBytes, 1_000_000_000_000_000) || undefined,
        diskUsagePercent: cleanFloat(im.diskUsagePercent, 100),
        lastUploadAt: isoOrEmpty(im.lastUploadAt) || undefined,
      };
    }
  }

  const report: Report = {
    host: clean(body.host) || "desktop",
    distro: clean(body.distro),
    distroId: clean(body.distroId, 40),
    kernel: clean(body.kernel),
    desktop: clean(body.desktop),
    uptimeSeconds: cleanNumber(body.uptimeSeconds, 60 * 60 * 24 * 365 * 5),
    editor: clean(body.editor),
    editorVersion: clean(body.editorVersion, 40),
    project: clean(body.project),
    language: clean(body.language, 40),
    nowPlaying,
    lastPlayedSong,
    recentGame,
    steam,
    gw2,
    nas,
    immich,
    reportedAt: new Date().toISOString(),
    version: REPORT_VERSION,
  };

  if (!report.distro && !report.editor && !report.project && !report.gw2 && !report.lastPlayedSong && !report.steam && !report.nas && !report.immich) return null;
  return report;
}

export async function readBody(request: Request): Promise<unknown> {
  const length = Number(request.headers.get("Content-Length") || 0);
  if (length && length > MAX_BODY) {
    throw new Error("payload too large");
  }
  const text = await request.text();
  if (text.length > MAX_BODY) throw new Error("payload too large");
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("invalid json");
  }
}
