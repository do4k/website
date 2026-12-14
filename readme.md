# danoak.dev

Source for my personal site and blog: [danoak.dev](https://danoak.dev).

- **Hugo** with a hand-written theme (`themes/oak`), no JS framework and no analytics.
- Portfolio home page with an interactive terminal, command palette and a live "what I'm doing" panel.
- Statically generated blog, search, archives and feeds.
- Cloudflare Pages + a tiny Pages Function telemetry API backed by KV.
- A dependency-free Python reporter that sends a narrow desktop snapshot on a systemd timer.

## Local development

Hugo **0.161.1** (extended) is required. The helper script downloads the pinned binary:

```sh
./bin/build.sh
# or
hugo server
```

Run the mock telemetry API in another terminal to exercise the live panel:

```sh
python3 telemetry/devserver.py
HUGO_PARAMS_TELEMETRY_ENDPOINT=http://127.0.0.1:8788/api/now hugo server
```

## Structure

```
config/_default/     Hugo configuration
content/             Blog posts, About, Uses, CV
data/                Projects, stack, timeline, CV, telemetry fallback
functions/api/       Cloudflare Pages Functions: /api/now and /api/report
themes/oak/          Custom theme: layouts, CSS, vanilla JS
telemetry/           Reporter, systemd units, mock server, setup docs
```

## Telemetry

The live panel is real. See [`telemetry/README.md`](telemetry/README.md) for the architecture, Cloudflare setup, privacy boundaries and reporter installation.
