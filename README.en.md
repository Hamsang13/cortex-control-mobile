# Cortex Remote

[한국어](README.md) · English

Cortex Remote is an unofficial browser-based editor for the Neural DSP Quad Cortex. Connect the Quad Cortex over USB to a Windows PC, a Raspberry Pi running the appliance image, or a generic Linux host. Open the remote in a browser on your phone, tablet or computer.

## Choose a host

| Installation | Requirements | How the browser connects |
| --- | --- | --- |
| Raspberry Pi appliance image | Pi Zero 2 W/WH, microSD card (8 GB or larger), reliable 5 V power, USB OTG adapter and USB data cable | Connect directly to the device hotspot. Internet is optional. |
| Generic Linux installation | 64-bit Debian-family Linux on ARM64 or x86-64, apt, systemd, udev, sudo, a USB host port and kernel hidraw support | Use a trusted LAN that allows clients to reach the host on TCP port 8765. The host can use Ethernet. |

The generic server was started on Debian 13 x86-64 in a container. USB operation on individual boards, including the Arduino UNO Q, still needs hardware testing. Classic Arduino microcontrollers cannot run the Linux installer. The generic installation uses host networking. Pi hotspot provisioning, internet sharing, signed appliance updates and the optional LCD use the appliance installation path.

## Install the Pi image

1. Download the **v0.11.0 Pi Zero 2 W ARM64 image** and SHA256SUMS from the [preview release](https://github.com/Hamsang13/cortex-control-mobile/releases/tag/v0.11.0).
2. Insert the microSD card using a built-in slot or a USB card reader. **Writing the image erases the selected card.** In Raspberry Pi Imager on macOS or Windows, select **Use custom**, choose the .img.xz file, and write and verify it. Skip OS customization. The default wireless country is KR. For another country, edit cortex-country.txt on the boot partition before the first boot.
3. Power the Pi through **PWR IN**. Join **Cortex-Remote-Setup** from your device using **CortexSetup1**. If the setup page does not open, visit `http://10.42.0.1:8765/`.
4. Choose your private hotspot name and password. After saving, join that network and tap **Open Cortex Remote**. Bookmark the address. First boot works offline without SSH.

## Install on generic Linux

The generic installer is pending publication. Once the source includes `source/install-linux.sh`, download that revision. From the repository root, run:

```sh
sudo bash source/install-linux.sh
```

Installation needs internet access for dependencies. The installer creates a service account, grants access to the Quad Cortex USB HID device and enables startup at boot. No Node.js installation is required on the host.

Read the access key locally with `sudo cat /etc/cortex-remote-linux.env`. On your phone, tablet or computer, open `http://<host-LAN-IP>:8765/#<key>`, replacing both placeholders with the host address and the value after QC_WEB_KEY=. Keep the keyed URL private. To update, rerun the installer from the new source version. It preserves the key and cache.

## Use the remote

Android and iOS phones and tablets, and Windows, macOS and Linux computers use the same Wi-Fi/LAN URL. Only the host needs USB drivers. If joining the hotspot does not open a welcome screen, enter the address in your browser.

1. Power on the Quad Cortex and connect its USB-B port to the host with a data cable. On a Zero 2 W use the port marked **USB**.
2. Open the remote in your browser. Wait for the USB connection indicator and current preset name. Open **Directory** to load a preset, then use **A–H** in the grid to switch scenes. **Gig View** provides larger performance controls.
3. Tap a grid block to open its parameter editor. Tap an empty slot to add an effect. Edits affect the sound immediately. An asterisk beside the preset name marks unsaved edits. Tap the **disk icon** to save to the current slot.
4. Use **Tuner** for pitch and **I/O** for port settings and levels. The tuner and meters use USB HID. Looper transport additionally requires Quad Cortex MIDI over USB and an accessible ALSA raw MIDI device on Linux.

If the page opens but USB stays disconnected, check that the Quad Cortex has finished booting and that the cable carries data. If the generic Linux page does not open, check `systemctl status cortex-remote-linux`, the host address, firewall and client isolation on the LAN.

## Pi internet sharing and updates

In **Settings → Connection method → Device hotspot**, enable **Internet sharing**, choose an external 2.4 GHz WPA2 network and enter its password. Keep your device on the device hotspot. A channel change may briefly reconnect it. Sharing starts off after reboot.

For an offline app update, download the signed **update ZIP** before joining the hotspot. Select it in the remote device settings and apply it without extracting it. The updater verifies the signature and file hashes and rolls back if the new app fails its startup check. Device settings and caches are preserved. The same settings page can check the online channel when the Pi has internet access.

Older images also need the v4 network helper once to enable internet sharing. From the source directory of the matching release on the Pi, run these commands in Bash:

```sh
sudo apt-get install -y iw
sudo install -m 0644 release/{phone_wifi,welcome}.py /usr/local/lib/qc-desk/
sudo systemctl restart cortex-network cortex-welcome
```

## Bluetooth web preview

On the Pi appliance, choose **Device hotspot** or **Bluetooth** under connection settings. The hotspot works offline. Bluetooth uses the same editor and requires a compatible BLE service on the host, a trusted HTTPS page and a browser with Web Bluetooth support. For the iPad preview, open the HTTPS page in Bluefy. [BLE setup and verification](source/ble-test/)

## Components and optional hardware

| Component | Version | Purpose |
| --- | --- | --- |
| pyquadcortex | 0.40.0 | Quad Cortex USB protocol |
| hid | 1.0.9 | Access to the native HIDAPI hidraw backend |
| protobuf | 7.36.2 | USB message encoding and decoding |
| React and React DOM | 19.3.1 | Browser UI |
| esbuild | 0.28.2 | Frontend bundling |

The server uses the Python standard library. Release signing uses Python cryptography and the Pi verifies signatures with OpenSSL. The Pi can optionally drive a Waveshare 1.9-inch ST7789 LCD for standalone tuning and metering. See the [hardware notes](README.md#선택형-19인치-lcd) and [package build and verification guide](source/release/README.md).
