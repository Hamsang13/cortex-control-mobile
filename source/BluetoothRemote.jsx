import React, {useState} from "react";
import {connectBluetooth} from "./bleTransport";

export default function BluetoothRemote({children}) {
  const [online,setOnline]=useState(false), [busy,setBusy]=useState(false);
  const [key,setKey]=useState(""), [message,setMessage]=useState("");
  const supported=window.isSecureContext && !!navigator.bluetooth?.requestDevice && !!crypto.subtle;
  async function connect(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);setMessage("리모트 디바이스를 선택하세요.");
    try {
      await connectBluetooth(key,()=>{
        setOnline(false);setMessage("연결이 끊겼습니다. 리모트 디바이스에 다시 연결하세요.");
      });
      setKey("");setMessage("");setOnline(true);
    } catch(error) {setMessage("연결 실패 · "+error.message);}
    finally {setBusy(false);}
  }
  if (online) return children;
  return <main className="ble-remote"><h1>Cortex Remote · Bluetooth</h1>
    {supported ? <form onSubmit={connect}><label>리모트 접속 키
      <input type="password" autoComplete="off" required disabled={busy} value={key} onChange={e=>setKey(e.target.value)}/>
    </label><button disabled={busy || !key}>리모트 디바이스 연결</button></form>
    : <p>{window.isSecureContext?"이 브라우저에서는 Bluetooth 연결을 사용할 수 없습니다. Wi-Fi로 접속하거나 Web Bluetooth 지원 브라우저를 사용하세요.":"Bluetooth 연결에는 신뢰된 HTTPS 주소가 필요합니다."}</p>}
    <p role="status">{message}</p><p>Wi-Fi로 돌아가려면 리모트 디바이스 네트워크에서 기존 리모트 즐겨찾기를 여세요.</p>
  </main>;
}
