/* Live telemetry panel. Falls back to the build-time snapshot. */
(() => {
  "use strict";

  const panel = document.querySelector("[data-telemetry]");
  if (!panel) return;

  const tabButtons = Array.from(panel.querySelectorAll('[role="tab"]'));
  const tabPanels = Array.from(panel.querySelectorAll('[role="tabpanel"]'));

  function activateTab(name, focus = false) {
    tabButtons.forEach((tab) => {
      const active = tab.dataset.tab === name;
      tab.setAttribute("aria-selected", String(active));
      tab.tabIndex = active ? 0 : -1;
      if (active && focus) tab.focus();
    });
    tabPanels.forEach((tabPanel) => {
      tabPanel.hidden = tabPanel.dataset.tabPanel !== name;
    });
    if (name) {
      try {
        localStorage.setItem("oak-telemetry-tab", name);
      } catch (_) {}
    }
  }

  if (tabButtons.length) {
    tabButtons.forEach((tab, index) => {
      tab.addEventListener("click", () => activateTab(tab.dataset.tab));
      tab.addEventListener("keydown", (e) => {
        let next = null;
        if (e.key === "ArrowRight") next = tabButtons[(index + 1) % tabButtons.length];
        else if (e.key === "ArrowLeft") next = tabButtons[(index - 1 + tabButtons.length) % tabButtons.length];
        else if (e.key === "Home") next = tabButtons[0];
        else if (e.key === "End") next = tabButtons[tabButtons.length - 1];
        if (next) {
          e.preventDefault();
          activateTab(next.dataset.tab, true);
        }
      });
    });
    let saved = null;
    try {
      saved = localStorage.getItem("oak-telemetry-tab");
    } catch (_) {}
    const initial = tabButtons.find((tab) => tab.dataset.tab === saved) || tabButtons[0];
    activateTab(initial.dataset.tab);
  }

  const endpoint = (document.querySelector('meta[name="telemetry-endpoint"]')?.content || "").trim();
  const fallbackUrl = panel.dataset.fallback || "/now.json";
  const refresh = Math.max(30, Number(panel.dataset.refresh || 60)) * 1000;
  const staleAfter = 20 * 60 * 1000;

  let latest = null;
  let isSnapshot = false;

  const fmtDuration = (seconds) => {
    const s = Math.max(0, Number(seconds) || 0);
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (d > 0) return `${d}d ${h}h`;
    if (h > 0) return `${h}h ${m}m`;
    return `${m}m`;
  };

  const fmtGold = (coins) => {
    const n = Math.max(0, Number(coins) || 0);
    if (n === 0) return "0c";
    const g = Math.floor(n / 10000);
    const s = Math.floor((n % 10000) / 100);
    const c = n % 100;
    return `${g.toLocaleString("en-GB")}g ${s}s ${c}c`;
  };

  const fmtBytes = (bytes) => {
    const n = Math.max(0, Number(bytes) || 0);
    const units = ["B", "KB", "MB", "GB", "TB"];
    let value = n;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
      value /= 1024;
      unit += 1;
    }
    const digits = unit === 0 ? 0 : value >= 100 ? 0 : 1;
    return `${value.toFixed(digits)} ${units[unit]}`;
  };

  const ago = (iso) => {
    const then = new Date(iso).getTime();
    if (!Number.isFinite(then)) return "unknown";
    const diff = Math.max(0, Date.now() - then);
    if (diff < 45_000) return "just now";
    const mins = Math.round(diff / 60_000);
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.round(mins / 60);
    if (hours < 36) return `${hours}h ago`;
    return `${Math.round(hours / 24)}d ago`;
  };

  const text = (key) => {
    const el = panel.querySelector(`[data-now="${key}"] .now-tile__value`);
    return el ? el.textContent.trim() : "";
  };

  const set = (key, value, meta) => {
    const valueEl = panel.querySelector(`[data-now="${key}"] .now-tile__value`);
    const metaEl = panel.querySelector(`[data-now="${key}"] .now-tile__meta`);
    if (valueEl) valueEl.textContent = value || "unknown";
    if (metaEl) {
      if (meta !== undefined && meta !== null && meta !== "") {
        metaEl.innerHTML = meta;
      } else {
        metaEl.textContent = "";
      }
    }
  };

  function normalise(raw) {
    const d = raw && typeof raw === "object" ? raw : {};
    const nowPlaying = d.nowPlaying && typeof d.nowPlaying === "object" ? d.nowPlaying : null;
    const lastPlayedSong = d.lastPlayedSong && typeof d.lastPlayedSong === "object" ? d.lastPlayedSong : null;
    const recentGame = d.recentGame && typeof d.recentGame === "object" ? d.recentGame : null;
    const steam = d.steam && typeof d.steam === "object" ? d.steam : null;
    const gw2 = d.gw2 && typeof d.gw2 === "object" ? d.gw2 : null;
    const nas = d.nas && typeof d.nas === "object" ? d.nas : null;
    const immich = d.immich && typeof d.immich === "object" ? d.immich : null;
    return {
      distro: d.distro || "",
      kernel: d.kernel || "",
      desktop: d.desktop || "",
      uptimeSeconds: Number(d.uptimeSeconds) || 0,
      editor: d.editor || "",
      editorVersion: d.editorVersion || "",
      project: d.project || "",
      language: d.language || "",
      nowPlaying,
      lastPlayedSong,
      recentGame,
      steam,
      gw2,
      nas,
      immich,
      reportedAt: d.reportedAt || d.updatedAt || "",
      stale: Boolean(d.stale),
    };
  }

  function renderGw2(gw2) {
    const wrap = panel.querySelector("[data-gw2]");
    if (!wrap) return;

    const hasData = gw2 && (gw2.account || gw2.world);
    wrap.hidden = !hasData;
    if (!hasData) return;

    const account = wrap.querySelector('[data-gw2-field="account"]');
    if (account) account.textContent = gw2.account || "";

    const setStat = (name, value, title) => {
      const el = wrap.querySelector(`[data-gw2-stat="${name}"]`);
      if (!el) return;
      const text = value === undefined || value === null || value === "" ? "" : String(value);
      el.hidden = !text;
      const target = el.querySelector("b");
      if (target) {
        target.textContent = text;
        target.title = text ? title || "" : "";
      }
    };

    setStat("world", gw2.world);
    setStat("playtime", typeof gw2.playtimeSeconds === "number" ? fmtDuration(gw2.playtimeSeconds) : null);
    setStat("legendary", gw2.legendaryItems);
    setStat("fractalLevel", gw2.fractalLevel);
    setStat(
      "mastery",
      gw2.masteryPoints,
      typeof gw2.masteryPointsEarned === "number"
        ? `${gw2.masteryPoints} spent of ${gw2.masteryPointsEarned} earned`
        : undefined
    );
    setStat("characters", gw2.characters);
    setStat("gold", typeof gw2.goldCoins === "number" ? fmtGold(gw2.goldCoins) : null);
    setStat("wvwRank", gw2.wvwRank);
  }

  function renderLastSong(song, current) {
    const title = panel.querySelector('[data-last-song="title"]');
    const meta = panel.querySelector('[data-last-song="meta"]');
    const item = panel.querySelector("[data-media-song]");
    const media = panel.querySelector(".now-media");
    const duplicate =
      current &&
      song &&
      song.title === current.title &&
      (song.artist || "") === (current.artist || "");

    if (item) item.hidden = Boolean(duplicate);
    if (media) media.classList.toggle("is-single", Boolean(duplicate));

    if (song && song.title) {
      if (title) title.textContent = song.title;
      const bits = [
        song.artist,
        song.source,
        song.playedAt ? `played ${ago(song.playedAt)}` : "",
      ].filter(Boolean);
      if (meta) meta.textContent = bits.join(" · ");
      return;
    }
    if (title) title.textContent = "nothing yet";
    if (meta) meta.textContent = "no song reported";
  }

  function renderLastGame(game) {
    const title = panel.querySelector('[data-last-game="title"]');
    const meta = panel.querySelector('[data-last-game="meta"]');
    if (game && game.name) {
      if (title) title.textContent = game.name;
      const bits = [
        game.source || "Steam",
        game.playedAt ? `last played ${ago(game.playedAt)}` : "",
      ].filter(Boolean);
      if (meta) meta.textContent = bits.join(" · ");
      return;
    }
    if (title) title.textContent = "nothing yet";
    if (meta) meta.textContent = "no game reported";
  }

  function renderSteam(steam) {
    const installed = panel.querySelector('[data-steam-field="installed"]');
    const size = panel.querySelector('[data-steam-field="size"]');
    const list = panel.querySelector("[data-steam-recent]");

    if (!steam) {
      if (installed) installed.textContent = "n/a";
      if (size) size.textContent = "n/a";
      if (list) list.innerHTML = '<li class="steam-recent__empty">no Steam library data</li>';
      return;
    }

    if (installed) {
      installed.textContent = typeof steam.installedGames === "number" ? String(steam.installedGames) : "n/a";
    }
    if (size) {
      size.textContent = typeof steam.libraryBytes === "number" ? fmtBytes(steam.libraryBytes) : "n/a";
    }
    if (!list) return;
    const games = Array.isArray(steam.recentGames) ? steam.recentGames : [];
    if (!games.length) {
      list.innerHTML = '<li class="steam-recent__empty">no recent games</li>';
      return;
    }
    list.innerHTML = games
      .map((game) => {
        const name = escape(game.name || "unknown");
        const when = game.playedAt ? escape(ago(game.playedAt)) : "";
        return `<li><span>${name}</span><span>${when}</span></li>`;
      })
      .join("");
  }

  function renderNas(nas) {
    const block = panel.querySelector("[data-nas]");
    if (!block) return;
    if (!nas || !nas.host) {
      block.hidden = true;
      return;
    }
    block.hidden = false;
    const set = (field, value) => {
      const el = block.querySelector(`[data-nas-field="${field}"]`);
      if (el) el.textContent = value;
    };
    set("host", nas.host);
    set("uptime", fmtDuration(nas.uptimeSeconds));
    set("load", [nas.load1, nas.load5, nas.load15].map((v) => Number(v || 0).toFixed(2)).join(" "));
    set("memory", `${fmtBytes(nas.memoryUsedBytes)} / ${fmtBytes(nas.memoryTotalBytes)}`);
    set("temp", `${Number(nas.temperatureC || 0).toFixed(1)}°C`);
    const tempStat = block.querySelector('[data-nas-stat="temp"]');
    if (tempStat) tempStat.hidden = !Number(nas.temperatureC);
  }

  function renderImmich(immich) {
    const block = panel.querySelector("[data-immich]");
    if (!block) return;
    if (!immich || (!immich.version && !immich.photos && !immich.videos)) {
      block.hidden = true;
      return;
    }
    block.hidden = false;
    const set = (field, value) => {
      const el = block.querySelector(`[data-immich-field="${field}"]`);
      if (el) el.textContent = value;
    };
    set("version", immich.version || "");
    const disk = block.querySelector('[data-immich-field="disk"]');
    if (disk) {
      if (immich.diskFreeBytes) {
        disk.textContent = `${fmtBytes(immich.diskFreeBytes)} free`;
        disk.title = `${fmtBytes(immich.diskUsedBytes)} used of ${fmtBytes(immich.diskSizeBytes)}`;
      } else {
        disk.textContent = "";
        disk.title = "";
      }
    }
    set("photos", Number(immich.photos || 0).toLocaleString("en-GB"));
    set("videos", Number(immich.videos || 0).toLocaleString("en-GB"));
    set("usage", fmtBytes(immich.usageBytes));
    const lastUpload = block.querySelector('[data-immich-stat="lastUpload"]');
    if (lastUpload) {
      const field = lastUpload.querySelector('[data-immich-field="lastUpload"]');
      if (immich.lastUploadAt) {
        lastUpload.hidden = false;
        if (field) field.textContent = ago(immich.lastUploadAt);
      } else {
        lastUpload.hidden = true;
      }
    }
  }

  function render(data) {
    latest = data;

    if (data.distro) {
      set("distro", data.distro, escape(data.desktop || data.kernel || "Linux"));
    }
    set("kernel", data.kernel || "unknown", "Linux kernel");
    if (data.uptimeSeconds) {
      set("uptime", fmtDuration(data.uptimeSeconds), "since last boot");
    }
    if (data.editor || data.project) {
      set(
        "editor",
        data.editor || data.project,
        escape([data.project, data.language].filter(Boolean).join(" · ")) || "this machine"
      );
    }

    const playing = data.nowPlaying;
    if (playing && playing.title) {
      set(
        "playing",
        playing.title,
        `${escape(playing.artist || "")}${playing.artist ? " · " : ""}${escape(playing.source || "now playing")}`
      );
    } else {
      set("playing", "Quiet on the speakers", "no media reported");
    }

    renderLastSong(data.lastPlayedSong, data.nowPlaying);
    renderLastGame(data.recentGame);
    renderSteam(data.steam);
    renderGw2(data.gw2);
    renderNas(data.nas);
    renderImmich(data.immich);

    const reported = data.reportedAt ? new Date(data.reportedAt) : null;
    const age = reported ? Date.now() - reported.getTime() : Infinity;
    const stale = data.stale || !Number.isFinite(age) || age > staleAfter;

    panel.classList.remove("is-loading");
    panel.classList.toggle("is-stale", stale);

    const dot = panel.querySelector(".live-dot");
    if (dot) dot.classList.toggle("is-stale", stale || isSnapshot);

    const stamp = panel.querySelector("[data-now-stamp]");
    if (stamp) {
      const base = isSnapshot ? "cached snapshot" : stale ? "last seen" : "live";
      stamp.innerHTML = reported
        ? `${base} · <time datetime="${escape(data.reportedAt)}">${escape(ago(data.reportedAt))}</time>`
        : base;
    }

    document.querySelectorAll("[data-now-project]").forEach((el) => {
      if (data.project) el.textContent = data.project;
    });
  }

  function renderError() {
    panel.classList.remove("is-loading");
    panel.classList.add("is-stale");
    const stamp = panel.querySelector("[data-now-stamp]");
    if (stamp) stamp.textContent = "reporter offline";
  }

  async function fetchJson(url, timeout = 6000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { Accept: "application/json" },
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  async function load() {
    if (endpoint) {
      try {
        const data = await fetchJson(endpoint);
        if (!data || (!data.reportedAt && !data.distro && !data.editor && !data.project)) {
          throw new Error("no report yet");
        }
        isSnapshot = false;
        render(normalise(data));
        return;
      } catch (_) {
        /* fall through to snapshot */
      }
    }
    try {
      const inline = document.getElementById("now-snapshot");
      if (inline) {
        const data = JSON.parse(inline.textContent || "{}");
        isSnapshot = true;
        render(normalise({ ...data, stale: true }));
        return;
      }
      const data = await fetchJson(fallbackUrl);
      isSnapshot = true;
      render(normalise({ ...data, stale: true }));
    } catch (_) {
      renderError();
    }
  }

  function escape(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  load();

  setInterval(() => {
    if (latest && latest.reportedAt) {
      const stamp = panel.querySelector("[data-now-stamp]");
      const age = Date.now() - new Date(latest.reportedAt).getTime();
      const stale = isSnapshot || latest.stale || age > staleAfter;
      if (stamp) {
        const base = isSnapshot ? "cached snapshot" : stale ? "last seen" : "live";
        stamp.innerHTML = `${base} · <time datetime="${escape(latest.reportedAt)}">${escape(ago(latest.reportedAt))}</time>`;
      }
      panel.classList.toggle("is-stale", stale);
    }
  }, 30_000);

  setInterval(load, refresh);
})();
