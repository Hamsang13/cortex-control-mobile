# Cortex Remote

한국어 · [English](README.en.md)

스마트폰·태블릿·PC의 브라우저에서 Neural DSP Quad Cortex의 프리셋, 씬, 이펙트를 편집하는 비공식 리모트입니다. 쿼코는 USB로 호스트에 연결하고, 브라우저는 로컬 네트워크로 호스트에 접속합니다.

[v0.1.0 (BETA) 릴리스](https://github.com/Hamsang13/cortex-control-mobile/releases/tag/v0.1.0)에서 변경 내용과 서명된 업데이트 ZIP을 확인할 수 있습니다.

Cortex Remote는 베타 기간에 무료로 사용할 수 있으며, 정식 출시 이후에도 유료로 전환할 계획은 없습니다.

## 화면 예시

**그리드와 파라미터 에디터** — 블록을 선택하면 그 아래에서 이펙트 값을 조절할 수 있습니다.

![그리드에서 Overlord Synth 블록을 선택한 모습과 파라미터 에디터](docs/screenshots/grid-editor.png)

**Gig View** — 리버브를 편집하면서 하단의 A–H 타일로 씬을 전환할 수 있습니다.

![Plate 리버브 에디터와 여덟 개의 씬 타일을 함께 표시한 Gig View](docs/screenshots/gig-view.png)

## Raspberry Pi에 처음 설치하기

준비물은 **Pi Zero 2 W/WH**, 8GB 이상 microSD, 카드 리더기, 안정적인 5V 전원, USB OTG 어댑터와 데이터 케이블입니다.

1. [v0.1.0 (BETA) 릴리스](https://github.com/Hamsang13/cortex-control-mobile/releases/tag/v0.1.0)에서 새 카드용 `.img.xz`를 받습니다. Mac 또는 Windows에서 Raspberry Pi Imager의 **사용자 이미지**로 기록하고 OS 사용자 설정은 건너뜁니다. **선택한 카드의 기존 데이터는 지워집니다.** 한국 밖에서는 첫 부팅 전에 카드의 `bootfs/cortex-country.txt`에 해당 국가 코드를 입력하세요.
2. Pi의 **PWR IN**에 전원을, **USB**에 쿼코의 USB-B 데이터 케이블을 연결합니다. 쿼코에도 전원을 공급합니다.
3. 휴대폰·태블릿·PC에서 비밀번호 없이 **Cortex Remote**에 연결합니다. 설정 화면이 자동으로 뜨지 않으면 브라우저에서 `http://10.42.0.1:8765/`를 여세요.
4. 개인 핫스팟 이름과 암호를 저장하고 새 Wi-Fi에 연결합니다. **Cortex Remote 열기**를 눌러 주소를 북마크하세요. 첫 설치와 로컬 조작에는 인터넷이나 SSH가 필요 없습니다. iPhone·iPad에서는 **홈 화면에 추가** 안내를 열고 Safari의 공유 메뉴에서 등록하세요.

처음 설치한 앱은 SD 이미지 버전입니다. 첫 접속 후 **설정 → 리모트 디바이스 → 온라인 앱 업데이트**에서 최신 버전을 설치하세요. 디바이스에 인터넷이 없으면 미리 [최신 서명 업데이트 ZIP](https://raw.githubusercontent.com/Hamsang13/cortex-control-mobile/pi-updates/update.zip)을 받아 같은 화면의 오프라인 업데이트에서 선택하세요.

## 사용과 업데이트

- **연주·편집** — Directory에서 프리셋을 불러오고 A–H로 씬을 전환합니다. Grid에서 블록을 누르면 파라미터를 편집할 수 있습니다. 이름 옆에 `*`가 뜨면 디스크 버튼으로 현재 슬롯에 저장하세요.
- **인터넷 공유** — 설정 → 연결 방식 → 디바이스 핫스팟에서 인터넷 공유를 켜고 외부 2.4GHz WPA2 Wi-Fi를 선택합니다. 브라우저 기기는 기존 핫스팟에 그대로 둡니다. 채널 변경 시 잠시 재연결될 수 있습니다. 한 번 연결에 성공한 외부 Wi-Fi는 디바이스에 저장합니다. 공유를 켜 둔 상태에서 저장한 Wi-Fi가 다시 감지되면 재부팅 후에도 자동으로 연결합니다.
- **업데이트** — 설정 → 리모트 디바이스에서 온라인 업데이트를 확인하거나, 미리 받은 서명된 업데이트 ZIP을 선택합니다. 기존 설정과 캐시는 유지됩니다. 기존 이미지에서 인터넷 공유·초기화 메뉴를 사용하려면 [네트워크 서비스 갱신 안내](source/release/README.md#인터넷-공유)를 확인하세요.

전용 Pi의 개인 핫스팟에서 **연결 방식 → 외부 Wi-Fi 지우기**를 누르면 인터넷 공유만 해제하고 저장된 외부망을 지웁니다. **리모트 디바이스 → 초기화**에서는 핫스팟을 다시 설정하거나, 두 단계 확인 후 사용자 설정·접속 키·등록·캐시를 지울 수 있습니다. 앱 버전과 쿼코 프리셋은 유지됩니다. 암호를 잊었다면 전원을 끄고 SD 카드 부팅 파티션에 빈 `reset-network.txt`를 만든 뒤 부팅하세요. 다음 접속은 암호 없는 **Cortex Remote**입니다.

## 범용 Linux 호스트

[설치 스크립트](source/install-linux.sh)의 대상은 **64비트 Debian 계열 ARM64·x86-64**이며 apt, sudo, systemd, udev, USB 호스트 포트와 커널 hidraw 지원이 필요합니다. 루퍼 연주 버튼은 ALSA raw MIDI와 본체의 MIDI over USB 설정도 필요합니다. 브라우저에서 호스트의 TCP 8765 포트에 접근할 수 있어야 하며 호스트는 유선 LAN으로 연결해도 됩니다.

설치기가 포함된 소스에서 `sudo bash source/install-linux.sh`를 실행합니다. 설치 시 인터넷이 필요합니다. `sudo cat /etc/cortex-remote-linux.env`로 키를 확인하고 같은 LAN에서 `http://<호스트-IP>:8765/#<접속키>`를 여세요. 네트워크는 호스트 OS에서 관리합니다.

## 라이브러리

USB 통신은 pyquadcortex 0.40.0, hid 1.0.9(HIDAPI hidraw), protobuf 7.36.2를 사용합니다. 웹 UI는 React와 React DOM 19.3.1, 번들 빌드는 esbuild 0.28.2를 사용합니다.

[Bluetooth 시험판](source/ble-test/) · [패키지 빌드·서명·기존 설치 이전](source/release/README.md)
