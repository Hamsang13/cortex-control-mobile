# CorOS / Quad Cortex Control 4.2.0 호환성 점검

[2026-12-16 공식 변경 내역](https://neuraldsp.com/quad-cortex-updates/coros-and-quad-cortex-control-4-2-0-are-now-available)

## 먼저 읽기만 하기

1. 본체에서 펌웨어 버전을 직접 확인하고, Quad Cortex Control에서 백업한 뒤 USB 점유를 풀어 준다. 펌웨어 설치는 별도 작업이다.
2. Remote를 연결하고 현재 프리셋과 씬이 본체와 같은지 확인한다. editor.py의 Editor가 본체 모델 XML을 파싱하고 library()가 숨김·내부·대체된 모델을 제외한다. 기존 프리셋의 구형 모델은 별도로 확인한다.
3. 연결 후 새로 읽은 QC_DATA_DIR/.device-library/library.json 사본으로 저장소 루트에서 아래 명령을 실행한다. 캐시에는 장치 식별자가 있으므로 파일 자체는 공유하거나 커밋하지 않는다.

    node source/check-coros42.mjs <library.json 경로>

18개 모두 고유하게 일치해야 종료 코드가 0이다. 누락은 이름·접미사 차이, 오래된 캐시, 필터링, XML 파싱 순으로 확인한다. 이 결과만으로 버전이나 USB 쓰기 호환성을 판정하지 않는다. 신규 모델은 모두 기본 제공이므로 플러그인 보유 검사로 판정하지 않는다.

## 실기 비교 순서

- 기존 프리셋에서 US Tweed Basslad 네 가지 구형 모델의 로딩과 기존 소리 보존을 확인한다. Misha Cab 3의 마이크를 자동 재선택하지 않는다. 기존 IR이 바뀔 수 있다.
- 편집을 버려도 되는 빈 슬롯에서 한 번에 한 블록만 배치한다. 본체 반영과 CPU 안정화를 기다린 뒤 기본값, 파라미터 변화, 바이패스, 씬 전환, 삭제를 확인한다. 오류나 USB 재연결 발생 시 반복 쓰기를 중단한다.
- Drawbar Organ Synth의 드로바 10개와 로터리 속도, Bass Graphic-9 밴드 순서, Harmony Reverb 두 보이스, Poly Octaver Ensemble 네 옥타브, Basslad Reissue 네 모드의 씬 할당을 대조한다. Overlord 전용 UI를 다른 신스에 강제로 연결하지 않는다.
- ST S/C 5종은 기존 모노와 모델 ID, 키 입력, 좌우 출력 유지 여부를 비교한다. Transparent Blend는 별도 신규 블록으로 세지 않고 스테레오 신호로 확인한다.
- MIDI IN/OUT과 I/O 포트 설정의 일치, CC Absolute/Relative 구분을 확인한다. CC63 값 0/1은 이전/다음 프리셋, CC65~68은 행별 제어다. 상세 값 확인 전 전송하지 않는다. Looper X 편집기 CC48은 0~63 닫기, 64~127 열기다. 기존 녹음·재생 명령과 분리한다.
- 모드 왼쪽 이동, 프리셋 전환 후 Undo와 바이패스 표시, Gig View 재동기화, EXP, 튜너와 6채널 미터를 확인한다. 전체 화면 메뉴와 바로가기 최대 9개는 본체 UI 변경으로 따로 검토한다.
