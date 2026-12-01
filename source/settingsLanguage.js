import {useEffect,useRef,useState} from "react";

const storageKey = "cortex.settings.language";
const labels = [["리모트 추가 기능","Remote extras"],["연결 방식", "Connection"],
  ["리모트 디바이스", "Remote device"],
  ["온라인 앱 업데이트", "Online app update"],
  ["오프라인 앱 업데이트", "Offline app update"],
  ["다시 확인", "Check again"],
  ["업데이트 설치", "Install update"],
  ["업데이트 적용", "Apply update"],
  ["업데이트 ZIP", "Update ZIP"],
  ["연결 모드", "Connection mode"],
  ["오프라인 (기본)", "Offline (default)"],
  ["핫스팟", "Hotspot"],
  ["블루투스", "Bluetooth"],
  ["Bluetooth 기기", "Bluetooth device"],
  ["리모트 HTTPS 주소", "Remote HTTPS address"],
  ["Bluetooth 연결 열기", "Open Bluetooth connection"],
  ["저장한 Wi-Fi에 자동 연결", "Automatically connect to saved Wi-Fi"],
  ["개인 핫스팟을 사용합니다. 저장한 Wi-Fi 정보는 유지됩니다.", "Use the private hotspot and keep saved Wi-Fi networks."],
  ["Wi-Fi 이름", "Wi-Fi name"],
  ["외부 Wi-Fi", "External Wi-Fi"],
  ["리모트 주소", "Remote address"],
  ["외부 Wi-Fi 설정은 리모트 디바이스 네트워크 서비스에 연결하면 사용할 수 있습니다.", "Connect to the remote device network service to configure external Wi-Fi."],
  ["저장한 Wi-Fi가 보이면 자동 연결하고, 끊기면 오프라인 모드로 돌아갑니다.", "When the saved Wi-Fi is available, the remote device connects automatically. If it disconnects, the device returns to offline mode."],
  ["외부 Wi-Fi에 연결하고 ‘연결 유지’를 누르면 다음부터 자동으로 전환합니다.", "Join an external Wi-Fi network and select Keep connection to switch automatically in the future."],
  ["주변 Wi-Fi", "Nearby Wi-Fi"],
  ["네트워크 선택", "Select a network"],
  ["이름 직접 입력", "Enter network name manually"],
  ["주변 Wi-Fi 검색 중…", "Scanning for nearby Wi-Fi…"],
  ["다시 검색", "Scan again"],
  ["Wi-Fi 검색에 실패했습니다. 이름을 직접 입력할 수 있습니다.", "Wi-Fi scan failed. You can enter the network name manually."],
  ["검색된 외부 Wi-Fi가 없습니다. 이름을 직접 입력할 수 있습니다.", "No external Wi-Fi networks found. You can enter the name manually."],
  ["외부 Wi-Fi 이름", "External Wi-Fi name"],
  ["Wi-Fi 비밀번호", "Wi-Fi password"],
  ["이 Wi-Fi에 연결", "Connect to this Wi-Fi"],
  ["리모트 디바이스가 Wi-Fi를 전환하고 있습니다.", "The remote device is switching networks."],
  ["90초 안에 연결 유지를 누르세요.", "Select Keep connection within 90 seconds."],
  ["연결 유지", "Keep connection"],
  ["Wi-Fi 리모트 접속 키", "Wi-Fi remote access key"],
  ["Wi-Fi 리모트 열기", "Open Wi-Fi remote"],
  ["리모트 디바이스 핫스팟으로 전환", "Switch to the device hotspot"],
  ["외부 Wi-Fi를 지우고 리모트 디바이스 핫스팟으로 전환", "Forget external Wi-Fi and switch to the device hotspot"],
  ["iPad를 리모트 디바이스의 Wi-Fi에 직접 연결합니다. 인터넷이 없는 곳에서도 리모트를 쓸 수 있습니다.", "Connect your iPad directly to the device hotspot. Works offline."],
  ["리모트 디바이스와 iPad를 같은 공유기 또는 휴대폰 핫스팟에 연결합니다.", "Connect the remote device and iPad to the same router or phone hotspot."],
  ["iPad의 인터넷 Wi-Fi를 유지하고 Bluefy에서 리모트 디바이스와 연결합니다.", "Keep your iPad on internet Wi-Fi and connect to the device in Bluefy."],
  ["외부 Wi-Fi를 저장했습니다.", "External Wi-Fi saved."],
  ["연결됨", "Connected"],
  ["HTTPS 주소를 입력하세요.", "Enter an HTTPS address."],
  ["변경 사항은 다음 리모트 디바이스 부팅부터 적용됩니다. 새 비밀번호와 접속 키를 보관하세요.", "Changes take effect on the next device startup. Keep your new password and access key."],
  ["새 Wi-Fi 비밀번호", "New Wi-Fi password"],
  ["리모트 접속 URL", "Remote URL"],
  ["새 접속 키", "New access key"],
  ["비워 두면 현재 값 유지", "Leave blank to keep the current value"],
  ["접속 설정 저장", "Save connection settings"],
  ["설정 닫기", "Close settings"],
  ["설정 항목", "Settings section"],
  ["리모트 디바이스 설정을 읽을 수 없습니다. 리모트 디바이스에서 실행 중인 Cortex Remote에 접속하세요.", "Could not read device settings. Open Cortex Remote on the remote device."],
  ["다시 읽기", "Retry"],
  ["핫스팟 이름·비밀번호와 리모트 주소·접속 키는 리모트 디바이스에서 실행 중인 Cortex Remote에 접속하면 변경할 수 있습니다.", "Open Cortex Remote on the device to change the hotspot name, password, remote address or access key."],
  ["리모트 디바이스 설정을 읽는 중입니다.", "Reading device settings…"],
  ["Quad Cortex를 USB로 연결하세요.", "Connect your Quad Cortex via USB."],
  ["본체 설정 읽는 중…", "Reading Quad Cortex settings…"],
  ["마지막 업데이트가 실패해 이전 버전으로 복구했습니다.", "The last update failed. The previous version was restored."],
  ["GitHub에서 새 빌드를 확인하는 중…", "Checking GitHub for updates…"],
  ["새 버전을 확인하는 중…", "Checking for updates…"],
  ["설치 가능한 버전", "Available version"],
  ["최신 버전", "Latest version"],
  ["Pi에서 다운로드 및 서명 확인 중…", "Downloading and verifying the signature…"],
  ["ZIP 업로드 및 서명 확인 중…", "Uploading ZIP and verifying the signature…"],
  ["업로드 실패", "Upload failed"],
  ["앱을 다시 시작하고 있습니다.", "Restarting the app…"],
  ["새 앱이 시작되지 않아 이전 버전으로 복구했습니다.", "The new app could not start. The previous version was restored."],
  ["기동 확인이 지연되었습니다. 잠시 후 설정을 다시 열어 주세요.", "Startup confirmation is taking longer than expected. Reopen settings shortly."],
  ["저장했습니다. 리모트 디바이스 재부팅 후 Bluetooth로 다시 연결하세요.", "Saved. Reconnect via Bluetooth after restarting the remote device."],
  ["기기 설정", "Device Settings"],
  ["밝기", "Brightness"],
  ["마스터 볼륨", "Master Volume"],
  ["전체 바이패스", "Global Bypass"],
  ["씬 바이패스 상태 동작", "Scene Bypass State Behavior"],
  ["스톰프 모드 바이패스 할당", "Stomp Mode Bypass Assignment"],
  ["길게 누르기 시간", "Hold Timing"],
  ["긱 뷰 접근", "Gig View Access"],
  ["템포와 튜너 접근 교환", "Swap Tempo and Tuner Access"],
  ["동적 레이턴시 보정", "Dynamic Latency Compensation"],
  ["MIDI 설정", "MIDI Settings"],
  ["화면", "Screen"],
  ["어두운 LED", "Dimmed LEDs"],
  ["프리셋 모드", "Preset mode"],
  ["씬 모드", "Scene mode"],
  ["스톰프 모드", "Stomp mode"],
  ["헤드폰", "Headphones"],
  ["씬 블록 바이패스", "Scene block bypass"],
  ["항상 덮어쓰기", "Always overwrite"],
  ["스톰프 풋스위치 제외하고 덮어쓰기", "Overwrite except stomp footswitch"],
  ["덮어쓰지 않음", "Never overwrite"],
  ["자동 할당", "Auto-assign"],
  ["누르는 시간", "Hold time"],
  ["긱 뷰 풋스위치 접근", "Gig View footswitch access"],
  ["템포와 튜너 교환", "Swap Tempo and Tuner"],
  ["동적 레이턴시 보정", "Dynamic latency compensation"],
  ["기본 MIDI 채널", "Base MIDI channel"],
  ["중복 PC 무시", "Ignore duplicate PC"],
  ["꺼짐", "Off"],
  ["MIDI 클록 출력", "MIDI clock out"],
  ["MIDI 클록 입력", "MIDI clock in"],
  ["오프라인", "Offline"],
  ["USB 대기", "USB on standby"],
  ["USB 연결됨", "USB connected"],
  ["USB 미연결", "USB disconnected"],
  ["USB 연결 확인 필요", "Check USB connection"],
  ["USB 연결 중…", "Connecting via USB…"],
  ["프리셋을 읽는 중…", "Loading preset…"],
  ["프리셋 목록을 읽는 중…", "Loading preset directory…"],
  ["폴더 읽는 중…", "Loading folders…"],
  ["캡처 목록 읽는 중…", "Loading captures…"],
  ["이펙터 목록을 불러오는 중…", "Loading effects…"],
  ["이펙터 목록을 불러오지 못했습니다.", "Could not load effects."],
  ["Quad Cortex를 USB로 연결하면 모델 목록이 표시됩니다.", "Connect your Quad Cortex via USB to load the model list."],
  ["다시 불러오기", "Reload"],
  ["폴더 다시 읽기", "Reload folders"],
  ["본체 목록 다시 읽기", "Reload device list"],
  ["본체 목록 미확인", "Device list unavailable"],
  ["항목 없음", "No items"],
  ["처리 중…", "Working…"],
  ["USB 연결", "Connect USB"],
  ["USB 해제", "Disconnect USB"],
  ["연결 안내", "Connection status"],
  ["Cortex Control과 USB 사용 전환", "Switch USB access between Cortex Remote and Cortex Control"],
  ["리모트 디바이스에 접속해 주세요", "Connect to your remote device"],
  ["Quad Cortex 연결을 확인해 주세요", "Check your Quad Cortex connection"],
  ["Quad Cortex를 연결해 주세요", "Connect your Quad Cortex"],
  ["USB 연결을 누르면 본체와 다시 연결합니다.", "Select Connect USB to reconnect to your Quad Cortex."],
  ["USB 케이블과 본체 상태를 확인해 주세요. 연결을 다시 시도하고 있습니다.", "Check the USB cable and your Quad Cortex. Cortex Remote is retrying the connection."],
  ["USB 연결이 끊겼습니다. 다시 연결하면 현재 프리셋과 씬을 불러옵니다.", "USB was disconnected. Reconnect to load the current preset and scene."],
  ["본체 전원을 켜고 USB 데이터 케이블로 연결하면 현재 프리셋을 불러옵니다.", "Power on your Quad Cortex and connect it with a USB data cable to load the current preset."],
  ["설치 시 표시된 키 포함 주소로 여세요.", "Open the link with the access key provided during setup."],
  ["리모트 디바이스와의 네트워크 연결을 확인해 주세요.", "Check your network connection to the remote device."],
  ["언어", "Language"]];
labels.push(["일부 프리셋 폴더를 읽지 못했습니다.","Some preset folders could not be read."],["기존 접속 키","Existing access key"],["연결","Connect"],
  ["리모트 디바이스의 개인 Wi-Fi에 연결한 뒤 고정 주소로 다시 여세요.","Join the device Wi-Fi and reopen its fixed address."],
  ["개인 Wi-Fi에서 이 브라우저를 등록하거나 기존 접속 키로 여세요.","Register this browser on the device Wi-Fi or open your existing access-key link."],
  ["캡처 폴더를 읽지 못했습니다.","Capture folders could not be loaded."],
  ["캡처 목록을 읽지 못했습니다.","The capture list could not be loaded."],
  ["마지막 검사","Last checked"],["미확인","Unverified"],["활성화 불가","Could not enable"]);
const english = new Map(labels);
const korean = new Map(labels.map(([ko,en])=>[en,ko]));

function storedLanguage(key) {
  try {return localStorage.getItem(key)} catch {return null}
}
export function useSettingsLanguage(api) {
  const pendingKey=storageKey+".pending";
  const [language,setLanguage]=useState(()=>storedLanguage(storageKey)==="ko"?"ko":"en");
  const pending=useRef(storedLanguage(pendingKey)), sequence=useRef(0), queue=useRef(Promise.resolve());
  function sync() {
    const id=++sequence.current;
    queue.current=queue.current.then(async ()=>{
      if(id!==sequence.current)return;
      const local=storedLanguage(storageKey);
      const data=pending.current?{value:pending.current}:local?{initial:local}:{};
      const state=await api("settings-language",data);
      if(id!==sequence.current || !state.available || !["ko","en"].includes(state.language))return;
      pending.current=null;
      setLanguage(state.language);
      try {localStorage.setItem(storageKey,state.language);localStorage.removeItem(pendingKey)} catch {}
    }).catch(()=>{ /* Keep the local selection until the device is reachable. */ });
  }
  useEffect(()=>{
    sync();
    window.addEventListener("online",sync);
    window.addEventListener("focus",sync);
    return ()=>{sequence.current++;window.removeEventListener("online",sync);window.removeEventListener("focus",sync)};
  },[api]);
  function changeLanguage(value) {
    setLanguage(value);
    pending.current=value;
    try {localStorage.setItem(storageKey,value);localStorage.setItem(pendingKey,value)} catch {}
    sync();
  }
  function t(text) {
    return (language==="ko"?korean:english).get(text) ?? text;
  }
  return {language,changeLanguage,t};
}
