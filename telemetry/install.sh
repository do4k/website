#!/usr/bin/env bash
# Install the oak telemetry reporter as a systemd user timer.
set -euo pipefail

BIN_DIR="${BIN_DIR:-$HOME/.local/bin}"
CONFIG_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/oak-telemetry"
UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [[ "${1:-}" == "--uninstall" ]]; then
  systemctl --user disable --now oak-telemetry.timer 2>/dev/null || true
  rm -f "$UNIT_DIR/oak-telemetry.service" "$UNIT_DIR/oak-telemetry.timer"
  rm -f "$BIN_DIR/oak-telemetry"
  systemctl --user daemon-reload 2>/dev/null || true
  echo "Removed the reporter. Your config in $CONFIG_DIR was left alone."
  exit 0
fi

mkdir -p "$BIN_DIR" "$CONFIG_DIR" "$UNIT_DIR"
install -m 0755 "$HERE/report.py" "$BIN_DIR/oak-telemetry"

if [[ ! -f "$CONFIG_DIR/config.json" ]]; then
  cp "$HERE/config.example.json" "$CONFIG_DIR/config.json"
  chmod 0600 "$CONFIG_DIR/config.json"
  echo "Created $CONFIG_DIR/config.json"
fi

install -m 0644 "$HERE/oak-telemetry.service" "$UNIT_DIR/oak-telemetry.service"
install -m 0644 "$HERE/oak-telemetry.timer" "$UNIT_DIR/oak-telemetry.timer"

systemctl --user daemon-reload
systemctl --user enable oak-telemetry.timer
systemctl --user restart oak-telemetry.timer

cat <<EOF

Installed. Two things left:

  1. Put the real token in $CONFIG_DIR/config.json
     (or in $CONFIG_DIR/env as OAK_TELEMETRY_TOKEN=...).
  2. Test it:

       $BIN_DIR/oak-telemetry --once --verbose

Check the timer with:

       systemctl --user list-timers oak-telemetry.timer
       journalctl --user -u oak-telemetry.service -n 20
EOF
