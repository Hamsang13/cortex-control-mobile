#!/bin/bash
set -euo pipefail
account=$1
app=$2
runtime=/usr/local/lib/qc-desk
profile=QC-Pedalboard
state=/var/lib/cortex-network
sd_marker=/boot/firmware/reset-network.txt
request="$state/reset-request"
if [[ -f $request || -f $sd_marker ]]; then
    kind=network
    if [[ -f $request && $(cat "$request") == full ]]; then kind=full; fi
    # Only remove profiles created by Cortex Remote.
    profiles=$(nmcli -g NAME con show)
    while IFS= read -r name; do
        if [[ $name =~ ^cortex-phone-(a|b|[0-9]+)$ || $name == cortex-sharing-uplink ]]; then
            nmcli con delete id "$name"
        fi
    done <<< "$profiles"
    if [[ -f $state/ap-uuid ]]; then
        old=$(cat "$state/ap-uuid")
        if [[ $old =~ ^[[:xdigit:]-]{36}$ ]] && [[ $(nmcli -g 802-11-wireless.mode con show uuid "$old" 2>/dev/null || true) == ap ]] && [[ $(nmcli -g connection.id con show uuid "$old") != "$profile" ]]; then
            nmcli con delete uuid "$old"
        fi
    fi
    rm -f "$state"/{preferred,transition,auto-wifi,ap-uuid,sharing-network.json}
    runuser -u "$account" -- python3 - "$app" "$kind" <<'PYRESET'
import sys, shutil, re
from pathlib import Path
app=Path(sys.argv[1])
config=app/"pi-settings.json"
saved=app/".network-recovery.json"
if sys.argv[2]=="network":
    if config.exists():
        config.replace(saved)
else:
    for path in (saved,config,app/"remembered-browsers.json",app/"key",app/"wifi"):
        path.unlink(missing_ok=True)
    cache=app/".device-library"
    if cache.is_symlink(): cache.unlink()
    elif cache.exists(): shutil.rmtree(cache)
    for path in Path("/var/lib/cortex-welcome").glob("*"):
        if re.fullmatch("[0-9a-f]{64}",path.name): path.unlink()
PYRESET
    rm -f "$sd_marker" "$request"
fi
config="$app/pi-settings.json"
recovery="$app/.network-recovery.json"
enrolled=false
if [[ ! -f "$config" ]]; then
    country=KR
    if [[ -f /boot/firmware/cortex-country.txt ]]; then country=$(tr -d '[:space:]' < /boot/firmware/cortex-country.txt); fi
    [[ $country =~ ^[A-Z]{2}$ ]]
    raspi-config nonint do_wifi_country "$country"
    rfkill unblock wifi
    nmcli radio wifi on
    # Wait for the hardware and NetworkManager to enumerate wlan0 on cold boot.
    for _ in {1..60}; do nmcli device show wlan0 >/dev/null 2>&1 && break; sleep 1; done
    setup_profile=Cortex-Remote-Enrollment
    if nmcli connection show id "$setup_profile" >/dev/null 2>&1; then
        nmcli connection delete id "$setup_profile"
    fi
    nmcli connection add type wifi ifname wlan0 con-name "$setup_profile" ssid "Cortex Remote"         connection.autoconnect no wifi.mode ap wifi.band bg wifi.channel 6         ipv4.method shared ipv4.addresses 10.42.0.1/24 ipv6.method disabled
    nmcli connection up id "$setup_profile"
    runuser -u "$account" -- /usr/bin/python3 -Es "$runtime/firstboot.py" "$app/pi-settings.json"
    enrolled=true
    sleep 20
    nmcli connection delete id "$setup_profile"
fi
apply_hotspot() {
    /usr/bin/python3 -I "$runtime/pi_settings.py" apply "$config"
}
if apply_hotspot; then
    if [[ -f "$recovery" ]]; then runuser -u "$account" -- rm -f -- "$recovery"; fi
    exit 0
fi
if [[ -f "$recovery" ]]; then
    echo "New hotspot could not start; restoring the previous Wi-Fi settings." >&2
    install -m 0600 -o "$account" -g "$(id -gn "$account")" "$recovery" "$config"
    if apply_hotspot; then
        runuser -u "$account" -- rm -f -- "$recovery"
        exit 0
    fi
    enrolled=true
fi
if [[ "$enrolled" == true ]]; then runuser -u "$account" -- rm -f -- "$config"; fi
exit 1
