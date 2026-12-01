"""Local privileged NetworkManager helper. Only the configured app UID may issue requests."""
import hashlib
import re
import secrets
import json
import os
from pathlib import Path
import pwd
import socket
import struct
import subprocess
import sys
import time
import uuid

AP = "QC-Pedalboard"
STA = "crshare0"
UPLINK = "cortex-sharing-uplink"
CHANNEL_AP = "cortex-sharing-ap"
PROFILES = Path("/etc/NetworkManager/system-connections")
SAVED = Path("/var/lib/cortex-network/preferred")
PENDING = SAVED.with_name("transition")
LAST_AP = SAVED.with_name("ap-uuid")
SOCKET = Path("/run/cortex-network/control.sock")
SHARED = SOCKET.with_name("sharing")


def nm(*args):
    return subprocess.run(["/usr/bin/nmcli", "--wait", "20", *args], check=True,
                          capture_output=True, text=True, timeout=25).stdout.rstrip("\n")


def profile(ssid, password):
    slot = UPLINK
    if not isinstance(ssid, str) or not ssid.isprintable() or not 1 <= len(ssid.encode()) <= 32:
        raise ValueError("Invalid SSID")
    if not isinstance(password, str) or not password.isascii() or not password.isprintable() or not 8 <= len(password) <= 63:
        raise ValueError("Expected an 8–63 character WPA2 password")
    # Encode the SSID as NetworkManager's byte list. No user text becomes keyfile syntax.
    octets = "".join(f"{byte};" for byte in ssid.encode())
    key = hashlib.pbkdf2_hmac("sha1", password.encode(), ssid.encode(), 4096, 32).hex()
    path = PROFILES / (slot + ".nmconnection")
    tmp = path.with_suffix(".tmp")
    tmp.write_text(f"""[connection]
id={slot}
uuid={uuid.uuid5(uuid.NAMESPACE_DNS, slot)}
type=wifi
interface-name={STA}
autoconnect=false
[wifi]
mode=infrastructure
ssid={octets}
[wifi-security]
key-mgmt=wpa-psk
psk={key}
[ipv4]
method=auto
[ipv6]
method=auto
""")
    tmp.replace(path)
    nm("connection", "load", str(path))


def iw(*args):
    return subprocess.run(["/usr/sbin/iw", *args], check=True, capture_output=True,
                          text=True, timeout=15).stdout


class Network:
    def __init__(self):
        self.phase = "recovering" if PENDING.exists() or Path("/sys/class/net", STA).exists() else "idle"
        boot = Path("/usr/local/lib/qc-desk/hotspot.sh")
        self.can_reset = boot.exists() and "reset-request" in boot.read_text()
        self.reset_token = None
        self.target = ""
        self.error = ""
        self.deadline = 0
        # Older helpers could leave wlan0 connected as a station after an upgrade.
        self.check_legacy = True

    def radio(self):
        if not Path("/sys/class/net", STA).exists():
            phy = Path("/sys/class/net/wlan0/phy80211").resolve(strict=True).name
            iw("phy", phy, "interface", "add", STA, "type", "managed")
            subprocess.run(["/usr/sbin/ip", "link", "set", STA, "up"], check=True, timeout=5)

    def scan(self):
        self.radio()
        listing = nm("-e", "no", "-t", "-f", "CHAN,SSID", "device", "wifi", "list",
                     "ifname", STA, "--rescan", "yes")
        channels = {}
        for row in listing.splitlines():
            channel, _, name = row.partition(":")
            if channel.isdigit() and 1 <= int(channel) <= 14 and name:
                channels.setdefault(name, channel)
        return channels

    def restore(self):
        SHARED.unlink(missing_ok=True)
        active = nm("-g", "GENERAL.CONNECTION", "device", "show", "wlan0")
        if active == CHANNEL_AP or active.startswith("cortex-phone-") or active in ("", "--"):
            if LAST_AP.exists():
                nm("con", "up", "uuid", LAST_AP.read_text().strip(), "ifname", "wlan0")
            else:
                nm("con", "up", "id", AP, "ifname", "wlan0")
        if Path("/sys/class/net", STA).exists():
            iw("dev", STA, "del")
        profiles = nm("-g", "NAME", "con", "show").splitlines()
        for name in (UPLINK, CHANNEL_AP):
            if name in profiles:
                nm("con", "delete", "id", name)
        PENDING.unlink(missing_ok=True)
        self.phase, self.target = "idle", ""

    def forget_external(self):
        for name in nm("-g", "NAME", "con", "show").splitlines():
            if re.fullmatch(r"cortex-phone-(?:a|b|[0-9]+)", name):
                nm("con", "delete", "id", name)
        for path in (SAVED, SAVED.with_name("auto-wifi")):
            path.unlink(missing_ok=True)
        if Path("/sys/class/net", STA).exists():
            iw("dev", STA, "del")
        if UPLINK in nm("-g", "NAME", "con", "show").splitlines():
            nm("con", "delete", "id", UPLINK)
        SHARED.unlink(missing_ok=True)
        self.phase, self.target, self.error = "idle", "", ""
        # Keep the serving AP on its current channel while clients are attached.

    def tick(self):
        if time.monotonic() < self.deadline:
            return
        self.deadline = time.monotonic() + 3
        if self.phase == "resetting":
            subprocess.run(["systemctl", "reboot", "--no-block"], check=True)
            return
        if self.check_legacy:
            if nm("-g", "GENERAL.CONNECTION", "device", "show", "wlan0").startswith("cortex-phone-"):
                self.phase = "recovering"
            self.check_legacy = False
        if self.phase == "recovering":
            self.restore()
        elif self.phase == "scheduled":
            self.phase = "recovering"  # Every failed step must restore the original AP.
            channel = self.scan().get(self.target)
            if not channel:
                self.error = "unavailable"
                return
            original = LAST_AP.read_text().strip()
            current = iw("dev", "wlan0", "info")
            if not re.search(r"\bchannel " + channel + r"\s", current):
                if CHANNEL_AP in nm("-g","NAME","con","show").splitlines():
                    nm("con","up","uuid",original,"ifname","wlan0")
                    nm("con","delete","id",CHANNEL_AP)
                nm("con", "clone", "--temporary", "uuid", original, CHANNEL_AP)
                nm("con", "mod", "--temporary", CHANNEL_AP, "connection.autoconnect", "no",
                   "wifi.band", "bg", "wifi.channel", channel)
                nm("con", "up", "id", CHANNEL_AP, "ifname", "wlan0")
            nm("con", "mod", "--temporary", UPLINK, "wifi.band", "bg", "wifi.channel", channel)
            nm("con", "up", "id", UPLINK, "ifname", STA)
            SHARED.touch()
            self.phase = "connected"
        elif self.phase == "connected":
            if nm("-g", "GENERAL.CONNECTION", "dev", "show", STA) != UPLINK:
                self.phase, self.error = "recovering", "lost"

    def status(self):
        return dict(version=5, canReset=self.can_reset, phase=self.phase, ssid=self.target, errorCode=self.error,
                    host=socket.gethostname()+".local")

    def request(self, data):
        action = data.get("action")
        if action == "status":
            return self.status()
        if action in ("forget-external","prepare-full","reset-full","reset-network"):
            if not self.can_reset or self.phase not in ("idle","connected"):
                raise ValueError("Network is busy")
            if action == "forget-external":
                self.forget_external()
                return self.status()
            if action == "prepare-full":
                token = secrets.token_urlsafe(24)
                self.reset_token = (token, time.monotonic()+120)
                return dict(token=token)
            if action == "reset-full":
                pending, self.reset_token = self.reset_token, None
                if not pending or time.monotonic()>pending[1] or pending[0]!=data.get("token"):
                    raise ValueError("Confirm reset again")
            SAVED.with_name("reset-request").write_text("full" if action=="reset-full" else "network")
            self.phase, self.deadline = "resetting", time.monotonic()+2
            return self.status()
        if action == "scan" and self.phase == "idle":
            return dict(ssids=list(self.scan()))
        if action == "share" and self.phase == "idle":
            current = nm("-g", "GENERAL.CON-UUID", "device", "show", "wlan0")
            if nm("-g", "802-11-wireless.mode", "con", "show", "uuid", current) != "ap":
                raise ValueError("Hotspot required")
            if nm("-g","GENERAL.CONNECTION","dev","show","wlan0") != CHANNEL_AP:
                LAST_AP.write_text(str(uuid.UUID(current)))
            PENDING.touch()
            self.phase = "recovering"
            profile(data.get("ssid"), data.get("password"))
            self.target, self.error = data["ssid"], ""
            self.phase, self.deadline = "scheduled", time.monotonic() + 2
            return self.status()
        if action == "stop-sharing":
            self.phase, self.deadline, self.error = "recovering", 0, ""
            return self.status()
        raise ValueError("Unsupported action or invalid transition")


def serve(account):
    os.umask(0o077)
    user = pwd.getpwnam(account)
    network = Network()
    SOCKET.unlink(missing_ok=True)
    with socket.socket(socket.AF_UNIX) as listener:
        listener.bind(str(SOCKET))
        os.chown(SOCKET, 0, user.pw_gid)
        SOCKET.chmod(0o660)
        listener.listen(4)
        listener.settimeout(1)
        while True:
            try:
                network.tick()
            except (OSError, subprocess.SubprocessError):
                if network.phase in ("recovering", "connected"):
                    network.error = network.error or "failed"
                    network.phase = "recovering"
                print("Network transition failed; retrying recovery" if network.phase == "recovering"
                      else "Network status check failed", file=sys.stderr, flush=True)
            try:
                conn, _ = listener.accept()
            except TimeoutError:
                continue
            with conn:
                uid = struct.unpack("3i", conn.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))[1]
                if uid != user.pw_uid:
                    continue
                conn.settimeout(2)
                try:
                    with conn.makefile("rb") as reader:
                        line = reader.readline(2049)
                    if len(line)>2048 or not line.endswith(b"\n"):
                        raise ValueError("Invalid request")
                    result = network.request(json.loads(line))
                except (ValueError, AttributeError, OSError, subprocess.SubprocessError):
                    result = {"error":"Network request failed"}
                try:
                    conn.sendall(json.dumps(result).encode()+b"\n")
                except OSError:
                    pass


if __name__ == "__main__":
    serve(sys.argv[1])
