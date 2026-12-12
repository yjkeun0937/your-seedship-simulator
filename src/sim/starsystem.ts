// 항성계 만들기(0.3.1): 케이론 프리셋과 무작위 생성.
// 숫자는 '그럴듯한 하드 SF'를 위한 근사다(실제 행성 형성 모형이 아니다). 기획서 '시작 조건 ① 항성계'와
// '항성계 파생값과 행성 등급'을 따른다. 같은 seed는 같은 항성계를 만든다(내부용, 플레이어에게 보이지 않는다).
//   - 항성: 분광형(F·G·K·M)에서 질량, 광도(질량-광도 관계), 플레어 활동성, 금속 함량
//   - 거주 가능 영역 ≈ √광도 AU, 설선 ≈ 2.7 × √광도 AU
//   - 행성 반지름은 표면 중력에 비례(지구 밀도 근사), 지표 → 궤도 Δv ≈ 7.9 km/s × 중력 + 대기·손실
//   - 폐열 상한 = 그 천체가 흡수하는 별빛의 0.1%(케이론 새터 1.2e14 W와 같은 식)
//   - 행성 등급: 마스크 행성(호흡만 불가) / 압력복 행성 / 공격적 행성

import sample from '../data/keiron-system.json';

/** 천체 종류(0.3.3 core/types에서 옮김) */
export type BodyKind = '항성' | '행성' | '위성' | '소행성대' | '가스 행성' | '얼음 행성';

export interface Body {
  id: string;
  name: string;
  kind: BodyKind;
  /** 궤도 장반경(AU). 위성은 모천체 값을 따른다. */
  orbitAU?: number;
  /** 소행성대는 [안쪽, 바깥쪽] */
  orbitRangeAU?: [number, number];
  parent?: string;
  /** 거주 가능성이 있는 천체 */
  habitable?: boolean;
  /** 화면에 작게 보여 줄 천체 종류(예: '지구형 행성', '수성형 행성') */
  typeLabel: string;
  desc: string;
  /** 소행성대의 큰 소행성처럼 기지가 들어설 수 있는 이름 있는 작은 천체 */
  features?: Feature[];
}

export interface Feature {
  id: string;
  name: string;
  kind: '큰 소행성';
  desc: string;
}

export interface Star {
  name: string;
  type: string;
  massSun: number;
  lumSun: number;
  desc: string;
}

export type BodyEnv = Record<string, number | string>;

export type StarType = 'F' | 'G' | 'K' | 'M';
export type PlanetClass = '마스크 행성' | '압력복 행성' | '공격적 행성' | '대기 없음' | '거대 행성';

/** 천체별 물리 보조값(세계 설정 world.bodies) */
export interface BodyPhys {
  gravity_g?: number;
  dv_surface_orbit_kms?: number;
  resources?: string[];
  heat_cap_W?: number;
  /** 0.3.1: 지표 농경 가능 면적(km²) */
  arable_km2?: number;
  /** 0.3.1: 행성 등급 */
  class?: PlanetClass;
  /** 지구 대비 받는 별빛 */
  flux_earth?: number;
  note?: string;
}

export interface Indicators {
  거주성: number;
  자원: number;
  에너지: number;
  접근성: number;
  안전: number;
  확장성: number;
}

export interface SystemSpec {
  /** 'keiron' 또는 'rand-<seed>' */
  id: string;
  preset?: 'keiron';
  seed?: number;
  star: Star & { flare: string; metal: number };
  bodies: Body[];
  phys: Record<string, BodyPhys>;
  /** 도착 당시 환경(바뀌는 값은 상태 environment로 시작한다) */
  env: Record<string, BodyEnv>;
  /** 프리셋은 거리가 정해져 있다(광년). 무작위 항성계는 항해 기간으로 정한다 */
  distanceLy?: number;
  /** 첫 거주지를 둘 천체 */
  home: string;
  indicators: Indicators;
  /** 직접 설정한 항성계(v0.16.3) */
  custom?: boolean;
}

// ---------------------------------------------------------------- 난수

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const between = (r: () => number, a: number, b: number) => a + (b - a) * r();
const pick = <T>(r: () => number, arr: T[]): T => arr[Math.floor(r() * arr.length)];
const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

// ---------------------------------------------------------------- 이름

const STAR_NAMES = ['하랑', '이오란', '벨라린', '나리온', '소렌', '아르케', '타비스', '엘로아', '미하르', '카이로', '루미엔', '세레스', '오리안', '다니엘라', '시온', '라헬'];
const PLANET_NAMES: [string, string][] = [
  ['누리', 'nuri'], ['가람', 'garam'], ['한울', 'hanul'], ['너울', 'neoul'], ['여울', 'yeoul'], ['아라', 'ara'], ['마루', 'maru'], ['하늬', 'hanui'],
  ['윤슬', 'yunseul'], ['노을', 'noeul'], ['이랑', 'irang'], ['다솜', 'dasom'], ['보람', 'boram'], ['미리내', 'mirinae'], ['가온', 'gaon'], ['라온', 'raon'],
  ['해솔', 'haesol'], ['늘봄', 'neulbom'], ['단비', 'danbi'], ['새벽', 'saebyeok'], ['들샘', 'deulsaem'], ['소담', 'sodam'], ['타래', 'tarae'], ['빛길', 'bitgil'],
];
const MOON_NAMES: [string, string][] = [
  ['징검', 'jinggeom'], ['받침', 'batchim'], ['버금', 'beogeum'], ['곁', 'gyeot'], ['길동무', 'gildongmu'], ['등불', 'deungbul'], ['반디', 'bandi'], ['이슬', 'iseul'],
  ['서리', 'seori'], ['싸라기', 'ssaragi'], ['눈꽃', 'nunkkot'], ['수정', 'sujeong'], ['조약', 'joyak'], ['디딤돌', 'didimdol'], ['살얼음', 'sareoreum'], ['한톨', 'hantol'],
];
const BELT_NAMES: [string, string][] = [['모래톱', 'moraetop'], ['돌무리', 'dolmuri'], ['자갈목', 'jagalmok']];
const ASTEROID_NAMES: [string, string][] = [['무쇠', 'musoe'], ['숯돌', 'sutdol'], ['조각달', 'jogakdal'], ['콩알', 'kongal'], ['차돌', 'chadol'], ['몽돌', 'mongdol'], ['검댕', 'geomdaeng'], ['길쭉이', 'giljjugi']];

// ---------------------------------------------------------------- 물리 근사

const EARTH_R_KM = 6371;
const SOLAR_W = 3.828e26;
const AU_M = 1.496e11;

export function starLum(type: StarType, mass: number): number {
  return type === 'M' ? 0.23 * Math.pow(mass, 2.3) : Math.pow(mass, 4);
}

/** 지표 → 궤도 Δv(km/s): 궤도 속도(반지름 ∝ 중력) + 대기·중력 손실 */
export function dvSurfaceOrbit(g: number, atmosphere: boolean): number {
  return round(7.9 * g + (g > 0.3 ? 1.5 : 0.7) * (atmosphere ? 1 : 0.8), 1);
}

/** 폐열 상한(W): 그 천체가 흡수하는 별빛의 0.1% */
export function heatCap(lumSun: number, au: number, g: number, albedo = 0.3): number {
  const R = EARTH_R_KM * 1000 * g;
  const flux = (lumSun * SOLAR_W) / (4 * Math.PI * (au * AU_M) ** 2);
  return Number((flux * Math.PI * R * R * (1 - albedo) * 1e-3).toPrecision(2));
}

// ---------------------------------------------------------------- 케이론 프리셋

type SampleShape = { system: { star: Star; bodies: Body[] }; start: { distanceLy: number } };
const SAMPLE = sample as unknown as SampleShape;

export function keironSystem(): SystemSpec {
  const bodies = structuredClone(SAMPLE.system.bodies);
  const star = { ...structuredClone(SAMPLE.system.star), flare: '높음', metal: 1 };
  const phys: Record<string, BodyPhys> = {
    bulssi: { gravity_g: 0.38, dv_surface_orbit_kms: 3.6, resources: ['금속', '규산염'], class: '대기 없음', flux_earth: 7.1, heat_cap_W: heatCap(0.41, 0.24, 0.38), note: '햇빛이 새터의 7배' },
    saeter: { gravity_g: 1.0, dv_surface_orbit_kms: 9.4, resources: ['물', '현무암', '해저 황화물', '해수 원소'], heat_cap_W: 1.2e14, class: '마스크 행성', flux_earth: 1.01, arable_km2: 3.6e7 },
    didim: { gravity_g: 0.1, dv_surface_orbit_kms: 1.5, resources: ['사장암', '티타늄철석'], class: '대기 없음' },
    gravel: { resources: ['금속(안쪽)', '암석', '탄소질(바깥쪽)'] },
    mir: { resources: ['휘발성', '헬륨-3'], class: '거대 행성' },
    goyo: { resources: ['물얼음', '메탄', '암모니아'], class: '거대 행성' },
  };
  const env = { saeter: { pressure_bar: 1.2, n2_pct: 95, co2_pct: 4, o2_pct: 0, temp_c: 21, ocean_pct: 72, ozone: '없음', life: '없음' } };
  const spec: SystemSpec = { id: 'keiron', preset: 'keiron', star, bodies, phys, env, distanceLy: SAMPLE.start.distanceLy, home: 'saeter', indicators: zeroInd() };
  spec.indicators = indicatorsOf(spec);
  return spec;
}

const zeroInd = (): Indicators => ({ 거주성: 0, 자원: 0, 에너지: 0, 접근성: 0, 안전: 0, 확장성: 0 });

// ---------------------------------------------------------------- 무작위 생성

export interface GenOptions {
  starType?: StarType | 'any';
  /** 거주 영역 행성: 상관없음 / 반드시 / 없음 */
  habitable?: 'any' | 'yes' | 'no';
}

const STAR_RANGE: Record<StarType, { mass: [number, number]; flare: [string, number][]; desc: string }> = {
  F: { mass: [1.1, 1.4], flare: [['낮음', 0.8], ['보통', 0.2]], desc: '태양보다 크고 밝은 흰빛 별. 자외선이 강하고 수명이 짧은 편이다' },
  G: { mass: [0.85, 1.1], flare: [['낮음', 0.6], ['보통', 0.4]], desc: '태양과 비슷한 노란 별' },
  K: { mass: [0.6, 0.85], flare: [['보통', 0.55], ['높음', 0.45]], desc: '태양보다 조금 작고 어두운 주황색 별' },
  M: { mass: [0.2, 0.55], flare: [['높음', 0.45], ['매우 높음', 0.55]], desc: '작고 어두운 붉은 왜성. 행성이 별에 바짝 붙어 돌고 플레어가 거세다' },
};

export function randomSeed(): number {
  return Math.floor(Math.random() * 2 ** 31);
}

export function generateSystem(seed: number, opts: GenOptions = {}): SystemSpec {
  const r = mulberry32(seed);
  // 별
  const type: StarType = opts.starType && opts.starType !== 'any' ? opts.starType : (() => {
    const x = r();
    return x < 0.12 ? 'F' : x < 0.4 ? 'G' : x < 0.72 ? 'K' : 'M';
  })();
  const sr = STAR_RANGE[type];
  const mass = round(between(r, sr.mass[0], sr.mass[1]), 2);
  const lum = round(starLum(type, mass), 3);
  const sub = Math.min(9, Math.max(0, Math.round(((sr.mass[1] - mass) / (sr.mass[1] - sr.mass[0])) * 9)));
  let fx = r();
  let flare = sr.flare[0][0];
  for (const [f, w] of sr.flare) {
    if (fx < w) {
      flare = f;
      break;
    }
    fx -= w;
  }
  const metal = round(between(r, 0.3, 1.6), 2);
  const starName = pick(r, STAR_NAMES);
  const star = {
    name: starName,
    type: `${type}${sub}V`,
    massSun: mass,
    lumSun: lum,
    desc: `${sr.desc}. 플레어 활동 ${flare}.${metal < 0.6 ? ' 무거운 원소가 적은 별이다.' : metal > 1.3 ? ' 무거운 원소가 많은 별이다.' : ''}`,
    flare,
    metal,
  };
  const hz = Math.sqrt(lum);
  const snow = 2.7 * Math.sqrt(lum);

  // 궤도 자리: 등비수열(비율 1.45~1.9)
  const slots: number[] = [];
  let a = Math.max(0.03, 0.3 * hz * between(r, 0.8, 1.25));
  const n = 5 + Math.floor(r() * 4);
  for (let i = 0; i < n; i++) {
    slots.push(round(a, 3));
    a *= between(r, 1.5, 2.0);
  }
  // 거주 영역 행성
  const wantHab = opts.habitable === 'yes' || (opts.habitable !== 'no' && r() < 0.8);
  let hzIdx = slots.reduce((best, x, i) => (Math.abs(Math.log(x / hz)) < Math.abs(Math.log(slots[best] / hz)) ? i : best), 0);
  if (wantHab) slots[hzIdx] = round(hz * between(r, 0.92, 1.15), 3);
  else if (Math.abs(Math.log(slots[hzIdx] / hz)) < 0.3) slots[hzIdx] = round(slots[hzIdx] * (slots[hzIdx] < hz ? 0.65 : 1.6), 3);
  slots.sort((x, y) => x - y);
  hzIdx = slots.findIndex((x) => Math.abs(Math.log(x / hz)) < 0.2);

  const used = new Set<string>();
  const takeName = (pool: [string, string][]): [string, string] => {
    const free = pool.filter(([, id]) => !used.has(id));
    const p = free.length ? pick(r, free) : [`천체${used.size + 1}`, `b${used.size + 1}`] as [string, string];
    used.add(p[1]);
    return p;
  };
  const bodies: Body[] = [];
  const phys: Record<string, BodyPhys> = {};
  const env: Record<string, BodyEnv> = {};
  let beltDone = false;
  let giants = 0;

  slots.forEach((au, i) => {
    const flux = round(lum / (au * au), 3);
    const teq = 278 * Math.pow(flux, 0.25) - 273;
    // 설선 바로 안쪽 또는 첫 거대 행성 앞에는 소행성대가 놓이기 쉽다
    if (!beltDone && au > snow * 0.45 && au < snow * 1.3 && i !== hzIdx && r() < 0.7) {
      beltDone = true;
      const [bname, bid] = takeName(BELT_NAMES);
      const nf = 2 + Math.floor(r() * 3);
      const kinds = ['금속', '탄소질', '둥근 암석', '길쭉한 금속·암석'];
      const feats: Feature[] = [];
      for (let k = 0; k < nf; k++) {
        const [fname, fid] = takeName(ASTEROID_NAMES);
        const kind = kinds[(k + Math.floor(r() * 4)) % kinds.length];
        const size = Math.round(between(r, 8, 45));
        const desc = kind === '금속' ? `지름 ${size} km의 금속 소행성.` : kind === '탄소질' ? `지름 ${size} km의 탄소질 소행성. 물과 탄소가 많다.` : kind === '둥근 암석' ? `지름 ${size} km의 둥근 암석 소행성.` : `길이 ${size} km의 길쭉한 금속·암석 소행성.`;
        feats.push({ id: fid, name: fname, kind: '큰 소행성', desc });
      }
      const range: [number, number] = [round(au * 0.82, 2), round(au * 1.25, 2)];
      bodies.push({ id: bid, name: bname, kind: '소행성대', orbitRangeAU: range, typeLabel: '소행성대', desc: `${range[0]}~${range[1]} AU의 소행성대. ${au < snow ? '안쪽은 금속, 바깥쪽은 탄소질.' : '얼음과 탄소질이 많다.'}`, features: feats });
      phys[bid] = { resources: au < snow ? ['금속(안쪽)', '암석', '탄소질(바깥쪽)'] : ['탄소질', '물얼음', '암석'] };
      return;
    }
    const [name, id] = takeName(PLANET_NAMES);
    if (au >= snow) {
      // 거대 행성
      const gas = giants === 0 ? r() < 0.75 : r() < 0.4;
      giants++;
      const mj = gas ? round(between(r, 0.2, 2.5), 1) : round(between(r, 0.04, 0.08), 2);
      bodies.push({
        id, name, kind: gas ? '가스 행성' : '얼음 행성', orbitAU: round(au, 2),
        typeLabel: gas ? '목성형 가스 행성' : '해왕성형 얼음 거인',
        desc: gas ? `목성 질량의 ${mj}배인 가스 행성. 휘발성 물질과 헬륨-3.` : `얼음 거인. 물얼음, 메탄, 암모니아.`,
      });
      phys[id] = { resources: gas ? ['휘발성', '헬륨-3'] : ['물얼음', '메탄', '암모니아'], class: '거대 행성' };
      // 얼음 위성
      const nm = gas ? 1 + Math.floor(r() * 3) : Math.floor(r() * 2);
      for (let k = 0; k < nm; k++) {
        const [mn, mid] = takeName(MOON_NAMES);
        const g = round(between(r, 0.08, 0.16), 2);
        bodies.push({ id: mid, name: mn, kind: '위성', parent: id, typeLabel: '얼음 위성', desc: `${name}의 얼음 위성. 중력 ${g}G. 두꺼운 얼음 아래 바다가 있을 수 있다.` });
        phys[mid] = { gravity_g: g, dv_surface_orbit_kms: dvSurfaceOrbit(g, false), resources: ['물얼음', '암모니아', '규산염'], class: '대기 없음' };
      }
      return;
    }
    // 암석 행성
    const isHz = i === hzIdx;
    const g = round(isHz ? between(r, 0.55, 1.35) : Math.exp(between(r, Math.log(0.25), Math.log(1.2))), 2);
    let kind: Body['kind'] = '행성';
    let typeLabel = '암석 행성';
    let desc = '';
    let cls: PlanetClass = '대기 없음';
    let atmosphere = false;
    let arable: number | undefined;
    const resources: string[] = [];
    if (isHz) {
      atmosphere = true;
      const p = round(Math.exp(opts.habitable === 'yes' ? between(r, Math.log(0.6), Math.log(3)) : between(r, Math.log(0.15), Math.log(5))), 2);
      const co2 = Math.round(between(r, 1, 14));
      const n2 = 100 - co2 - Math.round(between(r, 0, 3));
      const ocean = Math.round(between(r, 15, 88));
      const temp = Math.round(teq + 12 * Math.log2(1 + p) + co2 * 0.6);
      const life = r() < 0.15 ? '미생물 매트' : '없음';
      const o2 = life === '없음' ? 0 : round(between(r, 0.1, 2), 1);
      cls = temp > 55 || p > 8 ? '공격적 행성' : p < 0.3 || temp < -25 ? '압력복 행성' : '마스크 행성';
      typeLabel = ocean >= 40 ? (temp < -5 ? '얼음 덮인 바다 행성' : '지구형 바다 행성') : '사막형 행성';
      const habitable = ocean >= 40 && temp > -5 && temp < 45;
      if (habitable) bodies.push({ id, name, kind, orbitAU: round(au, 3), habitable: true, typeLabel, desc: '' });
      else bodies.push({ id, name, kind, orbitAU: round(au, 3), typeLabel, desc: '' });
      desc = `${g}G, 대기 ${p} bar(질소 ${n2}%, 이산화탄소 ${co2}%), 산소 ${o2 ? `${o2}%` : '없음'}, 바다 ${ocean}%, 평균 ${temp}°C. ${life === '없음' ? '생명은 없다.' : '바다와 갯벌에 미생물 매트가 산다.'}${type === 'M' ? ' 조석 고정되어 낮과 밤의 반구가 갈린다.' : ''}`;
      bodies[bodies.length - 1].desc = desc;
      env[id] = { pressure_bar: p, n2_pct: n2, co2_pct: co2, o2_pct: o2, temp_c: temp, ocean_pct: ocean, ozone: o2 > 0.5 ? '얇음' : '없음', life };
      const area = 4 * Math.PI * (EARTH_R_KM * g) ** 2;
      arable = Number((area * (1 - ocean / 100) * (temp > 0 && temp < 32 ? 0.3 : 0.1)).toPrecision(2));
      resources.push('물', '현무암', ...(ocean >= 40 ? ['해저 황화물', '해수 원소'] : ['지하 얼음', '규산염']));
    } else if (flux > 1.5) {
      if (g < 0.5 || flux > 4) {
        typeLabel = '수성형 행성';
        desc = `수성형 암석 행성. 받는 햇빛이 지구의 ${round(flux, 1)}배라 집광 발전에 좋다.`;
        resources.push('금속', '규산염');
      } else {
        typeLabel = '금성형 온실 행성';
        atmosphere = true;
        cls = '공격적 행성';
        desc = `두꺼운 이산화탄소 대기에 덮인 뜨거운 행성. 지표 ${Math.round(teq + 300)}°C.`;
        resources.push('이산화탄소', '황', '규산염');
      }
      bodies.push({ id, name, kind, orbitAU: round(au, 3), typeLabel, desc });
    } else {
      typeLabel = g < 0.45 ? '화성형 행성' : '차가운 암석 행성';
      atmosphere = g >= 0.45 && r() < 0.5;
      if (atmosphere) cls = '압력복 행성';
      desc = `${g}G의 차가운 암석 행성. ${atmosphere ? '얇은 이산화탄소 대기, ' : '대기가 거의 없고, '}평균 ${Math.round(teq)}°C. 지하에 얼음이 있다.`;
      resources.push('규산염', '금속 산화물', '지하 얼음');
      bodies.push({ id, name, kind, orbitAU: round(au, 3), typeLabel, desc });
    }
    if (metal < 0.6) resources.push('금속 적음');
    phys[id] = {
      gravity_g: g,
      dv_surface_orbit_kms: dvSurfaceOrbit(g, atmosphere),
      resources,
      heat_cap_W: heatCap(lum, au, g),
      class: cls,
      flux_earth: flux,
      ...(arable ? { arable_km2: arable } : {}),
    };
    // 암석 위성
    const nm = isHz ? (r() < 0.65 ? 1 + Math.floor(r() * 2) : 0) : g > 0.6 && r() < 0.35 ? 1 : 0;
    for (let k = 0; k < nm; k++) {
      const [mn, mid] = takeName(MOON_NAMES);
      const mg = round(between(r, 0.05, 0.18), 2);
      bodies.push({ id: mid, name: mn, kind: '위성', parent: id, typeLabel: '암석 위성', desc: `${name}의 위성. 중력 ${mg}G라 궤도로 물자를 올리기 쉽다.` });
      phys[mid] = { gravity_g: mg, dv_surface_orbit_kms: dvSurfaceOrbit(mg, false), resources: ['사장암', '티타늄철석'], class: '대기 없음' };
    }
  });

  const spec: SystemSpec = { id: `rand-${seed}`, seed, star, bodies, phys, env, home: '', indicators: zeroInd() };
  spec.home = pickHome(spec);
  spec.indicators = indicatorsOf(spec);
  return spec;
}

// ---------------------------------------------------------------- 첫 거주지와 지표

const CLASS_SCORE: Record<PlanetClass, number> = { '마스크 행성': 0.75, '압력복 행성': 0.4, '공격적 행성': 0.18, '대기 없음': 0.25, '거대 행성': 0 };

/** 천체 하나의 거주성(0~1) */
export function habitability(spec: SystemSpec, id: string): number {
  const b = spec.bodies.find((x) => x.id === id);
  const ph = spec.phys[id];
  if (!b || !ph || b.kind === '소행성대' || ph.class === '거대 행성' || b.kind === '가스 행성' || b.kind === '얼음 행성') return 0;
  let s = CLASS_SCORE[ph.class ?? '대기 없음'];
  const e = spec.env[id];
  if (ph.class === '마스크 행성' && e) {
    const t = Number(e.temp_c ?? 15);
    s += 0.12 - Math.min(0.2, Math.abs(t - 17) / 120);
    s += Number(e.ocean_pct ?? 0) >= 30 ? 0.06 : -0.04;
    if (Number(e.o2_pct ?? 0) > 0) s += 0.04;
  }
  const g = ph.gravity_g ?? 1;
  s -= Math.min(0.2, Math.abs(Math.log(g)) * 0.15);
  if (b.kind === '위성') s -= 0.05;
  return clamp01(s);
}

export function pickHome(spec: SystemSpec): string {
  let best = '';
  let bs = -1;
  for (const b of spec.bodies) {
    const s = habitability(spec, b.id);
    if (s > bs) {
      bs = s;
      best = b.id;
    }
  }
  return best || spec.bodies[0]?.id || 'star';
}

export function indicatorsOf(spec: SystemSpec): Indicators {
  const home = spec.home;
  const hab = habitability(spec, home);
  const res = new Set(Object.values(spec.phys).flatMap((p) => p.resources ?? []).filter((x) => x !== '금속 적음'));
  const belt = spec.bodies.some((b) => b.kind === '소행성대');
  const giants = spec.bodies.filter((b) => b.kind === '가스 행성' || b.kind === '얼음 행성').length;
  const moons = spec.bodies.filter((b) => b.kind === '위성').length;
  const homeMoons = spec.bodies.filter((b) => b.parent === home).length;
  const metal = spec.star.metal ?? 1;
  const resource = clamp01(res.size / 22 + (belt ? 0.12 : 0) + (metal < 0.6 ? -0.2 : metal > 1.3 ? 0.08 : 0));
  const inner = spec.bodies.some((b) => (spec.phys[b.id]?.flux_earth ?? 0) > 3);
  const energy = clamp01(0.55 + 0.25 * Math.log10(Math.max(spec.star.lumSun, 1e-3) / 0.4) + (inner ? 0.08 : 0));
  const dv = spec.phys[home]?.dv_surface_orbit_kms ?? 9;
  const access = clamp01(1 - (dv - 2) / 14 + (homeMoons ? 0.15 : 0));
  const flareS: Record<string, number> = { 낮음: 0.85, 보통: 0.7, 높음: 0.5, '매우 높음': 0.3 };
  const safety = clamp01((flareS[spec.star.flare] ?? 0.6) + (giants ? 0.1 : -0.05) - (spec.star.type.startsWith('M') ? 0.05 : 0));
  const expansion = clamp01(0.15 * Math.min(moons, 4) + (belt ? 0.25 : 0) + 0.15 * Math.min(giants, 2));
  const r2 = (v: number) => Math.round(v * 100) / 100;
  return { 거주성: r2(hab), 자원: r2(resource), 에너지: r2(energy), 접근성: r2(access), 안전: r2(safety), 확장성: r2(expansion) };
}

/** 항성계 한 줄 요약(설정 화면·로그용) */
export function systemSummary(spec: SystemSpec): string {
  const home = spec.bodies.find((b) => b.id === spec.home);
  const cls = spec.phys[spec.home]?.class;
  return `${spec.star.name}(${spec.star.type}) · 천체 ${spec.bodies.filter((b) => b.kind !== '위성').length}개, 위성 ${spec.bodies.filter((b) => b.kind === '위성').length}개 · 첫 거주 후보 ${home?.name ?? '-'}(${home?.typeLabel ?? '-'}${cls ? `, ${cls}` : ''})`;
}
