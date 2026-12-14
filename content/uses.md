---
title: "Uses"
description: "The hardware, software and tools I use every day, plus how the live telemetry on this site works."
---

A snapshot of the tools I actually reach for. Not a wishlist, and not sponsored, just what's installed.

## Hardware

- A custom desktop running **CachyOS**, with a Logitech **G Pro Wireless** (and a Superlight for testing).
- **Logitech Litra Glow / Beam** key lights, controlled by Open G Hub rather than G HUB.
- A **Corsair iCUE LINK** setup, which is why I keep an eye on OpenLinkHub.
- A cheap **FocalTech FT9201** fingerprint reader (2808:93a9), now driven by OpenFingerReader.
- A **Kubuntu** machine used for fingerprint-driver testing and general Linux breakage.

## Operating system

**CachyOS** (Arch-based) with **KDE Plasma** on Wayland for daily use. Kubuntu when I need to test the fingerprint stack against a more conservative distro. I've spent enough time in `/etc` that it feels like home.

## Editor & terminal

**OpenCode** is my main development environment now: the agent loop, the terminal integration, and the ability to point it at a real codebase. I still use **Rider** for heavy C# work and **Cursor** when a task suits it. On the command line: `git`, `gh`, `rg`, `fd`, `jq`, and a terminal multiplexer.

## Languages & frameworks

C# and .NET for production work. **Rust** for anything that touches hardware or needs to be small and predictable. **Go** for CLIs and TUIs. **TypeScript** when the browser is involved. Hugo for this site, because a static blog should stay static.

## Infrastructure

Cloudflare Pages, Workers, KV and R2. Docker and Caddy for self-hosted things. PostgreSQL and SQLite by default; DynamoDB when the access pattern is right. GitHub Actions for CI, OpenTelemetry and .NET Aspire when I need to see what a distributed system is doing.

## AI tooling

OpenCode, Claude Code, Gemini and GitHub Copilot, depending on the task. MCP servers for giving agents access to real tools rather than guessing. I'm most interested in **spec-driven development**: making the intent explicit enough that the generated code is boring and reviewable.

## This site {#site}

A hand-written [Hugo](https://gohugo.io/) theme called **Oak**, deployed on Cloudflare Pages. No JavaScript framework, no analytics, no cookies, no CDN fonts. The two typefaces are self-hosted. The interactive bits (terminal, command palette, constellation background) are vanilla JS and respect `prefers-reduced-motion`.

## Telemetry {#telemetry}

The "live from my desktop" panel is real. A small dependency-free Python reporter runs as a systemd user timer, collects a deliberately narrow snapshot, and posts it to a Cloudflare Pages Function. The function validates a bearer token and writes the payload to KV. The site reads it back through a cached, read-only endpoint.

**What it sends:** distro, kernel, desktop environment, uptime, editor, current project and language, optionally the currently playing track, the last played song, the latest Steam game, Steam library stats (installed games, library size, recent games), a small Guild Wars 2 summary (account name, world, playtime, WvW rank, fractal level, mastery points, legendary items, characters and gold), NAS hardware stats (uptime, load, memory, temperature) and Immich totals (photos, videos, storage, last upload).

**What it never sends:** IP addresses, hostnames, window titles, shell history, files, or anything identifying other people. The Guild Wars 2 API key, NAS SSH key and Immich API key stay on the desktop and are never sent to the site. The reporter token is a Cloudflare secret, not a value in the repository.

The whole pipeline (reporter, function and mock server) lives in the [`telemetry/`](https://github.com/do4k/website/tree/main/telemetry) directory of the site repository.
