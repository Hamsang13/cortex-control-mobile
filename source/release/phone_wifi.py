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
SHARING_NETWORK = SAVED.with_name("sharing-network.json")
PENDING = SAVED.with_name("transition")
LAST_AP = SAVED.with_name("ap-uuid")
SOCKET = Path("/run/cortex-network/control.sock")
SHARED = SOCKET.with_name("sharing")


def nm(*args, wait=20):
    return subprocess.run(["/usr/bin/nmcli", "--wait", str(wait), *args], check=True,
                          capture_output=True, text=True, timeout=wait+5).stdout.rstrip("\n")


def credentials(ssid, password):
    if not isinstance(ssid, str) or not ssid.isprintable() or not 1 <= len(ssid.encode()) <= 32:
        raise ValueError("Invalid SSID")
    if not isinstance(password, str) or not password.isascii() or not password.isprintable() or not 8 <= len(password) <= 63:
        raise ValueError("Expected an 8–63 character WPA2 password")
    key = hashlib.pbkdf2_hmac("sha1", password.encode(), ssid.encode(), 4096, 32).hex()
    return dict(ssid=ssid, psk=key, enabled=True)


def profile(network):
    slot = UPLINK
    # Encode the SSID as NetworkManager's byte list. No user text becomes keyfile syntax.
    octets = "".join(f"{byte};" for byte in network["ssid"].encode())
    key = network["psk"]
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
        self.next_scan = 0
        self.pending_network = None
        try:
            self.saved_network = json.loads(SHARING_NETWORK.read_text())
        except (OSError, ValueError):
            self.saved_network = None
        # Older helpers could leave wlan0 connected as a station after an upgrade.
        self.check_legacy = True

    def radio(self):
        if not Path("/sys/class/net", STA).exists():
            phy = Path("/sys/class/net/wlan0/phy80211").resolve(strict=True).name
            iw("phy", phy, "interface", "add", STA, "type", "managed")
            subprocess.run(["/usr/sbin/ip", "link", "set", STA, "up"], check=True, timeout=5)

    def scan(self):
        self.radio()
        # The kernel interface is visible before NetworkManager can scan it.
        for _ in range(12):
            try:
                state = nm("-g", "GENERAL.STATE", "device", "show", STA, wait=3).split(maxsplit=1)[0]
                if state.isdecimal() and 30 <= int(state) <= 100:
                    break
            except (IndexError, subprocess.SubprocessError):
                pass
            time.sleep(.25)
        own = nm("-g", "802-11-wireless.ssid", "connection", "show", "id", AP, wait=3)
        requested = False
        for attempt in range(4):
            try:
                listing = nm("-e", "no", "-t", "-f", "CHAN,SSID", "device", "wifi", "list",
                             "ifname", STA, "--rescan", "no" if requested else "yes", wait=3)
                requested = True
            except subprocess.SubprocessError:
                if attempt == 3:
                    raise
                time.sleep(.75)
                continue
            channels = {}
            for row in listing.splitlines():
                channel, _, name = row.partition(":")
                if channel.isdigit() and 1 <= int(channel) <= 14 and name and name != own:
                    channels.setdefault(name, channel)
            if channels or attempt == 3:
                return channels
            time.sleep(.75)

    def save_network(self, network):
        temp = SHARING_NETWORK.with_suffix(".tmp")
        temp.write_text(json.dumps(network))
        temp.replace(SHARING_NETWORK)
        self.saved_network = network

    def schedule(self, network):
        current = nm("-g", "GENERAL.CON-UUID", "device", "show", "wlan0")
        if nm("-g", "802-11-wireless.mode", "con", "show", "uuid", current) != "ap":
            raise ValueError("Hotspot required")
        if nm("-g", "GENERAL.CONNECTION", "dev", "show", "wlan0") != CHANNEL_AP:
            LAST_AP.write_text(str(uuid.UUID(current)))
        PENDING.touch()
        self.phase = "recovering"
        profile(network)
        self.pending_network = network
        self.target, self.error = network["ssid"], ""
        self.next_scan = time.monotonic() + 30
        self.phase, self.deadline = "scheduled", time.monotonic() + 2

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
        self.pending_network = None
        self.phase, self.target = "idle", ""

    def forget_external(self):
        for name in nm("-g", "NAME", "con", "show").splitlines():
            if re.fullmatch(r"cortex-phone-(?:a|b|[0-9]+)", name):
                nm("con", "delete", "id", name)
        for path in (SAVED, SAVED.with_name("auto-wifi"), SHARING_NETWORK):
            path.unlink(missing_ok=True)
        if Path("/sys/class/net", STA).exists():
            iw("dev", STA, "del")
        if UPLINK in nm("-g", "NAME", "con", "show").splitlines():
            nm("con", "delete", "id", UPLINK)
        SHARED.unlink(missing_ok=True)
        self.phase, self.target, self.error = "idle", "", ""
        self.saved_network = self.pending_network = None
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
        elif (self.phase == "idle" and self.saved_network and self.saved_network["enabled"]
              and time.monotonic() >= self.next_scan):
            self.next_scan = time.monotonic() + 30
            if self.saved_network["ssid"] in self.scan():
                self.schedule(self.saved_network)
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
            if self.pending_network != self.saved_network:
                self.save_network(self.pending_network)
            self.pending_network = None
            SHARED.touch()
            self.phase = "connected"
        elif self.phase == "connected":
            if nm("-g", "GENERAL.CONNECTION", "dev", "show", STA) != UPLINK:
                self.phase, self.error = "recovering", "lost"

    def status(self):
        return dict(version=6, canReset=self.can_reset, phase=self.phase, ssid=self.target, errorCode=self.error,
                    savedSsid=(self.saved_network or {}).get("ssid", ""),
                    autoReconnect=(self.saved_network or {}).get("enabled", False),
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
            self.schedule(credentials(data.get("ssid"), data.get("password")))
            return self.status()
        if action == "resume-sharing" and self.phase == "idle" and self.saved_network:
            self.save_network(dict(self.saved_network, enabled=True))
            self.next_scan = self.deadline = 0
            self.error = ""
            return self.status()
        if action == "stop-sharing":
            if self.saved_network:
                self.save_network(dict(self.saved_network, enabled=False))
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
            except (OSError, ValueError, subprocess.SubprocessError):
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
