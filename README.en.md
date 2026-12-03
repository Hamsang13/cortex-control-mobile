# Cortex Remote

[한국어](README.md) · English

Cortex Remote is an unofficial browser editor for Neural DSP Quad Cortex presets, scenes and effects. Connect the Quad Cortex to a host over USB, then open the remote on a phone, tablet or computer on the local network.

See the [v0.1.0 (BETA) release](https://github.com/Hamsang13/cortex-control-mobile/releases/tag/v0.1.0) for changes and the signed update ZIP.

Cortex Remote is free during beta. We have no plans to make it a paid product after the official release.

## Screenshots

**Grid and parameter editor** — Select a block to adjust its effect parameters below the grid.

![Overlord Synth selected on the grid with its parameter editor open](docs/screenshots/grid-editor.png)

**Gig View** — Switch scenes with the A–H tiles while editing the Plate reverb above them.

![Gig View showing the Plate reverb editor above eight scene tiles](docs/screenshots/gig-view.png)

## Install on Raspberry Pi

You need a **Pi Zero 2 W/WH**, an 8 GB or larger microSD card, a card reader, a reliable 5 V supply, a USB OTG adapter and a USB data cable.

1. Download the `.img.xz` from the [v0.1.0 (BETA) release](https://github.com/Hamsang13/cortex-control-mobile/releases/tag/v0.1.0). On macOS or Windows, choose **Use custom** in Raspberry Pi Imager and skip OS customization. **Writing the image erases the selected card.** Outside Korea, set your country code in `cortex-country.txt` on the boot partition before first boot.
2. Power the Pi through **PWR IN**. Power on the Quad Cortex and connect its USB-B port to the Pi port marked **USB**.
3. Join the open **Cortex Remote** network from your phone, tablet or computer. If setup does not open automatically, visit `http://10.42.0.1:8765/`.
4. Save your private hotspot name and password, then join the new network. Tap **Open Cortex Remote** and bookmark the address. First boot and local control work without internet access or SSH. On iPhone and iPad, tap **Add to Home Screen** for instructions, then add the remote from Safari’s Share menu.

The first boot runs the app version included in the SD image. Open **Settings → Remote Device → Online App Update** to install the latest version. If the device is offline, download the [latest signed update ZIP](https://raw.githubusercontent.com/Hamsang13/cortex-control-mobile/pi-updates/update.zip) beforehand and select it under **Offline App Update**.

## Use and update

- **Play and edit** — Load a preset in Directory and use A–H to select a scene. Tap a block in Grid to edit its parameters. An asterisk beside the preset name marks unsaved changes. Tap the disk button to save to the current slot.
- **Share internet** — Under Settings → Connection method → Device hotspot, enable internet sharing and select an external 2.4 GHz WPA2 network. Keep your browser device on the remote hotspot. A channel change can briefly reconnect it. The device remembers the last external Wi-Fi that connected successfully. While sharing is enabled, it reconnects when that network is detected, including after a reboot.
- **Update** — Open the remote device settings to check for an online update or apply a previously downloaded signed update ZIP. Settings and caches are preserved. Existing images need a [one-time network service update](source/release/README.md#인터넷-공유) to enable sharing and reset controls.

On the private Pi hotspot, **Forget external Wi-Fi** removes saved upstream networks while keeping the hotspot. Under device settings, reset the hotspot or use the two-step full reset to erase device settings, keys, browser registrations and caches. The installed app and Quad Cortex presets are preserved. For a forgotten password, power down, create an empty `reset-network.txt` on the SD boot partition, and boot again. Join `Cortex-Remote-Setup` with `CortexSetup1`.

## Generic Linux host

The [installer](source/install-linux.sh) targets **64-bit Debian-family Linux on ARM64 or x86-64** and requires apt, sudo, systemd, udev, a USB host port and kernel hidraw support. Looper transport also requires ALSA raw MIDI and MIDI over USB on the Quad Cortex. The browser must be able to reach TCP port 8765 on the host. Ethernet is fine for the host.

From a source revision containing the installer, run `sudo bash source/install-linux.sh` with internet access. Read the key with `sudo cat /etc/cortex-remote-linux.env`, then open `http://<host-IP>:8765/#<key>` on the same LAN. Networking is managed by the host OS.

## Libraries

USB communication uses pyquadcortex 0.40.0, hid 1.0.9 (HIDAPI hidraw) and protobuf 7.36.2. The web UI uses React and React DOM 19.3.1 and is bundled with esbuild 0.28.2.

[Bluetooth preview](source/ble-test/) · [Package builds, signing and migration](source/release/README.md)
