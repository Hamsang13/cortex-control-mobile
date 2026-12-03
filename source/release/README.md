# Cortex Remote 패키지 만들기

대상은 Pi Zero 2 W/WH용 Raspberry Pi OS Lite arm64입니다. `build-image.sh`는 Raspberry Pi 공식 2026-10-06 Trixie 이미지를 내려받고 고정된 SHA-256을 확인합니다. OS 패키지는 빌드할 때 설치합니다. 카드에는 ARM64 venv와 미리 빌드한 웹 번들이 들어갑니다. 같은 레시피를 다시 실행할 수 있으며 Debian 패키지 저장소 시점, 파일시스템 시간과 UUID에 따라 이미지 체크섬은 달라질 수 있습니다.

## 1. 소스와 서명된 ZIP

저장소 루트에서 Node.js/npm, Python 3.11 이상, Python `cryptography`와 OpenSSL을 준비합니다.

```sh
npm --prefix source ci
npm --prefix source run build
mkdir -p dist/v0.1.0
python3 source/release/package.py /secure/cortex-update-ed25519.pem dist/v0.1.0/cortex-remote-v0.1.0-update.zip
```

공식 ZIP에는 `source/release/update-public.pem`에 대응하는 **오프라인 Ed25519 개인 키**가 필요합니다. 개인 키는 저장소·SD·ZIP·GitHub 릴리스에 넣지 마세요. 최초로 독립 배포판을 만들 때만 별도 키 쌍을 생성하고 **자신의 이미지에 들어갈** 공개 키를 바꿉니다. 공개 키가 다른 이미지는 해당 ZIP을 거부합니다.

```sh
umask 077
openssl genpkey -algorithm ED25519 -out /secure/cortex-update-ed25519.pem
openssl pkey -in /secure/cortex-update-ed25519.pem -pubout -out source/release/update-public.pem
```

패키지 버전은 `source/release/package.py`에서 정의합니다. 사전 배포본은 v0.x.y를 사용하며, v1.0.0은 정식 출시 시 사용합니다. 같은 버전의 여러 빌드는 서명된 manifest의 SHA-256으로 구분합니다. ZIP은 지정된 앱 파일만 포함합니다. OS, 파이썬 가상환경, 고정 실행기 또는 서명 키를 바꾸는 릴리스는 새 이미지나 설치 프로그램을 제공합니다.

## 2. 이미지와 가상 부팅 시험

Linux 또는 Docker Desktop의 Linux 컨테이너 엔진을 사용합니다. x86-64 Linux 빌더는 ARM64 binfmt/QEMU 사용자 모드가 활성화되어 있어야 합니다. 아래 명령을 **저장소 루트**에서 실행합니다. Linux 루프 장치와 마운트를 사용하므로 일회용 빌더 컨테이너가 필요합니다. 입력과 결과는 일반 이미지 파일이며 물리 SD 카드를 연결할 필요가 없습니다.

```sh
docker run --rm --privileged -e TEST_BOOT=1 \
  -v "$PWD/source:/src:ro" -v "$PWD/dist/v0.1.0:/out" debian:trixie-slim \
  bash /src/release/build-image.sh /out
```

`TEST_BOOT=1`은 배포 이미지의 **별도 복사본**에서 ARM64 리모트 디바이스 커널과 systemd를 부팅합니다. QEMU의 BCM2837 모델과 Linux의 mac80211_hwsim 무선 장치를 사용해 초기 AP와 등록 화면을 열고, 개인 SSID 전환과 앱 API를 확인합니다. 이어 손상된 ZIP, 서명된 정상 ZIP, 기동에 실패하는 후보를 검사합니다. 이 과정의 설정·키·시험 캐시는 배포 이미지에 기록되지 않습니다. 실제 Zero 2 W/WH의 무선 칩, iPad Wi-Fi 연결, USB 케이블과 Quad Cortex는 별도 실기 확인 대상입니다.

## 인터넷 공유

`cortex-network.service` v6는 wlan0에 개인 핫스팟을 유지하고 같은 무선 칩의 crshare0로 외부망에 연결합니다. NetworkManager의 shared IPv4 프로필이 DHCP, DNS, NAT를 제공합니다. 마지막으로 연결에 성공한 외부망과 파생 Wi-Fi 키를 디바이스에 저장합니다. 공유를 켠 상태에서는 저장한 외부망이 감지될 때 자동으로 연결하며, 공유를 끄면 자동 연결을 멈춥니다. 외부 Wi-Fi 지우기를 선택하면 저장 정보도 지웁니다.

신규 이미지에는 iw와 서비스가 포함됩니다. 이전 이미지에서 앱 ZIP만 갱신한 경우에는 디바이스에 동일 버전의 소스를 준비하고 source 디렉터리에서 아래 명령을 한 번 실행하세요. 패키지를 설치할 때는 인터넷이 필요합니다.

```sh
sudo apt-get install -y iw
sudo install -m 0644 pi_settings.py release/phone_wifi.py release/welcome.py release/firstboot.py /usr/local/lib/qc-desk/
sudo install -m 0755 release/hotspot.sh /usr/local/lib/qc-desk/
sudo systemctl restart cortex-network cortex-welcome
```

## 3. GitHub Releases 첨부 파일

| 파일 | 용도 |
| --- | --- |
| `cortex-remote-v0.1.0-pi-zero2w-arm64.img.xz` | 새 SD 카드에 기록할 OS와 앱 |
| `cortex-remote-v0.1.0-update.zip` | 기존 설치의 설정 화면에서 적용할 서명된 오프라인 앱 업데이트 |
| `SHA256SUMS` | 내려받은 두 파일의 SHA-256 |

이미지 기본 무선 국가 코드는 KR이며 해외 사용자는 최초 부팅 전에 bootfs의 `cortex-country.txt`를 해당 국가 코드로 변경합니다. 처음 설치하는 사용자의 단계별 안내와 구버전의 1회 이전 절차는 [프로젝트 README](../../README.md)에 있습니다. 패키지 빌드는 GitHub 게시·태그 생성·실기 설치를 수행하지 않습니다.

릴리스 게시 후 루트 README의 배포 표에 각 파일의 GitHub Releases 다운로드 링크를 연결하고 공개 상태를 갱신합니다.

## GitHub 서명 업데이트 채널

기본 상태에서는 소스만 푸시합니다. 운영자가 온라인 배포를 승인하면 저장소 Actions 변수 `PI_UPDATE_CHANNEL=enabled`와 Actions secret `PI_UPDATE_SIGNING_PEM`을 구성합니다. secret은 설치된 리모트 디바이스의 공개 키와 일치하는 Ed25519 PEM이어야 합니다. 기존 오프라인 키를 CI에 위탁할 수 없는 배포에서는 채널을 비활성 상태로 두고 오프라인 서명을 사용하세요. 다른 키로 전환하려면 먼저 리모트 디바이스의 신뢰 키를 별도로 배포해야 합니다.

`Signed Pi application update`를 main에서 수동 실행하거나 이후 source 변경을 main으로 푸시하면 잠금 파일로 웹 앱을 빌드하고 서명된 ZIP과 latest.json을 공개 pi-updates 브랜치의 한 커밋에 올립니다. 저장소의 Actions 토큰에는 해당 브랜치 쓰기 권한이 필요합니다. GitHub Releases 게시나 Pages 활성화는 필요하지 않습니다. 첫 활성화 시 해당 채널의 update.zip을 기존 설정의 오프라인 업데이트에 한 번 사용하세요.


BLE를 함께 설치할 때에는 인터넷에 연결된 리모트 디바이스에서 현재 qc-desk.service 사용자와 실제 설정 파일 경로를 지정합니다. 예를 들어 일반 설치 계정이라면 저장소 루트에서 다음을 실행합니다.

```sh
sudo bash source/release/install-ble.sh "$(id -un)" "$HOME/.local/share/qc-desk/pi-settings.json"
```

이 스크립트는 BlueZ, python3-dbus-next, python3-cryptography와 BLE 서비스를 설치합니다. iPad에서 여는 HTTPS 화면도 같은 버전의 웹 번들로 갱신하세요.

오프라인 설치에서는 리모트 디바이스에 BlueZ, 시스템 Python의 cryptography와 venv가 준비되어 있을 때 세 번째 인자로 dbus_next-0.2.3-py3-none-any.whl의 절대 경로를 지정할 수 있습니다. 도우미 전용 가상환경에 설치하며 리모트 디바이스가 핫스팟을 유지한 채로 진행됩니다.

### 기존 설치의 보안 이전

리모트 디바이스에서 신뢰하는 최신 main 체크아웃을 준비하고 기존 qc-desk 서비스 계정으로 다음을 실행합니다. 인자에는 서비스의 실제 QC_DATA_DIR을 사용하세요. 설치된 시험 채널 공개 키가 일치해야 합니다. 첫 이전은 GitHub 연결이 필요합니다.

```bash
bash source/release/migrate-security.sh "$HOME/.local/share/qc-desk"
```

시험 채널은 main 푸시 시 자동 게시합니다. 정식 채널은 버전 1.0.0부터 main에서 수동으로 stable을 선택하고 production Environment의 소유자 승인을 받아 게시합니다. STABLE_SIGNING_PEM과 stable-public.pem은 정식 전용입니다. 정식 이미지 생성 시 QC_CHANNEL=stable을 지정합니다. 채널 전환은 해당 공개 키가 들어 있는 신뢰된 설치 이미지가 필요합니다.

빌드 번호는 전체 Git 기록의 first-parent 커밋 수입니다. 수동 패키지 제작도 전체 main 체크아웃에서 하세요. 시험·정식 기록을 되감지 마세요. 기기는 서명된 latest.json과 ZIP에 포함된 채널·빌드 번호를 대조하고 마지막 정상 설치보다 새로운 빌드만 받습니다. 새 버전의 기동에 실패하면 이전 정상본으로 자동 복구합니다.
