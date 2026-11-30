import React from "react";
import photos from "./model-photos.json";
import {photoGear} from "./modelOrigins.mjs";

export function ModelPhoto({original}) {
  const photo = photos[photoGear(original)];
  if (!photo) return null;
  return <img className="model-photo" width="38" height="38" src={photo.data}
    decoding="async" alt="" draggable={false}/>;
}

export function ModelPhotoCredits({language}) {
  const ko = language === "ko";
  return <details className="model-photo-credits">
    <summary>{ko ? "장비 사진 출처" : "Gear photo credits"}</summary>
    <p>{ko ? "사진은 축소하고 제품 윤곽에 맞춰 표시했습니다. 각 사진에는 원본 라이선스가 적용됩니다." : "Photos are resized and framed to the product outline. Each photo retains its original license."}</p>
    <ul>{Object.entries(photos).map(([gear, p])=><li key={gear}>
      <a href={p.source} target="_blank" rel="noreferrer">{gear}</a> · {p.author} · {p.licenseUrl
        ? <a href={p.licenseUrl} target="_blank" rel="noreferrer">{p.license}</a> : p.license}
    </li>)}</ul>
  </details>;
}
