// 항성계 직접 설정(v0.16.3): 케이론·무작위로 만든 항성계를 천체 단위로 고치는 순수 함수.
// 화면(ui/starEditView)은 이 함수들로만 항성계를 바꾼다. 결과 SystemSpec은 판 설정(SimOptions.customSpec)에 그대로 담긴다.
//
// 규칙
//  - 원본은 건드리지 않고 복사본(cloneSpec)을 고친다.
//  - 궤도·중력·별을 바꾸면 별빛·폐열·궤도까지 Δv를 다시 계산한다(rederive). 그 뒤 직접 고친 값은 다음 재계산 전까지 유지된다.
//  - 큰 소행성의 설명 문장은 종류·크기에서 만든다(세계 만들기가 문장에서 종류·크기를 읽는다).
//  - validateSpec이 오류(시작할 수 없음)와 주의(시작은 되지만 이상함)를 나눠 돌려준다.

import {
  dvSurfaceOrbit, heatCap, indicatorsOf, pickHome, starLum,
  type Body, type BodyEnv, type BodyKind, type BodyPhys, type PlanetClass, type StarType, type SystemSpec,
} from './starsystem';

const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
const EARTH_R_KM = 6371;

export const cloneSpec = (spec: SystemSpec): SystemSpec => structuredClone(spec);

/** 새로 더할 수 있는 천체 */
export type NewKind = 'rocky' | 'habitable' | 'gas' | 'ice' | 'moon' | 'belt' | 'asteroid';
export const NEW_KINDS: { kind: NewKind; label: string; needs?: 'parent' | 'belt' }[] = [
  { kind: 'rocky', label: '암석 행성' },
  { kind: 'habitable', label: '거주 가능 행성(대기·바다)' },
  { kind: 'gas', label: '가스 행성' },
  { kind: 'ice', label: '얼음 행성(해왕성형)' },
  { kind: 'moon', label: '위성', needs: 'parent' },
  { kind: 'belt', label: '소행성대' },
  { kind: 'asteroid', label: '큰 소행성', needs: 'belt' },
];

export const CLASSES: PlanetClass[] = ['마스크 행성', '압력복 행성', '공격적 행성', '대기 없음'];
export const STAR_TYPES: StarType[] = ['F', 'G', 'K', 'M'];
export const FLARES = ['낮음', '보통', '높음', '매우 높음'];
export const ASTEROID_KINDS = ['금속', '탄소질', '둥근 암석', '길쭉한 금속·암석'] as const;
export type AsteroidKind = (typeof ASTEROID_KINDS)[number];

export const isGiant = (b: Body) => b.kind === '가스 행성' || b.kind === '얼음 행성';
export const isRockyPlanet = (b: Body) => b.kind === '행성';
/** 대기 환경 값을 갖는 행성 등급 */
export const hasAtmoClass = (c?: PlanetClass) => c === '마스크 행성' || c === '압력복 행성' || c === '공격적 행성';

export function hzOf(spec: SystemSpec): number {
  return Math.sqrt(spec.star.lumSun);
}
export function snowOf(spec: SystemSpec): number {
  return 2.7 * Math.sqrt(spec.star.lumSun);
}

/** 천체의 궤도 거리(AU). 위성은 모천체, 큰 소행성은 소행성대 */
export function auOf(spec: SystemSpec, id: string): number {
  const b = spec.bodies.find((x) => x.id === id);
  if (!b) return hzOf(spec);
  if (b.parent) return auOf(spec, b.parent);
  if (b.orbitRangeAU) return (b.orbitRangeAU[0] + b.orbitRangeAU[1]) / 2;
  return b.orbitAU ?? hzOf(spec);
}

/** 모든 천체 id(큰 소행성 포함) */
export function allIds(spec: SystemSpec): Set<string> {
  const out = new Set<string>();
  for (const b of spec.bodies) {
    out.add(b.id);
    for (const f of b.features ?? []) out.add(f.id);
  }
  return out;
}

export function newId(spec: SystemSpec): string {
  const used = allIds(spec);
  for (let i = 1; i < 1000; i++) if (!used.has(`c${i}`)) return `c${i}`;
  return `c${used.size + 1}`;
}

export function asteroidDesc(kind: AsteroidKind, size: number): string {
  const n = Math.max(1, Math.round(size));
  return kind === '금속' ? `지름 ${n} km의 금속 소행성.` : kind === '탄소질' ? `지름 ${n} km의 탄소질 소행성. 물과 탄소가 많다.` : kind === '둥근 암석' ? `지름 ${n} km의 둥근 암석 소행성.` : `길이 ${n} km의 길쭉한 금속·암석 소행성.`;
}

export function asteroidInfo(desc: string): { kind: AsteroidKind; size: number } {
  const size = Number(/(?:지름|길이) (\d+) km/.exec(desc)?.[1] ?? 20);
  const kind: AsteroidKind = /길쭉한/.test(desc) ? '길쭉한 금속·암석' : /금속 소행성/.test(desc) ? '금속' : /탄소질/.test(desc) ? '탄소질' : '둥근 암석';
  return { kind, size };
}

// ---------------------------------------------------------------- 파생값

/** 중력·궤도·별에서 별빛·폐열·Δv를 다시 계산한다(대기가 있는 등급이면 대기 있음으로 본다) */
export function rederive(spec: SystemSpec, id: string): void {
  const b = spec.bodies.find((x) => x.id === id);
  if (!b || isGiant(b) || b.kind === '소행성대') return;
  const ph = (spec.phys[id] ??= {});
  const au = Math.max(0.02, auOf(spec, id));
  const g = Math.max(0.01, ph.gravity_g ?? 0.5);
  ph.gravity_g = round(g, 2);
  ph.flux_earth = round(spec.star.lumSun / (au * au), 3);
  ph.heat_cap_W = heatCap(spec.star.lumSun, au, g);
  ph.dv_surface_orbit_kms = dvSurfaceOrbit(g, hasAtmoClass(ph.class) && b.kind === '행성');
  if (b.kind === '행성' && hasAtmoClass(ph.class) && spec.env[id]) ph.arable_km2 = arableOf(spec, id);
}

/** 농경 면적(생성기와 같은 식): 표면적 × 땅 비율 × (온화하면 0.3, 아니면 0.1) */
export function arableOf(spec: SystemSpec, id: string): number {
  const g = spec.phys[id]?.gravity_g ?? 1;
  const e = spec.env[id] ?? {};
  const ocean = Number(e.ocean_pct ?? 50);
  const temp = Number(e.temp_c ?? 15);
  const area = 4 * Math.PI * (EARTH_R_KM * g) ** 2;
  return Number((area * (1 - ocean / 100) * (temp > 0 && temp < 32 ? 0.3 : 0.1)).toPrecision(2));
}

/** 별을 바꾸면 모든 천체의 파생값을 다시 계산한다. massSun이 바뀌었으면 광도는 별 종류에서 새로 구한다 */
export function setStarType(spec: SystemSpec, type: StarType, sub: number, mass: number): void {
  spec.star.type = `${type}${Math.min(9, Math.max(0, Math.round(sub)))}V`;
  spec.star.massSun = round(mass, 2);
  spec.star.lumSun = round(starLum(type, mass), 3);
  rederiveAll(spec);
}

export function rederiveAll(spec: SystemSpec): void {
  for (const b of spec.bodies) rederive(spec, b.id);
}

// ---------------------------------------------------------------- 더하기·지우기

const PLANET_NAMES = ['새봄', '다래', '온누리', '바다솔', '고운', '해맑', '으뜸', '푸르내'];
const MOON_NAMES = ['반달', '초승', '아롱', '별똥', '조각', '이음'];

function freeName(spec: SystemSpec, pool: string[], fallback: string): string {
  const used = new Set([...spec.bodies.map((b) => b.name), ...spec.bodies.flatMap((b) => (b.features ?? []).map((f) => f.name))]);
  return pool.find((n) => !used.has(n)) ?? `${fallback}${used.size + 1}`;
}

/** 지금 가장 바깥 궤도(소행성대 포함)의 1.6배 */
function outerAu(spec: SystemSpec): number {
  const all = spec.bodies.filter((b) => !b.parent).map((b) => (b.orbitRangeAU ? b.orbitRangeAU[1] : (b.orbitAU ?? 1)));
  return all.length ? Math.max(...all) * 1.6 : hzOf(spec);
}

/**
 * 새 천체를 더한다. parent는 위성(모천체)·큰 소행성(소행성대)에서 필수. 만든 천체를 돌려준다.
 * 거주 가능 행성은 별의 거주 영역에, 나머지는 가장 바깥 궤도 바깥에 놓는다(궤도는 직접 고친다)
 */
export function addBody(spec: SystemSpec, kind: NewKind, parentId?: string): Body | { error: string } {
  const id = newId(spec);
  const hz = hzOf(spec);
  const snow = snowOf(spec);
  if (kind === 'moon') {
    const parent = spec.bodies.find((b) => b.id === parentId);
    if (!parent || parent.parent || parent.kind === '소행성대') return { error: '위성은 행성·가스 행성·얼음 행성에만 붙일 수 있다.' };
    const icy = isGiant(parent) || auOf(spec, parent.id) >= snow;
    const g = icy ? 0.12 : 0.1;
    const name = freeName(spec, MOON_NAMES, '위성');
    const b: Body = { id, name, kind: '위성', parent: parent.id, typeLabel: icy ? '얼음 위성' : '암석 위성', desc: `${parent.name}의 ${icy ? '얼음 ' : ''}위성. 중력 ${g}G.` };
    spec.bodies.push(b);
    spec.phys[id] = { gravity_g: g, resources: icy ? ['물얼음', '암모니아', '규산염'] : ['사장암', '티타늄철석'], class: '대기 없음' };
    rederive(spec, id);
    return b;
  }
  if (kind === 'asteroid') {
    const belt = spec.bodies.find((b) => b.id === parentId);
    if (!belt || belt.kind !== '소행성대') return { error: '큰 소행성은 소행성대에만 넣을 수 있다.' };
    const name = freeName(spec, ['새알', '돌개', '모래알', '쇠똥'], '소행성');
    const fid = newId(spec);
    (belt.features ??= []).push({ id: fid, name, kind: '큰 소행성', desc: asteroidDesc('둥근 암석', 20) });
    return belt;
  }
  if (kind === 'belt') {
    const au = outerAu(spec);
    const name = freeName(spec, ['모래무리', '돌물결', '자갈밭'], '소행성대');
    const range: [number, number] = [round(au * 0.82, 2), round(au * 1.25, 2)];
    const b: Body = { id, name, kind: '소행성대', orbitRangeAU: range, typeLabel: '소행성대', desc: `${range[0]}~${range[1]} AU의 소행성대.`, features: [] };
    spec.bodies.push(b);
    spec.phys[id] = { resources: au < snow ? ['금속(안쪽)', '암석', '탄소질(바깥쪽)'] : ['탄소질', '물얼음', '암석'] };
    return b;
  }
  if (kind === 'gas' || kind === 'ice') {
    const gas = kind === 'gas';
    const au = Math.max(outerAu(spec), snow * 1.1);
    const b: Body = {
      id, name: freeName(spec, PLANET_NAMES, '행성'), kind: gas ? '가스 행성' : '얼음 행성', orbitAU: round(au, 2),
      typeLabel: gas ? '목성형 가스 행성' : '해왕성형 얼음 거인',
      desc: gas ? '가스 행성. 휘발성 물질과 헬륨-3.' : '얼음 거인. 물얼음, 메탄, 암모니아.',
    };
    spec.bodies.push(b);
    spec.phys[id] = { resources: gas ? ['휘발성', '헬륨-3'] : ['물얼음', '메탄', '암모니아'], class: '거대 행성' };
    return b;
  }
  // 암석·거주 가능 행성
  const hab = kind === 'habitable';
  const au = hab ? round(hz * 1.0, 3) : round(outerAu(spec), 3);
  const g = hab ? 1.0 : 0.5;
  const b: Body = {
    id, name: freeName(spec, PLANET_NAMES, '행성'), kind: '행성', orbitAU: au,
    typeLabel: hab ? '지구형 바다 행성' : '암석 행성', desc: '', ...(hab ? { habitable: true } : {}),
  };
  spec.bodies.push(b);
  const ph: BodyPhys = { gravity_g: g, resources: hab ? ['물', '현무암', '해저 황화물', '해수 원소'] : ['규산염', '금속 산화물'], class: hab ? '마스크 행성' : '대기 없음' };
  spec.phys[id] = ph;
  if (hab) spec.env[id] = { pressure_bar: 1, n2_pct: 78, co2_pct: 0.04 * 100, o2_pct: 0, temp_c: 15, ocean_pct: 70, ozone: '없음', life: '없음' };
  rederive(spec, id);
  b.desc = describeRocky(spec, id);
  return b;
}

/** 거주 가능·암석 행성의 기본 설명 문장 */
export function describeRocky(spec: SystemSpec, id: string): string {
  const ph = spec.phys[id];
  const e = spec.env[id];
  if (!ph) return '';
  if (hasAtmoClass(ph.class) && e) {
    return `${ph.gravity_g}G, 대기 ${e.pressure_bar} bar(질소 ${e.n2_pct}%, 이산화탄소 ${e.co2_pct}%), 산소 ${Number(e.o2_pct) ? `${e.o2_pct}%` : '없음'}, 바다 ${e.ocean_pct}%, 평균 ${e.temp_c}°C. ${e.life === '없음' ? '생명은 없다.' : '미생물이 산다.'}`;
  }
  return `${ph.gravity_g}G의 암석 천체. 받는 햇빛은 지구의 ${round(ph.flux_earth ?? 1, 2)}배.`;
}

/** 천체와 그에 딸린 위성·큰 소행성을 지운다. 첫 거주지가 사라지면 다시 고른다 */
export function removeBody(spec: SystemSpec, id: string): void {
  const drop = new Set<string>([id]);
  for (const b of spec.bodies) if (b.parent === id) drop.add(b.id);
  spec.bodies = spec.bodies.filter((b) => !drop.has(b.id));
  for (const d of drop) {
    delete spec.phys[d];
    delete spec.env[d];
  }
  // 큰 소행성 하나만 지우는 경우
  for (const b of spec.bodies) if (b.features) b.features = b.features.filter((f) => f.id !== id);
  if (!spec.bodies.some((b) => b.id === spec.home)) spec.home = pickHome(spec);
}

// ---------------------------------------------------------------- 검사

export interface SpecCheck {
  errors: string[];
  warnings: string[];
}

export function validateSpec(spec: SystemSpec): SpecCheck {
  const errors: string[] = [];
  const warnings: string[] = [];
  const st = spec.star;
  if (!st.name.trim()) errors.push('별 이름이 비어 있다.');
  if (!(st.massSun >= 0.1 && st.massSun <= 2.5)) errors.push('별 질량은 0.1~2.5 M☉여야 한다.');
  if (!(st.lumSun >= 0.001 && st.lumSun <= 20)) errors.push('별 광도는 0.001~20 L☉여야 한다.');
  if (!STAR_TYPES.includes(st.type.charAt(0) as StarType)) errors.push('별 종류는 F·G·K·M 중 하나로 시작해야 한다.');
  if (spec.distanceLy !== undefined && !(spec.distanceLy >= 1 && spec.distanceLy <= 100)) errors.push('거리는 1~100광년이어야 한다.');

  const ids = new Set<string>();
  const names = new Set<string>();
  for (const b of spec.bodies) {
    const label = b.name || b.id;
    if (ids.has(b.id)) errors.push(`${label}: 같은 id가 둘이다.`);
    ids.add(b.id);
    if (!b.name.trim()) errors.push(`${b.id}: 이름이 비어 있다.`);
    if (names.has(b.name)) warnings.push(`${label}: 같은 이름의 천체가 둘이다.`);
    names.add(b.name);
    if (b.parent) {
      const p = spec.bodies.find((x) => x.id === b.parent);
      if (!p) errors.push(`${label}: 모천체가 없다.`);
      else if (p.parent || p.kind === '소행성대') errors.push(`${label}: 위성은 행성에만 붙을 수 있다.`);
    }
    if (b.kind === '소행성대') {
      const r = b.orbitRangeAU;
      if (!r || !(r[0] > 0 && r[1] > r[0])) errors.push(`${label}: 소행성대는 안쪽 < 바깥쪽 범위가 필요하다.`);
      for (const f of b.features ?? []) {
        if (ids.has(f.id)) errors.push(`${f.name}: 같은 id가 둘이다.`);
        ids.add(f.id);
        if (!f.name.trim()) errors.push(`${label}의 큰 소행성: 이름이 비어 있다.`);
      }
    } else if (!b.parent) {
      if (!(b.orbitAU && b.orbitAU >= 0.02 && b.orbitAU <= 200)) errors.push(`${label}: 궤도는 0.02~200 AU여야 한다.`);
    }
    const ph = spec.phys[b.id];
    if (!isGiant(b) && b.kind !== '소행성대') {
      if (!ph || !(ph.gravity_g && ph.gravity_g >= 0.01 && ph.gravity_g <= 3)) errors.push(`${label}: 중력은 0.01~3 G여야 한다.`);
      if (b.kind === '행성' && ph && hasAtmoClass(ph.class) && !spec.env[b.id]) errors.push(`${label}: 대기가 있는 등급에는 대기·바다 값이 필요하다.`);
    }
    if (!b.desc.trim()) warnings.push(`${label}: 설명이 비어 있다.`);
  }
  // 궤도가 겹치는 행성(같은 별 둘레)
  const orbits = spec.bodies.filter((b) => !b.parent && b.kind !== '소행성대').map((b) => ({ n: b.name, a: b.orbitAU ?? 0 })).sort((x, y) => x.a - y.a);
  for (let i = 1; i < orbits.length; i++) if (orbits[i].a > 0 && orbits[i].a / orbits[i - 1].a < 1.1) warnings.push(`${orbits[i - 1].n}와 ${orbits[i].n}의 궤도가 너무 가깝다(10% 안).`);

  const home = spec.bodies.find((b) => b.id === spec.home);
  if (!home) errors.push('첫 거주지가 없다. 행성이나 위성을 첫 거주지로 골라야 한다.');
  else if (isGiant(home) || home.kind === '소행성대') errors.push('첫 거주지는 지표가 있는 행성이나 위성이어야 한다(가스·얼음 행성, 소행성대는 안 된다).');
  else {
    const cls = spec.phys[home.id]?.class;
    if (cls === '공격적 행성' || cls === '대기 없음') warnings.push(`첫 거주지 ${home.name}는 '${cls}'라 시작이 매우 어렵다.`);
  }
  if (!spec.bodies.some((b) => !isGiant(b) && b.kind !== '소행성대')) errors.push('지표가 있는 천체가 하나도 없다.');
  return { errors, warnings };
}

/** 검사를 통과한 복사본을 시작용으로 마무리한다: 지표를 다시 계산하고 '직접 설정' 표시를 붙인다 */
export function finalizeSpec(spec: SystemSpec): SystemSpec {
  const out = cloneSpec(spec);
  if (!out.bodies.some((b) => b.id === out.home)) out.home = pickHome(out);
  out.indicators = indicatorsOf(out);
  out.custom = true;
  return out;
}

export type { BodyEnv, BodyKind };
