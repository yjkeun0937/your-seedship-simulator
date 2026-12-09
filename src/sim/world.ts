// 항성계(SystemSpec) → 시뮬레이션 세계. 천체별 종류·자원 등급·공간·환경 등급·수송 상수(7-2, 12장).

import type { SystemSpec } from './starsystem';
import { heatCap } from './starsystem';
import { hash32 } from './rng';
import {
  BODY_GRADES, ENV, ERAS, shiftGrade,
  type BodyType, type EnvGrade, type Era, type EraYear, type Grade, type ResId,
} from './data';

export type GradeKey = 'base' | 'vol' | 'rare' | 'fis' | 'n2' | 'he3';

export interface SimBody {
  id: string;
  name: string;
  type: BodyType;
  parent?: string;
  /** 천체계(허브) id */
  system: string;
  au: number;
  gravity: number;
  atmosphere: boolean;
  /** 지표 건설 환경 */
  env: EnvGrade;
  /** 별빛 계수(지구 = 1) */
  flux: number;
  /** 지표 태양광 대기 투과율 */
  transmit: number;
  /** 지표 폐열 상한(에너지 단위) */
  heatCap: number;
  /** 지표 공간 */
  space: number;
  grades: Record<GradeKey, Grade>;
  /** 지표 → 천체계 허브 Δv(km/s): [지표↔궤도 올림, 내림, 궤도→허브] */
  dv: [number, number, number];
  tectonic: number;
  radiation: boolean;
  microbes: boolean;
  diameterKm: number;
  /** 대기 채취 가능(가스·얼음 거인, 대기 행성) */
  atmoHarvest: boolean;
  /** 거대 행성(지표 없음) */
  giant: boolean;
}

export interface SimSystem {
  id: string;
  au: number;
  bodies: string[];
  /** 항성계 허브까지 Δv(km/s)와 이동 개월 */
  dvHub: number;
  monthsHub: number;
}

export interface World {
  spec: SystemSpec;
  era: Era;
  starType: 'F' | 'G' | 'K' | 'M';
  lum: number;
  mass: number;
  metal: number;
  hz: number;
  snow: number;
  bodies: Record<string, SimBody>;
  systems: Record<string, SimSystem>;
  home: string;
  homeSystem: string;
  /** 위치별 수송 비용(화물 1당 추진제) */
  cost: Record<string, { u: number; d: number }>;
  /** 천체계별 전이 비용 */
  transfer: Record<string, number>;
  /** 별빛이 1인 거리의 스웜 */
  swarmFlux: number;
}

/** 큰 소행성의 지형 계수(6-1) */
export const ASTEROID_TERRAIN = 40;

export const k = (dv: number, ve: number) => 1.3 * (Math.exp(dv / ve) - 1);

const parseSize = (desc: string) => Number(/(?:지름|길이) (\d+) km/.exec(desc)?.[1] ?? 20);

function classify(spec: SystemSpec, id: string, flux: number): BodyType {
  const b = spec.bodies.find((x) => x.id === id)!;
  const ph = spec.phys[id] ?? {};
  if (b.kind === '가스 행성') return 'gas';
  if (b.kind === '얼음 행성') return 'icegiant';
  if (b.kind === '소행성대') return 'belt';
  if (b.kind === '위성') {
    const parent = spec.bodies.find((x) => x.id === b.parent);
    if (parent?.kind === '가스 행성') {
      const sibs = spec.bodies.filter((x) => x.parent === b.parent);
      if (sibs[0]?.id === id) return hash32(id, 'volc') % 100 < 35 ? 'volcanic' : 'icemoonIn';
      return 'icemoonOut';
    }
    if (parent?.kind === '얼음 행성') return 'triton';
    return 'rockmoon';
  }
  const cls = ph.class;
  if (cls === '마스크 행성') return Number(spec.env[id]?.ocean_pct ?? 0) >= 80 ? 'ocean' : 'mask';
  if (cls === '압력복 행성') return 'pressure';
  if (cls === '공격적 행성') return 'hostile';
  return flux > 1.5 ? 'mercury' : 'coldrock';
}

const ENV_OF: Record<BodyType, EnvGrade> = {
  mercury: 'E5', mask: 'E2', ocean: 'E2', pressure: 'E3', hostile: 'E4', coldrock: 'E5', rockmoon: 'E5', icemoonOut: 'E5', icemoonIn: 'E5',
  volcanic: 'E5', triton: 'E5', astC: 'E5', astS: 'E5', astM: 'E5', belt: 'E7', gas: 'E8', icegiant: 'E8',
};

const TRANSMIT: Partial<Record<BodyType, number>> = { mask: 0.7, ocean: 0.7, pressure: 0.9, hostile: 0.05 };

/** 별 둘레 궤도 사이 호만 전이 Δv(km/s)와 개월 */
export function hohmann(mass: number, a1: number, a2: number): { dv: number; months: number } {
  if (Math.abs(a1 - a2) < 1e-6) return { dv: 0, months: 0 };
  const v = (a: number) => 29.78 * Math.sqrt(mass / a);
  const at = (a1 + a2) / 2;
  const dv1 = Math.abs(v(a1) * (Math.sqrt((2 * a2) / (a1 + a2)) - 1));
  const dv2 = Math.abs(v(a2) * (1 - Math.sqrt((2 * a1) / (a1 + a2))));
  const years = 0.5 * Math.pow(at, 1.5) / Math.sqrt(mass);
  return { dv: dv1 + dv2 + 0.5, months: Math.max(1, Math.ceil(years * 12)) };
}

export function buildWorld(spec: SystemSpec, year: EraYear): World {
  const era = ERAS[year];
  const starType = (spec.star.type[0] as 'F' | 'G' | 'K' | 'M') ?? 'G';
  const lum = spec.star.lumSun;
  const mass = spec.star.massSun;
  const metal = spec.star.metal ?? 1;
  const hz = Math.sqrt(lum);
  const snow = 2.7 * Math.sqrt(lum);
  const bodies: Record<string, SimBody> = {};
  const systems: Record<string, SimSystem> = {};

  const auOf = (id: string): number => {
    const b = spec.bodies.find((x) => x.id === id);
    if (!b) return hz;
    if (b.parent) return auOf(b.parent);
    if (b.orbitRangeAU) return (b.orbitRangeAU[0] + b.orbitRangeAU[1]) / 2;
    return b.orbitAU ?? hz;
  };

  const add = (sb: SimBody) => {
    bodies[sb.id] = sb;
    (systems[sb.system] ??= { id: sb.system, au: sb.au, bodies: [], dvHub: 0, monthsHub: 0 }).bodies.push(sb.id);
  };

  for (const b of spec.bodies) {
    const au = auOf(b.id);
    const ph = spec.phys[b.id] ?? {};
    const flux = ph.flux_earth ?? lum / (au * au);
    const type = classify(spec, b.id, flux);
    const giant = type === 'gas' || type === 'icegiant';
    const g = giant ? (type === 'gas' ? 2.5 : 1.1) : type === 'belt' ? 0.01 : ph.gravity_g ?? 0.1;
    const atmosphere = ['mask', 'ocean', 'pressure', 'hostile'].includes(type) || giant;
    const diameterKm = type === 'belt' ? 500 : giant ? 100000 : 2 * 6371 * g;
    let terrain = 1.0;
    if (type === 'mask' || type === 'ocean') terrain = (1 - Number(spec.env[b.id]?.ocean_pct ?? 50) / 100) * 0.8;
    else if (type === 'pressure') terrain = 0.8;
    else if (type === 'hostile') terrain = 0.3;
    const R = diameterKm / 2000;
    let space = type === 'belt' ? 1e6 : giant ? 1e5 : 5e5 * R * R * terrain;
    const grades = gradesFor(type, au, snow, metal, diameterKm);
    const dvUp = giant ? (type === 'gas' ? 45 : 17) : type === 'belt' ? 0.1 : ph.dv_surface_orbit_kms ?? 2;
    const dvLocal = b.parent ? (spec.bodies.find((x) => x.id === b.parent)?.kind === '행성' ? 1.0 : 2.0) : 0;
    const system = b.parent ?? b.id;
    add({
      id: b.id, name: b.name, type, parent: b.parent, system, au, gravity: g, atmosphere, env: ENV_OF[type], flux,
      transmit: TRANSMIT[type] ?? 1, heatCap: giant || type === 'belt' ? 0 : (ph.heat_cap_W ?? heatCap(lum, au, Math.max(g, 0.01))) / 1000,
      space: Math.round(space), grades, dv: [dvUp, atmosphere && !giant ? dvUp * 0.05 : dvUp, dvLocal],
      tectonic: type === 'volcanic' ? 0.5 : type === 'icemoonIn' ? 0.1 : ['mask', 'ocean', 'pressure', 'hostile'].includes(type) && g > 0.5 ? 0.05 : 0,
      radiation: type === 'icemoonIn' || type === 'volcanic',
      microbes: String(spec.env[b.id]?.life ?? '없음') !== '없음',
      diameterKm, atmoHarvest: atmosphere, giant,
    });
    // 큰 소행성(소행성대의 기능)
    for (const f of b.features ?? []) {
      const size = parseSize(f.desc);
      const ftype: BodyType = /금속 소행성/.test(f.desc) ? 'astM' : /탄소질/.test(f.desc) ? 'astC' : 'astS';
      const R2 = size / 2000;
      add({
        id: f.id, name: f.name, type: ftype, parent: b.id, system: b.id, au, gravity: 0.005, atmosphere: false, env: 'E5', flux, transmit: 1, heatCap: 1e6,
        // 지형 계수 40(v0.14 결정, 20-5 ⑥): 무중력이라 천체 안팎으로 넓힐 수 있다. 예전 4에서 10배
        space: Math.round(5e5 * R2 * R2 * ASTEROID_TERRAIN), grades: gradesFor(ftype, au, snow, metal, size), dv: [0.05, 0.05, 0.3],
        tectonic: 0, radiation: false, microbes: false, diameterKm: size, atmoHarvest: false, giant: false,
      });
    }
  }

  const home = spec.home && bodies[spec.home] ? spec.home : Object.keys(bodies)[0];
  const homeSystem = bodies[home].system;
  const homeAu = systems[homeSystem].au;
  for (const s of Object.values(systems)) {
    const h = hohmann(mass, homeAu, s.au);
    s.dvHub = s.id === homeSystem ? 0 : h.dv;
    s.monthsHub = s.id === homeSystem ? 0 : h.months;
  }
  const w: World = {
    spec, era, starType, lum, mass, metal, hz, snow, bodies, systems, home, homeSystem, cost: {}, transfer: {}, swarmFlux: 1 / 0.49,
  };
  computeCosts(w);
  return w;
}

function gradesFor(type: BodyType, au: number, snow: number, metal: number, diameterKm: number): Record<GradeKey, Grade> {
  const [base, vol, rare, fis, n2, he3] = BODY_GRADES[type];
  const g: Record<GradeKey, Grade> = { base, vol, rare, fis, n2, he3 };
  const small = ['rockmoon', 'icemoonOut', 'icemoonIn', 'triton', 'astC', 'astS', 'astM', 'belt', 'coldrock'].includes(type);
  if (small && au < snow * 0.8) g.vol = shiftGrade(g.vol, -2);
  else if ((type === 'icemoonOut' || type === 'icemoonIn') && au < snow * 1.2) g.vol = shiftGrade(g.vol, -1);
  if (metal < 0.7) {
    g.rare = shiftGrade(g.rare, -1);
    g.fis = shiftGrade(g.fis, -1);
  } else if (metal > 1.3) {
    g.rare = shiftGrade(g.rare, 1);
    g.fis = shiftGrade(g.fis, 1);
  }
  if (diameterKm < 50 && type !== 'belt') g.base = shiftGrade(g.base, -1);
  return g;
}

/** 위치 키: 'surface:<body>' 또는 'orbit:<body>' 또는 'star' */
export function computeCosts(w: World): void {
  const [veL, veS] = w.era.ve;
  for (const b of Object.values(w.bodies)) {
    const local = k(b.dv[2], veS);
    w.cost[`surface:${b.id}`] = { u: k(b.dv[0], veL) + local, d: k(b.dv[1], veL) + local };
    w.cost[`orbit:${b.id}`] = { u: local, d: local };
  }
  w.cost.star = { u: 0, d: 0 };
  for (const s of Object.values(w.systems)) w.transfer[s.id] = k(s.dvHub, veS);
  w.transfer.star = k(hohmann(w.mass, w.systems[w.homeSystem].au, w.hz * 0.7).dv, veS);
}

/** 두 천체 사이 이동 개월 */
export function travelMonths(w: World, from: string, to: string): number {
  const a = w.bodies[from]?.system ?? w.homeSystem;
  const b = w.bodies[to]?.system ?? w.homeSystem;
  if (a === b) return 1;
  const h = hohmann(w.mass, w.systems[a]?.au ?? w.hz, w.systems[b]?.au ?? w.hz);
  return Math.max(1, h.months);
}

export function travelDv(w: World, from: string, to: string): number {
  const a = w.bodies[from]?.system ?? w.homeSystem;
  const b = w.bodies[to]?.system ?? w.homeSystem;
  if (a === b) return 1;
  return hohmann(w.mass, w.systems[a]?.au ?? w.hz, w.systems[b]?.au ?? w.hz).dv;
}

export const GRADE_RES: Partial<Record<ResId | 'he3', GradeKey>> = { base: 'base', vol: 'vol', rare: 'rare', fis: 'fis', n2: 'n2', he3: 'he3' };

export function envMult(e: EnvGrade) {
  return ENV[e];
}
