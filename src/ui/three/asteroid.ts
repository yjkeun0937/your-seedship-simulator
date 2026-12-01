// 큰 소행성 모형(0.1.4)
// 이어 붙인(인덱스) 구면을 만들고, 방향에 따라 매끄럽게 부풀리거나 깎은 뒤
// 크레이터(오목한 바닥과 둥근 둔덕)를 찍는다. 소행성마다 씨앗값과 성질이 달라 모양이 서로 다르다.

import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export interface AsteroidLook {
  seed: number;
  /** 길쭉함(1이면 둥글다) */
  elong: number;
  /** 울퉁불퉁함 0~1 */
  lumpy: number;
  /** 크레이터 수 */
  craters: number;
  /** 콩처럼 한쪽이 오목하게 휜 모양 */
  bean: boolean;
  color: THREE.Color;
  metal: number;
}

/** 이름과 설명으로 생김새를 정한다 */
export function lookFor(id: string, name: string, desc: string): AsteroidLook {
  let seed = 7;
  for (const ch of id) seed = (seed * 31 + ch.charCodeAt(0)) % 2147483647;
  const metal = /금속|쇠/.test(desc + name) ? (/암석/.test(desc) ? 0.2 : 0.35) : 0.03;
  const carbon = /탄소/.test(desc);
  const color = carbon ? new THREE.Color(0x5a534c) : metal > 0.3 ? new THREE.Color(0x9a9ca3) : new THREE.Color(0xa89a84);
  return {
    seed,
    elong: /긴|길쭉/.test(name + desc) ? 1.9 : /둥근/.test(name + desc) ? 1.06 : 1.3,
    lumpy: /둥근/.test(name + desc) ? 0.45 : 0.85,
    craters: /둥근/.test(name + desc) ? 14 : 9,
    bean: /콩/.test(name),
    color,
    metal,
  };
}

export function asteroidGeometry(R: number, look: AsteroidLook): THREE.BufferGeometry {
  let sd = look.seed || 1;
  const rnd = () => ((sd = (sd * 16807) % 2147483647) / 2147483647);
  const randDir = () => {
    const u = rnd() * 2 - 1;
    const t = rnd() * Math.PI * 2;
    const r = Math.sqrt(1 - u * u);
    return new THREE.Vector3(r * Math.cos(t), u, r * Math.sin(t));
  };

  // 매끄러운 굴곡: 여러 방향의 사인파를 겹친다(낮은 주파수일수록 크게)
  const waves = Array.from({ length: 12 }, (_, i) => ({
    d: randDir(),
    f: 0.8 + i * 0.45 + rnd() * 0.5,
    p: rnd() * Math.PI * 2,
    a: (0.2 / Math.pow(1 + i, 1.15)) * look.lumpy,
  }));
  // 크레이터
  const craters = Array.from({ length: look.craters }, () => ({
    c: randDir(),
    r: 0.12 + Math.pow(rnd(), 2) * 0.38, // 각 반지름(라디안 비슷)
    depth: 0.05 + rnd() * 0.07,
  }));

  let geo: THREE.BufferGeometry = new THREE.IcosahedronGeometry(1, 28) // 세부 단계는 선형 분할이라 크게 잡는다;
  geo.deleteAttribute('normal');
  geo.deleteAttribute('uv');
  geo = mergeVertices(geo);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const v = new THREE.Vector3();
  const base = look.color;
  for (let k = 0; k < pos.count; k++) {
    v.fromBufferAttribute(pos, k).normalize();
    let h = 1;
    for (const w of waves) h += w.a * Math.sin(w.f * v.dot(w.d) * Math.PI + w.p);
    let shade = 0;
    for (const cr of craters) {
      const ang = Math.acos(Math.max(-1, Math.min(1, v.dot(cr.c))));
      const x = ang / cr.r;
      if (x < 1) {
        h -= cr.depth * (1 - x * x); // 오목한 바닥
        shade -= 0.12 * (1 - x);
      }
      // 가장자리 둔덕
      const rim = Math.exp(-Math.pow((x - 1) / 0.22, 2));
      h += cr.depth * 0.35 * rim;
      shade += 0.06 * rim;
    }
    const p = v.clone().multiplyScalar(h);
    p.x *= look.elong;
    p.y *= 0.85;
    if (look.bean) p.z -= 0.28 * (1 - (p.x / look.elong) ** 2); // 한쪽이 오목하게 휜다
    pos.setXYZ(k, p.x * R, p.y * R, p.z * R);
    // 색: 약간의 얼룩 + 크레이터 그늘
    const mott = 0.06 * Math.sin(v.x * 9 + look.seed) * Math.sin(v.y * 7 - look.seed * 0.3) + 0.04 * Math.sin(v.z * 13);
    const f = Math.max(0.55, Math.min(1.2, 1 + shade + mott));
    colors[k * 3] = base.r * f;
    colors[k * 3 + 1] = base.g * f;
    colors[k * 3 + 2] = base.b * f;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

export function asteroidMaterial(look: AsteroidLook): THREE.Material {
  return new THREE.MeshStandardMaterial({ vertexColors: true, roughness: look.metal > 0.3 ? 0.55 : 0.95, metalness: look.metal });
}
