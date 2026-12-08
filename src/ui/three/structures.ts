// 거대 우주 구조물 모형(0.1.4, 미리 준비)
// 이야기가 진행되며 등장할 수 있는 우주 거주지, 우주 엘리베이터, 다이슨 스웜을 그린다.
// 모두 { obj, tick(dt) } 꼴로 돌려주며, 3D 화면이 장면에 넣고 매 프레임 tick을 부른다.

import * as THREE from 'three';

export interface StructureModel {
  obj: THREE.Object3D;
  tick: (dt: number) => void;
}

const metal = (color = 0xc9d3e0, emissive = 0x000000) => new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.35, emissive });

/**
 * 우주 거주지: 회전하는 바퀴(토러스)와 바큇살, 가운데 축, 햇빛을 들이는 거울.
 * size는 바퀴의 바깥 반지름(월드 단위).
 */
export function habitatModel(size: number): StructureModel {
  const g = new THREE.Group();
  const spin = new THREE.Group();
  const ring = new THREE.Mesh(new THREE.TorusGeometry(size, size * 0.14, 16, 72), metal(0xd7dee8));
  // 바퀴 안쪽의 창(빛나는 띠)
  const glow = new THREE.Mesh(
    new THREE.TorusGeometry(size * 0.9, size * 0.035, 8, 72),
    new THREE.MeshBasicMaterial({ color: 0x9fe8ff, transparent: true, opacity: 0.85 }),
  );
  spin.add(ring, glow);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const spoke = new THREE.Mesh(new THREE.CylinderGeometry(size * 0.035, size * 0.035, size * 1.8, 8), metal(0xaab6c6));
    spoke.rotation.z = a + Math.PI / 2;
    spin.add(spoke);
  }
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(size * 0.16, size * 0.16, size * 0.5, 20), metal(0xbfc9d6));
  hub.rotation.x = Math.PI / 2;
  spin.add(hub);
  g.add(spin);
  // 축을 따라 뻗은 기둥과 거울
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(size * 0.04, size * 0.04, size * 1.4, 8), metal(0x8f9bab));
  mast.rotation.x = Math.PI / 2;
  mast.position.z = size * 0.7;
  const mirror = new THREE.Mesh(
    new THREE.CircleGeometry(size * 0.7, 32),
    new THREE.MeshStandardMaterial({ color: 0xdfe9ff, roughness: 0.15, metalness: 0.9, side: THREE.DoubleSide, emissive: 0x1b2436 }),
  );
  mirror.position.z = size * 1.4;
  mirror.rotation.y = 0.35;
  g.add(mast, mirror);
  // 바퀴 면이 화면을 향하도록 기울여 둔다
  g.rotation.set(-1.05, 0.35, 0);
  return { obj: g, tick: (dt) => (spin.rotation.z += dt * 0.6) };
}

/**
 * 우주 엘리베이터: 행성 표면에서 바깥쪽(dir)으로 뻗은 케이블, 끝의 평형추, 오르내리는 승강기.
 * 반환하는 obj의 원점은 행성 중심이다.
 */
export function elevatorModel(planetR: number, length: number, dir: THREE.Vector3): StructureModel {
  const g = new THREE.Group();
  const d = dir.clone().normalize();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d);
  const thick = Math.max(0.012, planetR * 0.018);
  // 케이블(밑동은 약간 굵게)
  const cable = new THREE.Mesh(
    new THREE.CylinderGeometry(thick * 0.7, thick * 1.4, length, 8),
    new THREE.MeshBasicMaterial({ color: 0xd9e6ff, transparent: true, opacity: 0.9 }),
  );
  cable.quaternion.copy(q);
  cable.position.copy(d.clone().multiplyScalar(planetR + length / 2));
  // 지상 기지(밑동)
  const anchor = new THREE.Mesh(new THREE.CylinderGeometry(thick * 5, thick * 7, thick * 5, 12), metal(0xaab6c6));
  anchor.quaternion.copy(q);
  anchor.position.copy(d.clone().multiplyScalar(planetR + thick * 1.5));
  // 정지궤도 정거장(가운데쯤)과 평형추(끝)
  const station = new THREE.Mesh(new THREE.TorusGeometry(thick * 7, thick * 1.6, 8, 24), metal(0xcfd8e4));
  station.quaternion.copy(q);
  station.rotateX(Math.PI / 2);
  station.position.copy(d.clone().multiplyScalar(planetR + length * 0.62));
  const weight = new THREE.Mesh(new THREE.BoxGeometry(thick * 9, thick * 9, thick * 9), metal(0x9aa6b6));
  weight.quaternion.copy(q);
  weight.position.copy(d.clone().multiplyScalar(planetR + length + thick * 4));
  g.add(cable, anchor, station, weight);
  // 승강기 둘: 하나는 오르고 하나는 내린다
  const climbers: { m: THREE.Mesh; t: number; v: number }[] = [];
  for (let i = 0; i < 2; i++) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(thick * 4, thick * 6, thick * 4), new THREE.MeshBasicMaterial({ color: i ? 0xffd23f : 0x3fd0c9 }));
    m.quaternion.copy(q);
    g.add(m);
    climbers.push({ m, t: i ? 0.8 : 0.1, v: i ? -0.07 : 0.07 });
  }
  const place = () => {
    for (const c of climbers) c.m.position.copy(d.clone().multiplyScalar(planetR + length * c.t));
  };
  place();
  return {
    obj: g,
    tick: (dt) => {
      for (const c of climbers) {
        c.t += c.v * dt;
        if (c.t > 0.95 || c.t < 0.05) {
          c.v = -c.v;
          c.t = Math.max(0.05, Math.min(0.95, c.t));
        }
      }
      place();
    },
  };
}

/**
 * 다이슨 스웜: 항성 둘레의 기울어진 고리 여러 개를 따라 도는 집광판 무리.
 * count는 집광판 수(에너지 생산량에 맞춰 늘린다). 원점은 항성 중심.
 */
/** 0.3.2: 스웜 규모(판 수·고리 수·바깥 고리 반지름 배수) */
export interface SwarmSpec {
  count: number;
  rings: number;
  /** 가장 바깥 고리 반지름(starR의 배수). 가장 안쪽은 1.7 */
  outer: number;
}

/**
 * 0.3.2: 스웜 전력(W, 모든 스웜 거점의 합)에 맞춘 규모. 1e12 W에 약 30장·고리 2개에서
 * 1e15 W 약 440장, 1e18 W 약 1,270장, 1e21 W 2,400장(상한)까지 늘고 고리 범위도 넓어진다.
 * 전력을 모르면(0) 1e15 W로 본다. 0.25자릿수 단위로 끊어 같은 단계면 같은 모형이다.
 */
export function swarmSpec(energyW: number): SwarmSpec {
  const L0 = energyW > 0 ? Math.log10(energyW) : 15;
  const L = Math.round(L0 * 4) / 4;
  const t = Math.max(0, Math.min(1, (L - 12) / 9));
  return {
    count: Math.round(30 + 2370 * Math.pow(t, 1.6)),
    rings: Math.max(2, Math.min(9, Math.round(2 + (L - 12) * 0.8))),
    outer: 1.9 + 1.6 * t,
  };
}

export function dysonSwarmModel(starR: number, spec: SwarmSpec, seed0 = 3): StructureModel {
  const g = new THREE.Group();
  const n = Math.max(12, Math.min(2400, Math.round(spec.count)));
  const rings = Math.max(1, Math.min(9, spec.rings));
  const plate = new THREE.CircleGeometry(starR * 0.045, 6);
  const mat = new THREE.MeshStandardMaterial({ color: 0xffe9a8, emissive: 0x5a3c08, roughness: 0.35, metalness: 0.6, side: THREE.DoubleSide });
  const ringGroups: { grp: THREE.Group; w: number }[] = [];
  let seed = seed0;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const dummy = new THREE.Object3D();
  for (let k = 0; k < rings; k++) {
    const per = Math.max(4, Math.round(n / rings));
    const radius = starR * (1.7 + (k / Math.max(1, rings - 1)) * (spec.outer - 1.7));
    const grp = new THREE.Group();
    grp.rotation.set((rnd() - 0.5) * 2.4, rnd() * Math.PI, (rnd() - 0.5) * 2.4);
    const inst = new THREE.InstancedMesh(plate, mat, per);
    for (let i = 0; i < per; i++) {
      const a = (i / per) * Math.PI * 2 + rnd() * 0.05;
      const rr = radius * (1 + (rnd() - 0.5) * 0.06);
      dummy.position.set(Math.cos(a) * rr, (rnd() - 0.5) * starR * 0.08, Math.sin(a) * rr);
      dummy.lookAt(0, 0, 0); // 집광판이 항성을 향한다
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
    grp.add(inst);
    // 고리 자취(희미한 선)
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 96; i++) {
      const a = (i / 96) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(a) * radius, 0, Math.sin(a) * radius));
    }
    grp.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0xffd23f, transparent: true, opacity: 0.18 })));
    g.add(grp);
    ringGroups.push({ grp, w: 0.25 / (1 + k * 0.4) });
  }
  return {
    obj: g,
    tick: (dt) => {
      for (const r of ringGroups) r.grp.rotateY(r.w * dt);
    },
  };
}

