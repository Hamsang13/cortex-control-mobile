#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
if (( EUID != 0 )); then echo "Run with sudo." >&2; exit 1; fi
command -v apt-get >/dev/null
systemctl show-environment >/dev/null
if systemctl cat qc-desk.service >/dev/null 2>&1; then
    echo "Existing Pi installation detected. Use its update procedure." >&2
    exit 1
fi
apt-get update
apt-get install -y python3-venv libhidapi-hidraw0 udev
app=/opt/cortex-remote
account=cortex-remote-linux
getent passwd "$account" >/dev/null || useradd --system --user-group --no-create-home --shell /usr/sbin/nologin "$account"
install -d "$app"
python3 -m venv "$app/venv"
"$app/venv/bin/pip" install pyquadcortex==0.40.0 hid==1.0.9 protobuf==7.36.2
"$app/venv/bin/python" -c 'import hid, pyquadcortex'
install -m 0644 server.py editor.py demo.py device_settings.py pi_settings.py io_settings.py plugin_sync.py plugin-names.json utilities.py pitch.py index.html app.js "$app/"
config=/etc/cortex-remote-linux.env
if [[ ! -f $config ]]; then
    (umask 077; python3 -c 'import secrets; print("QC_WEB_KEY="+secrets.token_urlsafe(24))' > "$config")
fi
echo 'SUBSYSTEM=="hidraw", ATTRS{idVendor}=="152a", ATTRS{idProduct}=="880a", GROUP="cortex-remote-linux", MODE="0660"' >/etc/udev/rules.d/75-cortex-remote-linux.rules
udevadm control --reload-rules
udevadm trigger --subsystem-match=hidraw --action=add
cat >/etc/systemd/system/cortex-remote-linux.service <<'UNIT'
[Unit]
Description=Cortex Remote Linux server
After=network.target
[Service]
User=cortex-remote-linux
SupplementaryGroups=audio
EnvironmentFile=/etc/cortex-remote-linux.env
StateDirectory=cortex-remote-linux
WorkingDirectory=/var/lib/cortex-remote-linux
Environment=QC_DATA_DIR=/var/lib/cortex-remote-linux
ExecStart=/opt/cortex-remote/venv/bin/python /opt/cortex-remote/server.py
NoNewPrivileges=true
Restart=on-failure
RestartSec=3
[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable cortex-remote-linux.service
systemctl restart cortex-remote-linux.service
python3 - <<'PY'
import time, urllib.request
for attempt in range(20):
    try:
        with urllib.request.urlopen("http://127.0.0.1:8765/",timeout=1) as response:
            response.read(1)
        break
    except OSError:
        time.sleep(.5)
else:
    raise SystemExit("Check journalctl -u cortex-remote-linux")
PY
systemctl is-active --quiet cortex-remote-linux
echo "LAN addresses: $(hostname -I)"
echo "Open http://<LAN-IP>:8765/#<key>. Read the key with sudo cat $config"
