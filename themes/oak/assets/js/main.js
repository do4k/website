/* Oak, progressive enhancement. No dependencies. */
(() => {
  "use strict";

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const siteData = (() => {
    try {
      return JSON.parse(document.getElementById("site-data")?.textContent || "{}");
    } catch (_) {
      return {};
    }
  })();
  const isTyping = () => {
    const el = document.activeElement;
    return !!el && (el.matches("input, textarea, select") || el.isContentEditable);
  };

  /* ---------------------------------------------------------------------
     Theme
     --------------------------------------------------------------------- */

  const themeButtons = $$("[data-theme-toggle]");

  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("oak-theme", theme);
    } catch (_) {}
    const meta = $('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", theme === "light" ? "#f4f7fc" : "#04060c");
    themeButtons.forEach((btn) => {
      btn.setAttribute("aria-pressed", String(theme === "light"));
      btn.title = theme === "light" ? "Switch to dark" : "Switch to light";
    });
  }

  function toggleTheme() {
    applyTheme(document.documentElement.dataset.theme === "light" ? "dark" : "light");
  }

  themeButtons.forEach((btn) => btn.addEventListener("click", toggleTheme));
  $$("[data-theme-set]").forEach((btn) =>
    btn.addEventListener("click", () => applyTheme(btn.dataset.themeSet))
  );

  /* ---------------------------------------------------------------------
     Header, progress, mobile nav
     --------------------------------------------------------------------- */

  const header = $(".site-header");
  const progress = $(".scroll-progress");

  function onScroll() {
    const y = window.scrollY;
    if (header) header.dataset.scrolled = String(y > 12);
    if (progress) {
      const max = document.documentElement.scrollHeight - window.innerHeight;
      progress.style.transform = `scaleX(${max > 0 ? y / max : 0})`;
    }
    if (y < 180) {
      $$('.nav__link[aria-current="true"]').forEach((link) => link.removeAttribute("aria-current"));
    }
  }

  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  const menuToggle = $(".menu-toggle");
  const mobileNav = $(".mobile-nav");
  if (menuToggle && mobileNav) {
    menuToggle.addEventListener("click", () => {
      const open = mobileNav.classList.toggle("is-open");
      menuToggle.setAttribute("aria-expanded", String(open));
      document.body.classList.toggle("menu-open", open);
    });
    mobileNav.addEventListener("click", (e) => {
      if (e.target.closest("a")) {
        mobileNav.classList.remove("is-open");
        menuToggle.setAttribute("aria-expanded", "false");
        document.body.classList.remove("menu-open");
      }
    });
  }

  if (window.matchMedia("(max-width: 820px)").matches) {
    $$(".article__toc details").forEach((details) => {
      details.open = false;
    });
  }

  /* ---------------------------------------------------------------------
     Reveal on scroll
     --------------------------------------------------------------------- */

  const revealEls = $$("[data-reveal]");
  if (revealEls.length && "IntersectionObserver" in window && !reduceMotion) {
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-visible");
            io.unobserve(entry.target);
          }
        });
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.05 }
    );
    revealEls.forEach((el) => io.observe(el));
  } else {
    revealEls.forEach((el) => el.classList.add("is-visible"));
  }

  /* ---------------------------------------------------------------------
     Active section in nav
     --------------------------------------------------------------------- */

  const sectionLinks = $$('.nav__link[href*="#"]');
  if (sectionLinks.length && "IntersectionObserver" in window) {
    const map = new Map();
    sectionLinks.forEach((link) => {
      const id = link.getAttribute("href").split("#")[1];
      const target = id && document.getElementById(id);
      if (target) map.set(target, link);
    });
    const navObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting || window.scrollY < 200) return;
          sectionLinks.forEach((l) => l.removeAttribute("aria-current"));
          const link = map.get(entry.target);
          if (link) link.setAttribute("aria-current", "true");
        });
      },
      { rootMargin: "-40% 0px -55% 0px" }
    );
    map.forEach((_, target) => navObserver.observe(target));
  }

  /* ---------------------------------------------------------------------
     Card spotlight
     --------------------------------------------------------------------- */

  if (window.matchMedia("(pointer: fine)").matches && !reduceMotion) {
    $$(".project, .capability").forEach((card) => {
      card.addEventListener(
        "pointermove",
        (e) => {
          const rect = card.getBoundingClientRect();
          card.style.setProperty("--mx", `${e.clientX - rect.left}px`);
          card.style.setProperty("--my", `${e.clientY - rect.top}px`);
        },
        { passive: true }
      );
    });
  }

  /* ---------------------------------------------------------------------
     Constellation background
     --------------------------------------------------------------------- */

  const canvas = $("#constellation");
  if (canvas && !reduceMotion) {
    const ctx = canvas.getContext("2d");
    let width = 0;
    let height = 0;
    let dpr = 1;
    let particles = [];
    let raf = null;
    let running = false;
    const pointer = { x: -9999, y: -9999 };
    const config = { link: 132, speed: 0.16 };

    function resize() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const count = Math.min(90, Math.max(28, Math.round((width * height) / 26000)));
      particles = Array.from({ length: count }, () => ({
        x: Math.random() * width,
        y: Math.random() * height,
        vx: (Math.random() - 0.5) * config.speed,
        vy: (Math.random() - 0.5) * config.speed,
        r: Math.random() * 1.3 + 0.5,
      }));
    }

    function tick() {
      if (!running) return;
      ctx.clearRect(0, 0, width, height);
      const light = document.documentElement.dataset.theme === "light";
      const dot = light ? "rgba(31,102,224,0.5)" : "rgba(140,194,255,0.62)";
      const line = light ? "31,102,224" : "110,175,255";

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        p.x += p.vx;
        p.y += p.vy;

        if (p.x < -20) p.x = width + 20;
        if (p.x > width + 20) p.x = -20;
        if (p.y < -20) p.y = height + 20;
        if (p.y > height + 20) p.y = -20;

        const dx = p.x - pointer.x;
        const dy = p.y - pointer.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 150 && dist > 0.1) {
          p.x += (dx / dist) * 0.22;
          p.y += (dy / dist) * 0.22;
        }

        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fillStyle = dot;
        ctx.fill();

        for (let j = i + 1; j < particles.length; j++) {
          const q = particles[j];
          const d = Math.hypot(p.x - q.x, p.y - q.y);
          if (d < config.link) {
            ctx.beginPath();
            ctx.strokeStyle = `rgba(${line},${(1 - d / config.link) * 0.16})`;
            ctx.lineWidth = 0.7;
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(q.x, q.y);
            ctx.stroke();
          }
        }
      }
      raf = requestAnimationFrame(tick);
    }

    function start() {
      if (running) return;
      running = true;
      tick();
    }

    function stop() {
      running = false;
      if (raf) cancelAnimationFrame(raf);
      raf = null;
    }

    window.addEventListener("pointermove", (e) => {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
    }, { passive: true });
    window.addEventListener("pointerleave", () => {
      pointer.x = -9999;
      pointer.y = -9999;
    });
    window.addEventListener("resize", resize, { passive: true });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) stop();
      else start();
    });

    resize();
    start();
  }

  /* ---------------------------------------------------------------------
     Command palette
     --------------------------------------------------------------------- */

  const palette = $("#palette");
  const paletteInput = palette && $(".palette__input", palette);
  const paletteList = palette && $(".palette__list", palette);
  let paletteItems = [];
  let paletteActive = 0;
  let paletteOpen = false;
  let siteIndex = null;

  const icons = {
    arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    external: '<path d="M7 17 17 7M8 7h9v9"/>',
    doc: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
    terminal: '<path d="m4 17 6-6-6-6M12 19h8"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
    github: '<path d="M12 2a10 10 0 0 0-3.16 19.49c.5.09.68-.22.68-.48v-1.7c-2.78.6-3.37-1.34-3.37-1.34-.45-1.16-1.11-1.47-1.11-1.47-.91-.62.07-.6.07-.6 1 .07 1.53 1.03 1.53 1.03.9 1.53 2.36 1.09 2.94.83.09-.65.35-1.09.63-1.34-2.22-.25-4.56-1.11-4.56-4.94 0-1.09.39-1.98 1.03-2.68-.1-.25-.45-1.27.1-2.65 0 0 .84-.27 2.75 1.02a9.5 9.5 0 0 1 5 0c1.91-1.29 2.75-1.02 2.75-1.02.55 1.38.2 2.4.1 2.65.64.7 1.03 1.59 1.03 2.68 0 3.84-2.34 4.69-4.57 4.94.36.31.68.92.68 1.85v2.74c0 .27.18.58.69.48A10 10 0 0 0 12 2z"/>',
    moon: '<path d="M21 12.8A8.5 8.5 0 1 1 11.2 3a6.6 6.6 0 0 0 9.8 9.8z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    code: '<path d="m8 6-6 6 6 6M16 6l6 6-6 6"/>',
    home: '<path d="m3 10 9-7 9 7v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 21v-8h6v8"/>',
  };

  function icon(name) {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] || icons.arrow}</svg>`;
  }

  function basePaletteActions() {
    const projects = (siteData.projects || []).map((p) => ({
      group: "Work",
      label: p.name,
      hint: "↗",
      icon: "code",
      meta: [p.tagline || ""],
      run: () => openExternal(p.url),
    }));
    return [
      ...projects,
      { group: "Navigate", label: "Home", hint: "top", icon: "home", run: () => go("/") },
      { group: "Navigate", label: "Selected work", hint: "01", icon: "code", run: () => go("/#work") },
      { group: "Navigate", label: "Playground", hint: "02", icon: "terminal", run: () => go("/#playground") },
      { group: "Navigate", label: "Live from my desktop", hint: "03", icon: "terminal", run: () => go("/#now") },
      { group: "Navigate", label: "Writing", hint: "/blog", icon: "doc", run: () => go("/blog/") },
      { group: "Pages", label: "About", hint: "/about", icon: "doc", run: () => go("/about/") },
      { group: "Pages", label: "CV", hint: "/cv", icon: "doc", run: () => go("/cv/") },
      { group: "Pages", label: "Uses", hint: "/uses", icon: "doc", run: () => go("/uses/") },
      { group: "Pages", label: "Search", hint: "/search", icon: "search", run: () => go("/search/") },
      { group: "Pages", label: "Archives", hint: "/archives", icon: "doc", run: () => go("/archives/") },
      { group: "Actions", label: document.documentElement.dataset.theme === "light" ? "Switch to dark mode" : "Switch to light mode", hint: "t", icon: document.documentElement.dataset.theme === "light" ? "moon" : "sun", run: toggleTheme, keepOpen: false },
      { group: "Actions", label: "Copy email address", hint: "y", icon: "mail", run: () => copyText("EMAIL") },
      { group: "Elsewhere", label: "GitHub", hint: "↗", icon: "github", run: () => openExternal("https://github.com/do4k") },
      { group: "Elsewhere", label: "Bluesky", hint: "↗", icon: "external", run: () => openExternal("https://bsky.app/profile/danoak.dev") },
      { group: "Elsewhere", label: "LinkedIn", hint: "↗", icon: "external", run: () => openExternal("https://www.linkedin.com/in/danoak/") },
    ];
  }

  function go(url) {
    closePalette();
    window.location.href = url;
  }

  function openExternal(url) {
    closePalette();
    window.open(url, "_blank", "noopener");
  }

  async function loadSiteIndex() {
    if (siteIndex) return siteIndex;
    try {
      const res = await fetch("/index.json", { headers: { Accept: "application/json" } });
      if (!res.ok) throw new Error(String(res.status));
      siteIndex = await res.json();
    } catch (_) {
      siteIndex = { posts: [] };
    }
    return siteIndex;
  }

  function renderPalette(query = "") {
    if (!paletteList) return;
    const q = query.trim().toLowerCase();
    const actions = basePaletteActions();
    const posts = ((siteIndex && siteIndex.posts) || []).map((p) => ({
      group: "Writing",
      label: p.title,
      hint: p.date ? new Date(p.date).getFullYear() : "",
      icon: "doc",
      meta: p.tags || [],
      run: () => go(p.url),
    }));
    const all = [...actions, ...posts];
    paletteItems = q
      ? all.filter((item) => `${item.label} ${(item.meta || []).join(" ")}`.toLowerCase().includes(q))
      : all;

    if (!paletteItems.length) {
      paletteList.innerHTML = `<div class="palette__empty">No matches for “${escapeHtml(query)}”</div>`;
      return;
    }

    paletteActive = Math.min(paletteActive, paletteItems.length - 1);
    let lastGroup = "";
    paletteList.innerHTML = paletteItems
      .map((item, i) => {
        let group = "";
        if (item.group !== lastGroup) {
          group = `<div class="palette__group">${item.group}</div>`;
          lastGroup = item.group;
        }
        return `${group}<button type="button" class="palette__item" role="menuitem" data-index="${i}" data-active="${i === paletteActive}">
          ${icon(item.icon)}<span>${escapeHtml(item.label)}</span><small>${escapeHtml(item.hint || "")}</small>
        </button>`;
      })
      .join("");

    $$(".palette__item", paletteList).forEach((btn) => {
      btn.addEventListener("mousemove", () => {
        paletteActive = Number(btn.dataset.index);
        $$(".palette__item", paletteList).forEach((b) =>
          b.setAttribute("data-active", String(Number(b.dataset.index) === paletteActive))
        );
      });
      btn.addEventListener("click", () => runPaletteItem(Number(btn.dataset.index)));
    });
  }

  function runPaletteItem(index) {
    const item = paletteItems[index];
    if (!item) return;
    closePalette();
    item.run();
  }

  async function openPalette() {
    if (!palette || paletteOpen) return;
    paletteOpen = true;
    document.body.classList.add("palette-open");
    palette.showModal ? palette.showModal() : palette.setAttribute("open", "");
    paletteActive = 0;
    if (paletteInput) {
      paletteInput.value = "";
      paletteInput.focus();
    }
    renderPalette();
    await loadSiteIndex();
    if (paletteOpen) renderPalette(paletteInput ? paletteInput.value : "");
  }

  function closePalette() {
    if (!palette || !paletteOpen) return;
    paletteOpen = false;
    document.body.classList.remove("palette-open");
    if (palette.close && palette.open) palette.close();
    palette.removeAttribute("open");
  }

  if (palette) {
    $$("[data-palette-open]").forEach((btn) => btn.addEventListener("click", openPalette));
    palette.addEventListener("click", (e) => {
      if (e.target === palette) closePalette();
    });
    palette.addEventListener("cancel", (e) => {
      e.preventDefault();
      closePalette();
    });
    if (paletteInput) {
      paletteInput.addEventListener("input", () => {
        paletteActive = 0;
        renderPalette(paletteInput.value);
      });
      paletteInput.addEventListener("keydown", (e) => {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          paletteActive = Math.min(paletteActive + 1, paletteItems.length - 1);
          renderPalette(paletteInput.value);
          const active = $('.palette__item[data-active="true"]', paletteList);
          if (active) active.scrollIntoView({ block: "nearest" });
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          paletteActive = Math.max(paletteActive - 1, 0);
          renderPalette(paletteInput.value);
          const active = $('.palette__item[data-active="true"]', paletteList);
          if (active) active.scrollIntoView({ block: "nearest" });
        } else if (e.key === "Enter") {
          e.preventDefault();
          runPaletteItem(paletteActive);
        }
      });
    }
  }

  document.addEventListener("keydown", (e) => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key.toLowerCase() === "k") {
      e.preventDefault();
      paletteOpen ? closePalette() : openPalette();
      return;
    }
    if (e.key === "Escape") {
      closePalette();
      if (mobileNav && mobileNav.classList.contains("is-open")) {
        mobileNav.classList.remove("is-open");
        if (menuToggle) menuToggle.setAttribute("aria-expanded", "false");
        document.body.classList.remove("menu-open");
      }
      return;
    }
    if (!isTyping() && !paletteOpen && e.key === "?") {
      e.preventDefault();
      openPalette();
    }
  });

  /* ---------------------------------------------------------------------
     Terminal
     --------------------------------------------------------------------- */

  const terminal = $("[data-terminal]");
  if (terminal) {
    const output = $("[data-terminal-output]", terminal);
    const form = $("[data-terminal-form]", terminal);
    const input = $("input", form);
    const history = [];
    let historyIndex = -1;
    let booted = false;

    const data = siteData;

    const line = (html, cls = "") => {
      const div = document.createElement("div");
      div.className = `terminal__line ${cls}`.trim();
      div.innerHTML = html;
      output.appendChild(div);
      output.scrollTop = output.scrollHeight;
    };

    const prompt = () =>
      `<span class="prompt">dan@danoak</span><span class="dim">:</span><span class="path">~</span><span class="dim">$</span> `;

    const link = (href, text) =>
      `<a href="${href}" target="_blank" rel="noopener">${escapeHtml(text)}</a>`;

    const fmtUptime = (seconds) => {
      const s = Math.max(0, Number(seconds) || 0);
      const d = Math.floor(s / 86400);
      const h = Math.floor((s % 86400) / 3600);
      const m = Math.floor((s % 3600) / 60);
      if (d > 0) return `${d}d ${h}h`;
      if (h > 0) return `${h}h ${m}m`;
      return `${m}m`;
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

    async function fetchTelemetry() {
      const meta = document.querySelector('meta[name="telemetry-endpoint"]');
      const endpoint = (meta?.content || "").trim();
      if (endpoint) {
        let timer;
        try {
          const controller = new AbortController();
          timer = setTimeout(() => controller.abort(), 5000);
          const res = await fetch(endpoint, {
            signal: controller.signal,
            headers: { Accept: "application/json" },
            cache: "no-store",
          });
          if (res.ok) {
            const data = await res.json();
            if (data && (data.reportedAt || data.distro || data.editor || data.gw2)) {
              return { data, snapshot: false };
            }
          }
        } catch (_) {
          /* fall through to the build snapshot */
        } finally {
          clearTimeout(timer);
        }
      }
      const node = document.getElementById("now-snapshot");
      if (node) {
        try {
          return { data: JSON.parse(node.textContent), snapshot: true };
        } catch (_) {}
      }
      return null;
    }

    const commands = {
      help() {
        line(`<span class="dim">available commands</span>`);
        line(`  <span class="ok">whoami</span>      who is this guy`);
        line(`  <span class="ok">projects</span>    selected work`);
        line(`  <span class="ok">stack</span>       things I build with`);
        line(`  <span class="ok">now</span>         what I'm doing right now`);
        line(`  <span class="ok">telemetry</span>   live desktop and Guild Wars 2 stats`);
        line(`  <span class="ok">writing</span>     latest posts`);
        line(`  <span class="ok">cv</span>          open my CV`);
        line(`  <span class="ok">contact</span>     say hello`);
        line(`  <span class="ok">theme</span>       [light|dark]`);
        line(`  <span class="ok">clear</span>       tidy up`);
        line(`  <span class="dim">…or press <b>⌘K</b> / <b>Ctrl K</b> for the palette</span>`);
      },
      whoami() {
        line(`Dan Oak, senior backend software engineer at Just Eat Takeaway.`);
        line(`<span class="dim">C# by trade. Rust by night. Go for the terminal.</span>`);
        line(`I care about systems that are easy to reason about, and software that outlives the hype.`);
      },
      projects() {
        (data.projects || []).slice(0, 6).forEach((p) => {
          const tagline = p.tagline ? ` <span class="dim">· ${escapeHtml(p.tagline)}</span>` : "";
          line(`<span class="ok">${escapeHtml(p.name)}</span>${tagline}`);
          if (p.url) line(`  ${link(p.url, p.url.replace("https://github.com/", "github.com/"))}`);
        });
      },
      stack() {
        (data.tech || []).slice(0, 6).forEach((group) => {
          line(`<span class="path">${escapeHtml(group.name)}</span> <span class="dim">${escapeHtml((group.items || []).join(" · "))}</span>`);
        });
      },
      now() {
        line(`<span class="dim">building</span>  ${escapeHtml(data.now?.project || "Open G Hub")}`);
        line(`<span class="dim">editor</span>    ${escapeHtml(data.now?.editor || "OpenCode")}`);
        line(`<span class="dim">os</span>        ${escapeHtml(data.now?.distro || "CachyOS Linux")}`);
        line(`<span class="dim">playing</span>   ${escapeHtml(data.now?.game || "Guild Wars 2")}`);
        line(`<span class="dim">source</span>    <a href="/#now">live telemetry →</a>`);
      },
      async telemetry() {
        line(`<span class="dim">fetching telemetry…</span>`);
        const result = await fetchTelemetry();
        if (!result) {
          line(`<span class="err">telemetry unavailable</span>`);
          return;
        }
        const d = result.data || {};
        const gw2 = d.gw2 && typeof d.gw2 === "object" ? d.gw2 : null;
        if (!d.reportedAt && !d.distro && !d.editor && !gw2 && !d.lastPlayedSong && !d.recentGame) {
          line(`<span class="warn">no report yet</span> <span class="dim">· the reporter has not posted a snapshot</span>`);
          return;
        }

        line(`<span class="path">desktop</span> <span class="dim">${escapeHtml(d.host || "desktop")}</span>`);
        line(`  <span class="dim">os</span>        ${escapeHtml(d.distro || "unknown")}${d.desktop ? ` <span class="dim">· ${escapeHtml(d.desktop)}</span>` : ""}`);
        if (d.uptimeSeconds) line(`  <span class="dim">uptime</span>    ${fmtUptime(d.uptimeSeconds)}`);
        line(`  <span class="dim">editor</span>    ${escapeHtml(d.editor || "unknown")}${d.project ? ` <span class="dim">· ${escapeHtml(d.project)}</span>` : ""}`);
        if (d.nowPlaying?.title) {
          line(`  <span class="dim">playing</span>   ${escapeHtml(d.nowPlaying.title)} <span class="dim">· ${escapeHtml(d.nowPlaying.artist || d.nowPlaying.source || "now playing")}</span>`);
        }
        const sameSong =
          d.nowPlaying?.title &&
          d.lastPlayedSong?.title === d.nowPlaying.title &&
          (d.lastPlayedSong?.artist || "") === (d.nowPlaying.artist || "");
        if (d.lastPlayedSong?.title && !sameSong) {
          const bits = [d.lastPlayedSong.artist, d.lastPlayedSong.source].filter(Boolean).join(" · ");
          line(`  <span class="dim">last song</span> ${escapeHtml(d.lastPlayedSong.title)} <span class="dim">· ${escapeHtml(bits || "unknown")}</span>`);
        }
        if (d.recentGame?.name) {
          line(`  <span class="dim">last game</span> ${escapeHtml(d.recentGame.name)} <span class="dim">· ${escapeHtml(d.recentGame.source || "Steam")}</span>`);
        }
        if (gw2 && (gw2.account || gw2.world)) {
          const bits = [
            gw2.world,
            gw2.playtimeSeconds ? fmtUptime(gw2.playtimeSeconds) : "",
            typeof gw2.legendaryItems === "number" ? `${gw2.legendaryItems} legendary` : "",
            typeof gw2.fractalLevel === "number" ? `fractal ${gw2.fractalLevel}` : "",
            typeof gw2.masteryPoints === "number" ? `${gw2.masteryPoints} mastery points` : "",
          ].filter(Boolean);
          line(`  <span class="dim">gw2</span>       ${escapeHtml(bits.join(" · "))}`);
        }
        if (d.nas?.host) {
          const load = Number(d.nas.load1 || 0).toFixed(2);
          const temp = Number(d.nas.temperatureC || 0).toFixed(1);
          line(`  <span class="dim">nas</span>       ${escapeHtml(d.nas.host)} <span class="dim">· ${fmtUptime(d.nas.uptimeSeconds)} · load ${load} · ${temp}°C</span>`);
        }
        if (d.immich?.photos) {
          const last = d.immich.lastUploadAt ? ` · last upload ${ago(d.immich.lastUploadAt)}` : "";
          line(`  <span class="dim">immich</span>    ${Number(d.immich.photos).toLocaleString("en-GB")} photos · ${Number(d.immich.videos || 0).toLocaleString("en-GB")} videos · ${fmtBytes(d.immich.usageBytes)}${last}`);
        }
        const source = result.snapshot ? "cached snapshot" : "live";
        const stamp = d.reportedAt ? ago(d.reportedAt) : "unknown";
        line(`  <span class="dim">source</span>    ${source} <span class="dim">· ${escapeHtml(stamp)} ·</span> <a href="/#now">open the panel →</a>`);
      },
      writing() {
        (data.posts || []).slice(0, 3).forEach((p) => {
          line(`<span class="path">${escapeHtml(p.title)}</span>`);
          line(`  <a href="${p.url}">${p.url}</a>`);
        });
      },
      contact() {
        line(`email    <a href="mailto:${data.email}">${escapeHtml(data.email || "hello@danoak.dev")}</a>`);
        line(`github   <a href="${data.github}" target="_blank" rel="noopener">${escapeHtml((data.github || "").replace("https://", ""))}</a>`);
        line(`bluesky  <a href="${data.bluesky}" target="_blank" rel="noopener">${escapeHtml((data.bluesky || "").replace("https://", ""))}</a>`);
      },
      cv() {
        line(`<span class="ok">opening</span> /cv/…`);
        window.location.href = "/cv/";
      },
      theme(arg) {
        if (arg === "light" || arg === "dark") {
          applyTheme(arg);
          line(`<span class="ok">theme → ${arg}</span>`);
        } else {
          toggleTheme();
          line(`<span class="ok">theme → ${document.documentElement.dataset.theme}</span>`);
        }
      },
      clear() {
        output.innerHTML = "";
      },
      ls() {
        line(`<span class="path">blog/</span>  <span class="path">about/</span>  <span class="path">uses/</span>  <span class="path">projects/</span>  <span class="path">resume.pdf</span>  <span class="dim">…just kidding, no PDFs</span>`);
      },
      sudo() {
        line(`<span class="err">dan is not in the sudoers file. This incident has been reported.</span>`);
        line(`<span class="dim">…to absolutely nobody. It's a static site.</span>`);
      },
      coffee() {
        line(`<span class="warn">418 I'm a teapot.</span> <span class="dim">Coffee is a build dependency, not a runtime one.</span>`);
      },
      open(arg) {
        const q = (arg || "").toLowerCase();
        const project = (data.projects || []).find((p) => p.name.toLowerCase().includes(q));
        if (project && project.url) {
          line(`<span class="ok">opening</span> ${escapeHtml(project.name)}…`);
          window.open(project.url, "_blank", "noopener");
        } else {
          line(`<span class="warn">usage:</span> open &lt;project&gt; <span class="dim">, e.g. "open acorn"</span>`);
        }
      },
      exit() {
        line(`<span class="dim">There is no exit. Only ⌘K.</span>`);
      },
    };

    function suggest(cmd) {
      const names = Object.keys(commands);
      const near = names.filter((n) => n.startsWith(cmd[0]) || n.includes(cmd.slice(0, 2)));
      return near.length ? ` <span class="dim">did you mean <span class="ok">${escapeHtml(near[0])}</span>?</span>` : "";
    }

    async function run(raw) {
      const value = raw.trim();
      line(`${prompt()}${escapeHtml(value)}`);
      if (!value) return;
      history.push(value);
      historyIndex = history.length;
      const [cmd, ...rest] = value.split(/\s+/);
      const fn = commands[cmd.toLowerCase()];
      if (fn) {
        try {
          await fn(rest.join(" ").toLowerCase());
        } catch (error) {
          line(`<span class="err">command failed:</span> ${escapeHtml(error?.message || error)}`);
        }
      } else {
        line(`<span class="err">command not found:</span> ${escapeHtml(cmd)}${suggest(cmd.toLowerCase())}`);
      }
    }

    form.addEventListener("submit", (e) => {
      e.preventDefault();
      run(input.value);
      input.value = "";
    });

    input.addEventListener("keydown", (e) => {
      if (e.key === "ArrowUp") {
        e.preventDefault();
        if (!history.length) return;
        historyIndex = Math.max(0, historyIndex - 1);
        input.value = history[historyIndex] || "";
        input.setSelectionRange(input.value.length, input.value.length);
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        historyIndex = Math.min(history.length, historyIndex + 1);
        input.value = history[historyIndex] || "";
      }
    });

    $$("[data-cmd]", terminal).forEach((btn) =>
      btn.addEventListener("click", () => {
        run(btn.dataset.cmd);
        input.value = "";
        input.focus();
      })
    );

    const boot = [
      `<span class="dim">oakOS 4.1.0, interactive shell</span>`,
      `<span class="dim">Last login: ${new Date().toUTCString().slice(0, 22)} from the internet</span>`,
      ``,
      `<span class="dim">──────────────────────────────────────────</span>`,
      `<span class="ok">dan</span><span class="dim">@</span><span class="path">danoak</span>`,
      `<span class="dim">os      </span> CachyOS Linux`,
      `<span class="dim">editor  </span> OpenCode`,
      `<span class="dim">now     </span> Open G Hub <span class="dim">(Rust)</span>`,
      `<span class="dim">stack   </span> C# · Rust · Go`,
      `<span class="dim">──────────────────────────────────────────</span>`,
      ``,
      `Type <span class="ok">help</span> to get started. <span class="dim">(Yes, it actually works.)</span>`,
    ];

    function bootTerminal() {
      if (booted) return;
      booted = true;
      if (reduceMotion) {
        boot.forEach((l) => line(l));
        return;
      }
      boot.forEach((l, i) => {
        setTimeout(() => line(l), i * 130);
      });
    }

    if ("IntersectionObserver" in window) {
      const tio = new IntersectionObserver(
        (entries) => {
          if (entries.some((en) => en.isIntersecting)) {
            bootTerminal();
            tio.disconnect();
          }
        },
        { threshold: 0.3 }
      );
      tio.observe(terminal);
    } else {
      bootTerminal();
    }

    setTimeout(() => {
      if (!booted) bootTerminal();
    }, 1800);

    terminal.addEventListener("click", (e) => {
      if (e.target.closest("a")) return;
      const selection = window.getSelection();
      if (selection && selection.toString().length > 0) return;
      input.focus();
    });
  }

  /* ---------------------------------------------------------------------
     Copy code blocks
     --------------------------------------------------------------------- */

  $$(".prose .highlight").forEach((block) => {
    const code = block.querySelector("pre code");
    if (!code) return;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "code-copy";
    button.textContent = "copy";
    button.setAttribute("aria-label", "Copy code to clipboard");
    button.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(code.innerText);
        button.textContent = "copied";
        setTimeout(() => {
          button.textContent = "copy";
        }, 1600);
      } catch (_) {
        button.textContent = "failed";
      }
    });
    block.appendChild(button);
  });

  /* ---------------------------------------------------------------------
     Copy buttons
     --------------------------------------------------------------------- */

  const email = $('meta[name="oak-email"]')?.content || "hello@danoak.dev";

  async function copyText(value) {
    const text = value === "EMAIL" ? email : value;
    try {
      await navigator.clipboard.writeText(text);
      toast(`Copied ${text}`);
    } catch (_) {
      toast(text);
    }
  }

  $$("[data-copy]").forEach((btn) =>
    btn.addEventListener("click", () => copyText(btn.dataset.copy || email))
  );

  $$("[data-print]").forEach((btn) =>
    btn.addEventListener("click", () => window.print())
  );

  let toastTimer = null;
  function toast(message) {
    let el = $(".oak-toast");
    if (!el) {
      el = document.createElement("div");
      el.className = "oak-toast";
      el.setAttribute("role", "status");
      el.style.cssText =
        "position:fixed;left:50%;bottom:28px;transform:translate(-50%,12px);z-index:400;padding:.6rem 1rem;border:1px solid var(--line-strong);border-radius:9px;background:var(--surface-solid);color:var(--text);font-family:var(--font-mono);font-size:.72rem;opacity:0;transition:opacity .2s,transform .2s;box-shadow:0 20px 50px -20px #000";
      document.body.appendChild(el);
    }
    el.textContent = message;
    requestAnimationFrame(() => {
      el.style.opacity = "1";
      el.style.transform = "translate(-50%,0)";
    });
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.style.opacity = "0";
      el.style.transform = "translate(-50%,12px)";
    }, 1800);
  }

  /* ---------------------------------------------------------------------
     Blog tag filter
     --------------------------------------------------------------------- */

  const filterBar = $("[data-blog-filters]");
  if (filterBar) {
    const cards = $$(".posts-grid .post-card");
    const count = $("[data-blog-count]");
    filterBar.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-filter]");
      if (!btn) return;
      const tag = btn.dataset.filter;
      $$("[data-filter]", filterBar).forEach((b) =>
        b.setAttribute("aria-pressed", String(b === btn))
      );
      let shown = 0;
      cards.forEach((card) => {
        const tags = (card.dataset.tags || "").split("|").map((t) => t.toLowerCase());
        const match = tag === "all" || tags.includes(tag.toLowerCase());
        card.hidden = !match;
        if (match) shown++;
      });
      if (count) count.textContent = `${shown} post${shown === 1 ? "" : "s"}`;
    });
  }

  /* ---------------------------------------------------------------------
     Search page
     --------------------------------------------------------------------- */

  const searchPage = $("[data-search-page]");
  if (searchPage) {
    const form = $(".search-form", searchPage);
    const input = $("input[name=keyword]", searchPage);
    const results = $(".search-results", searchPage);
    let index = null;

    const load = async () => {
      if (index) return index;
      const url = form?.dataset.json;
      if (!url) return [];
      try {
        const res = await fetch(url);
        index = await res.json();
      } catch (_) {
        index = [];
      }
      return index;
    };

    const score = (post, q) => {
      const title = post.title.toLowerCase();
      const content = (post.content || "").toLowerCase();
      const tags = (post.tags || []).join(" ").toLowerCase();
      let s = 0;
      if (title.includes(q)) s += 20;
      if (tags.includes(q)) s += 8;
      if (content.includes(q)) s += 3;
      if (title.startsWith(q)) s += 10;
      return s;
    };

    const render = (items, q) => {
      if (!q) {
        results.innerHTML = `<div class="search-empty">Start typing to search ${index ? index.length : ""} posts…</div>`;
        return;
      }
      if (!items.length) {
        results.innerHTML = `<div class="search-empty">No posts found for “${escapeHtml(q)}”.</div>`;
        return;
      }
      results.innerHTML = items
        .slice(0, 20)
        .map((p) => {
          const excerpt = makeExcerpt(p.content || "", q);
          return `<a class="search-result" href="${p.permalink}">
            <h3>${highlight(p.title, q)}</h3>
            <p>${excerpt}</p>
          </a>`;
        })
        .join("");
    };

    const update = async () => {
      const q = input.value.trim().toLowerCase();
      const posts = await load();
      if (!q) return render([], "");
      const found = posts
        .map((p) => ({ ...p, _score: score(p, q) }))
        .filter((p) => p._score > 0)
        .sort((a, b) => b._score - a._score);
      render(found, q);
    };

    form?.addEventListener("submit", (e) => {
      e.preventDefault();
      update();
      const url = new URL(window.location);
      if (input.value.trim()) url.searchParams.set("q", input.value.trim());
      else url.searchParams.delete("q");
      history.replaceState(null, "", url);
    });
    input?.addEventListener("input", () => {
      clearTimeout(input._t);
      input._t = setTimeout(update, 140);
    });

    const initial = new URLSearchParams(window.location.search).get("q");
    if (initial && input) {
      input.value = initial;
    }
    update();
  }

  function makeExcerpt(text, q) {
    const idx = text.toLowerCase().indexOf(q);
    if (idx < 0) return escapeHtml(text.slice(0, 160)) + "…";
    const start = Math.max(0, idx - 70);
    const end = Math.min(text.length, idx + q.length + 90);
    return `${start > 0 ? "…" : ""}${highlight(text.slice(start, end), q)}${end < text.length ? "…" : ""}`;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function highlight(text, q) {
    const safe = escapeHtml(text);
    const needle = escapeHtml(q);
    if (!needle) return safe;
    const re = new RegExp(`(${needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "ig");
    return safe.replace(re, "<mark>$1</mark>");
  }

  /* ---------------------------------------------------------------------
     Konami
     --------------------------------------------------------------------- */

  const seq = ["ArrowUp", "ArrowUp", "ArrowDown", "ArrowDown", "ArrowLeft", "ArrowRight", "ArrowLeft", "ArrowRight", "b", "a"];
  let pos = 0;
  document.addEventListener("keydown", (e) => {
    if (isTyping()) return;
    if (e.key === seq[pos] || e.key.toLowerCase() === seq[pos]) {
      pos++;
      if (pos === seq.length) {
        pos = 0;
        document.body.classList.add("cheat");
        toast("🕹️ cheat mode, enjoy the hue shift");
        setTimeout(() => document.body.classList.remove("cheat"), 5000);
      }
    } else {
      pos = 0;
    }
  });

  /* expose for telemetry module */
  window.Oak = { toast, escapeHtml };
})();
