import {useEffect, useState} from "react";

export const remoteFeatures = [
  ["performanceLock", "공연 잠금", "Performance lock"],
  ["modelHint", "원본 모델 안내", "Original model hints"],
  ["modelPhoto", "안내에 장비 사진 표시", "Gear photos in model hints"],
  ["meters", "상단 입출력 미터", "Header input and output meters"],
  ["pairCpu", "그리드 행별 CPU 합계", "CPU totals for each grid pair"],
  ["syncGigView", "쿼드코텍스 긱뷰 화면 동기화", "Sync Gig View with Quad Cortex"],
  ["probe", "플러그인 보유 여부 검사", "Plugin availability check"],
  ["tribute", "Neural DSP 감사 메시지", "Neural DSP tribute"],
];

const key = "cortex.remote.features";
function read() {
  let stored;
  try { stored = JSON.parse(localStorage.getItem(key)); } catch {}
  return Object.fromEntries(remoteFeatures.map(([id]) => [id, id === "performanceLock" ? stored?.[id] === true : stored?.[id] !== false]));
}
export function useRemoteFeatures() {
  const [features, setFeatures] = useState(read);
  useEffect(() => {
    function sync(e) { if (!e.key || e.key === key) setFeatures(read()); }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  function changeFeature(id, enabled) {
    let next = {...features, [id]: enabled};
    try {
      next = {...read(), [id]: enabled};
      localStorage.setItem(key, JSON.stringify(next));
    } catch {}
    setFeatures(next);
  }
  return {features, changeFeature};
}
