// 3D 항성계 화면(v0.13: 0.3.3 화면을 새 엔진에 다시 붙였다).
// - 시점 조작(0.3.2 그대로): 왼쪽 버튼(터치는 한 손가락)으로 끌면 화면 가운데를 축으로 돈다(좌우 = 방향, 위아래 = 기울기 28°~90°).
//   이동은 가운데 버튼, 왼쪽+오른쪽 함께 끌기, 화살표 키, 두 손가락. 확대·축소는 휠, +/− 키, 두 손가락 벌리기. 0 키는 처음 시점.
// - 공전: 천체는 게임 날짜에 따라 항성 둘레를 돈다. 2배속(2개월/초)에서 가장 안쪽 행성이 약 40초에 한 바퀴.
// - 거점(새 엔진의 Base): 지표 거점은 천체 표면의 핀, 궤도 거점·개척선은 천체 옆, 큰 소행성 거점은 그 소행성 옆, 스웜은 항성 둘레.
//   아이콘 크기는 거점 공간의 로그에 비례한다.
// - 공사(site): 새 거점은 반투명 아이콘(자재 모으는 중·짓는 중)과 진행 링, 이동 중이면 출발지에서 점선. 거점 안 공사는 거점 둘레의 진행 링.
// - 탐사: 미탐사 천체는 어둡게, 탐사 미션은 출발지에서 대상까지 보라 점선(조사 중이면 대상 둘레 점선 고리).
// - 수송 화살표: 엔진의 거점별 순수지로 어림한 실제 흐름(굵기 = 질량). 축소(천체계 사이) / 중간(한 행성계 안) / 확대(거점 하나하나).

import * as THREE from 'three';
import type { Body } from '../../sim/starsystem';
import type { World } from '../../sim/world';
import type { Base, SimState, Site } from '../../sim/types';
import { BASES, RES_MASS, RES_NAME, type ResId } from '../../sim/data';
import { h, s as svg } from '../dom';
import { BASE_ICON, FLOW_COLOR, FLOW_GROUP_OF, PROBE_ICON, type FlowGroup } from '../icons';
import { esc, hideTip, showTip } from '../tooltip';
import { num } from '../../narrate/brief';
import { transportFlows, type RouteFlow } from '../flows';

/** 수송 화살표 유지 개월(v0.14.3) */
const FLOW_HOLD = 3;
/** 반대 방향이 이만큼 이어져야 방향이 바뀐 것으로 본다(한 달짜리 역류로 화살표가 뒤집히지 않게) */
const FLOW_REV = 2;
import { siteFrac, siteLine } from '../sites';
import { asteroidGeometry, asteroidMaterial, lookFor } from './asteroid';
import { dysonSwarmModel, habitatModel, swarmSpec, type StructureModel } from './structures';
import { drawArrows, type ArrowSpec, type ScreenNode } from './arrows';
import { bandsTexture, dotTexture, glowTexture, iconTexture, oceanTexture, ringTexture, rockyTexture, starTexture } from './textures';

export type Selection = { type: 'star' } | { type: 'body'; id: string } | { type: 'base'; id: string };

export const sameSelection = (a: Selection | null, b: Selection | null): boolean => JSON.stringify(a) === JSON.stringify(b);

const ELEV_MIN = (28 * Math.PI) / 180;
const ELEV_MAX = Math.PI / 2;
const FOV = 36;
const STAR_R = 3;
const STAR = '__star';
/** 2배속(2개월/초 = 60일/초)에서 가장 안쪽 행성이 약 40초에 한 바퀴 */
export const ORBIT_INNER_DAYS = 2400;
export const ORBIT_MOON_DAYS = 1800;

export function displayPeriodDays(au: number, innerAU: number): number {
  return ORBIT_INNER_DAYS * Math.pow(Math.max(1, au / innerAU), 0.75);
}

type ArrowMode = 'far' | 'mid' | 'near';

interface SysInfo {
  id: string;
  center: THREE.Vector3;
  radius: number;
}

interface Tracker {
  v: THREE.Vector3;
  obj: THREE.Object3D;
  local: THREE.Vector3;
}

interface Orbiter {
  obj: THREE.Object3D;
  r: number;
  a0: number;
  periodDays: number;
}

/** 화면에 놓는 거점 표시(실제 거점 또는 세우는 중인 새 거점) */
interface Marker {
  id: string;
  kind: Base['kind'];
  body: string;
  loc: Base['loc'];
  name: string;
  space: number;
  ghost?: Site;
}

export interface View3DOptions {
  onSelect: (sel: Selection | null) => void;
  onFocus?: (sel: Selection | null) => void;
}

export class SystemView3D {
  readonly el: HTMLDivElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private overlay: SVGSVGElement;
  private arrowLayer: SVGGElement;
  private markLayer: SVGGElement;
  private labels: HTMLDivElement;
  private legend: HTMLDivElement;
  private ro: ResizeObserver;
  private raf = 0;
  private W = 800;
  private H = 500;
  private target = new THREE.Vector3();
  private dist = 120;
  private elev = ELEV_MIN;
  private az = 0;
  private placedView = '';
  private surfacePins: { sp: THREE.Sprite; R: number; phi: number; spread: number }[] = [];
  private fitted = false;
  private st: SimState | null = null;
  private arrowsOn = true;
  /**
   * 수송 화살표 유지(v0.14.3): 엔진의 수송은 달마다 켜졌다 꺼지는 경로가 많아(자재 조달·비축 출입) 화살표가 깜빡였다.
   * 한 번 그린 경로는 마지막으로 보인 달부터 FLOW_HOLD개월 동안 계속 그린다. 반대 방향 흐름이 FLOW_REV개월 이어지면 방향이 바뀐 것으로 보고 버린다
   */
  private flowHold = new Map<string, { m: number; flow: RouteFlow }>();
  /** 경로별로 연속해서 보인 달 수 */
  private flowRun = new Map<string, { m: number; n: number }>();
  private flowHoldM = -1;
  private dirty = true;
  private lastArrow = 0;
  private lastT = performance.now();

  private day = 0;
  private dayTarget = 0;
  private orbitDay = NaN;
  private orbitOn = true;
  private frozenDay = 0;
  private planets: Orbiter[] = [];
  private moons: Orbiter[] = [];
  private belts: { obj: THREE.Object3D; periodDays: number }[] = [];
  private trackers: Tracker[] = [];
  private markTrackers: Tracker[] = [];
  private markStale = true;
  private maxOrbitR = 40;
  private focusSel: Selection | null = null;

  private bodyPos = new Map<string, THREE.Vector3>();
  private bodyR = new Map<string, number>();
  private bodyAnchor = new Map<string, THREE.Object3D>();
  private bodyMesh = new Map<string, THREE.Mesh>();
  private bodyLabel = new Map<string, HTMLSpanElement>();
  /** 천체 → 화면에서 그 천체가 속한 '선 위 천체'(행성·소행성대의 큰 소행성은 자기 자신, 위성은 모행성) */
  private lineOf = new Map<string, string>();
  private systems: SysInfo[] = [];
  private spinners: { obj: THREE.Object3D; ax: number; ay: number }[] = [];
  private pickables: THREE.Object3D[] = [];
  private markObjs: THREE.Object3D[] = [];
  private structs: StructureModel[] = [];
  private markKey = '';
  private markPos = new Map<string, THREE.Vector3>();
  private markPx = new Map<string, number>();
  private markSprites: { sp: THREE.Sprite; px: number; surface: boolean; id: string }[] = [];
  private exploredKey = '';
  private selRing: THREE.Sprite;
  private selected: Selection | null = null;
  private labelEls: { el: HTMLSpanElement; pos: THREE.Vector3; minMode: ArrowMode; offset: number }[] = [];
  private iconCache = new Map<string, THREE.CanvasTexture>();
  private mode: ArrowMode = 'far';
  private readonly onKey = (e: KeyboardEvent) => this.key(e);

  constructor(private world: World, private opts: View3DOptions) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.setClearColor(0x02040a);
    this.camera = new THREE.PerspectiveCamera(FOV, 1.6, 0.05, 3000);
    this.camera.up.set(0, 0, -1);
    this.overlay = svg('svg', { class: 'arrow-overlay' });
    this.overlay.innerHTML = `<defs><marker id="m-arrow3d" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="context-stroke"/></marker></defs>`;
    this.markLayer = svg('g', { class: 'mark-layer' });
    this.arrowLayer = svg('g');
    this.overlay.append(this.markLayer, this.arrowLayer);
    this.labels = h('div', { class: 'label-layer' });
    this.legend = h('div', { class: 'flow-legend' });
    this.legend.innerHTML = (Object.keys(FLOW_COLOR) as FlowGroup[]).map((k) => `<span><i style="background:${FLOW_COLOR[k]}"></i>${k}</span>`).join('');
    this.el = h('div', { class: 'system3d' }, this.renderer.domElement, this.overlay, this.labels, this.legend);

    this.selRing = new THREE.Sprite(new THREE.SpriteMaterial({ map: ringTexture(), transparent: true, opacity: 0.75, depthTest: false }));
    this.selRing.visible = false;
    this.selRing.renderOrder = 10;

    this.build();
    this.updateOrbits(true);
    this.bindInput();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(this.el);
    document.addEventListener('keydown', this.onKey);
    this.raf = requestAnimationFrame((t) => this.frame(t));
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    document.removeEventListener('keydown', this.onKey);
    hideTip();
    this.renderer.dispose();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose?.();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
      else mat?.dispose?.();
    });
  }

  setArrows(on: boolean): void {
    this.arrowsOn = on;
    this.legend.hidden = !on;
    this.dirty = true;
  }

  select(sel: Selection | null): void {
    this.selected = sel;
    this.placeSelRing();
  }

  focus(sel: Selection | null): void {
    const was = this.focusSel;
    this.focusSel = sel && this.posOf(sel) ? sel : null;
    if (this.focusSel) this.followFocus();
    if (!sameSelection(was, this.focusSel)) this.opts.onFocus?.(this.focusSel);
  }

  get focused(): Selection | null {
    return this.focusSel;
  }

  setOrbit(on: boolean): void {
    if (!on && this.orbitOn) this.frozenDay = this.day;
    this.orbitOn = on;
  }

  resetView(): void {
    this.focus(null);
    this.elev = ELEV_MIN;
    this.az = 0;
    this.fit();
  }

  /** 게임 날짜(일). 화면은 매 프레임 이 값을 부드럽게 따라간다 */
  setDay(day: number, jump = false): void {
    this.dayTarget = day;
    if (jump || Math.abs(day - this.day) > 400) this.day = day;
  }

  /** 재생 커서 달의 상태로 거점·공사·탐사·흐름을 바꾼다 */
  update(s: SimState): void {
    this.st = s;
    const exp = Object.keys(s.explored).filter((k) => s.explored[k]).sort().join(',');
    if (exp !== this.exploredKey) {
      this.exploredKey = exp;
      this.applyExplored(s);
    }
    const marks = this.markersOf(s);
    const key = marks.map((m) => `${m.id}:${m.kind}:${m.body}:${m.loc}:${Math.round(Math.log2(Math.max(1, m.space)))}${m.ghost ? `:g${m.ghost.phase}` : ''}`).join('|') + `|sw${swarmPower(s)}`;
    if (key !== this.markKey) {
      this.markKey = key;
      this.buildMarks(s, marks);
    }
    this.dirty = true;
  }

  // ---------------------------------------------------------------- 장면 만들기
  private track(obj: THREE.Object3D, local = new THREE.Vector3(), list = this.trackers): THREE.Vector3 {
    const v = new THREE.Vector3();
    list.push({ v, obj, local });
    return v;
  }

  private get spec() {
    return this.world.spec;
  }

  private build(): void {
    const sc = this.scene;
    sc.add(new THREE.AmbientLight(0xffffff, 0.75));
    sc.add(new THREE.PointLight(0xfff1d6, 2.2, 0, 0));

    // 먼 별
    const sg = new THREE.BufferGeometry();
    const n = 1400;
    const arr = new Float32Array(n * 3);
    let seed = 11;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < n; i++) {
      const u = rnd() * 2 - 1;
      const th = rnd() * Math.PI * 2;
      const r = 900;
      arr[i * 3] = Math.sqrt(1 - u * u) * Math.cos(th) * r;
      arr[i * 3 + 1] = u * r;
      arr[i * 3 + 2] = Math.sqrt(1 - u * u) * Math.sin(th) * r;
    }
    sg.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    sc.add(new THREE.Points(sg, new THREE.PointsMaterial({ color: 0x9fb3d1, size: 1.6, sizeAttenuation: false })));

    // 항성
    const star = new THREE.Mesh(new THREE.SphereGeometry(STAR_R, 48, 32), new THREE.MeshBasicMaterial({ map: starTexture(this.spec.star.name, this.spec.star.type) }));
    star.userData.sel = { type: 'star' } satisfies Selection;
    star.userData.name = this.spec.star.name;
    sc.add(star);
    this.spinners.push({ obj: star, ax: 0, ay: 0.03 });
    this.pickables.push(star);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(({ F: 'rgba(255,250,230,0.9)', G: 'rgba(255,230,140,0.9)', M: 'rgba(255,130,80,0.9)' } as Record<string, string>)[this.spec.star.type.charAt(0)] ?? 'rgba(255,214,110,0.9)'), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    glow.scale.set(STAR_R * 4.2, STAR_R * 4.2, 1);
    sc.add(glow);
    this.bodyPos.set(STAR, new THREE.Vector3());
    this.bodyR.set(STAR, STAR_R);
    this.bodyAnchor.set(STAR, sc);
    this.addLabel(this.spec.star.name, sc, new THREE.Vector3(0, -STAR_R, 0), 'far', 14);

    // 궤도 반지름: 로그 거리 + 최소 간격
    const line = this.spec.bodies.filter((b) => b.kind !== '위성').sort((a, b) => orbitAU(a) - orbitAU(b));
    const radius = (au: number) => 9 + 9.5 * Math.log(au / 0.18);
    let prevOuter = STAR_R + 5;
    const orbitR = new Map<string, number>();
    const beltRange = new Map<string, [number, number]>();
    for (const b of line) {
      if (b.orbitRangeAU) {
        let r0 = radius(b.orbitRangeAU[0]);
        let r1 = radius(b.orbitRangeAU[1]);
        if (r0 < prevOuter + 4) {
          const d = prevOuter + 4 - r0;
          r0 += d;
          r1 += d;
        }
        beltRange.set(b.id, [r0, r1]);
        orbitR.set(b.id, (r0 + r1) / 2);
        prevOuter = r1;
      } else {
        const r = Math.max(radius(orbitAU(b)), prevOuter + (b.kind === '가스 행성' ? 8 : 6.5));
        orbitR.set(b.id, r);
        prevOuter = r + 2.5;
      }
    }
    this.maxOrbitR = Math.max(20, prevOuter);
    const planetsAU = line.filter((b) => b.kind !== '소행성대').map(orbitAU);
    const innerAU = Math.min(...(planetsAU.length ? planetsAU : line.map(orbitAU)));

    const golden = (137.5 * Math.PI) / 180;
    let ang = (-28 * Math.PI) / 180;
    for (const b of line) {
      const r = orbitR.get(b.id)!;
      const period = displayPeriodDays(orbitAU(b), innerAU);
      if (b.kind !== '소행성대') this.addOrbit(r, 0x4a6fd6, 0.75);
      if (b.kind === '소행성대') this.buildBelt(b, beltRange.get(b.id)!, ang, period);
      else this.buildPlanet(b, r, ang, period);
      ang += golden;
    }
    sc.add(this.selRing);
  }

  private addOrbit(r: number, color: number, opacity: number, parent: THREE.Object3D = this.scene, dashed = false): void {
    const pts: THREE.Vector3[] = [];
    const n = Math.max(64, Math.round(r * 8));
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r));
    }
    const g = new THREE.BufferGeometry().setFromPoints(pts);
    const m = dashed
      ? new THREE.LineDashedMaterial({ color, transparent: true, opacity, dashSize: r * 0.12, gapSize: r * 0.08 })
      : new THREE.LineBasicMaterial({ color, transparent: true, opacity });
    const l = new THREE.Line(g, m);
    if (dashed) l.computeLineDistances();
    parent.add(l);
  }

  private planetRadius(b: Body): number {
    switch (b.kind) {
      case '가스 행성':
        return 2.1;
      case '얼음 행성':
        return 1.6;
      case '위성':
        return 0.32;
      default:
        return b.habitable ? 1.1 : 0.85;
    }
  }

  private planetMaterial(b: Body): THREE.MeshLambertMaterial {
    let map: THREE.Texture;
    if (b.habitable) map = oceanTexture(b.id);
    else if (b.kind === '가스 행성') map = bandsTexture(b.id, ['#f1d3a1', '#d9a46a', '#c98a52', '#ead1a8', '#b9784a']);
    else if (b.kind === '얼음 행성') map = bandsTexture(b.id, ['#bfe6ee', '#8fc8dc', '#a7d8e6', '#6fa9c0']);
    else map = rockyTexture(b.id, b.kind === '위성' ? '#a7a39d' : '#b09e8a');
    return new THREE.MeshLambertMaterial({ map });
  }

  private registerBody(id: string, name: string, mesh: THREE.Mesh, anchor: THREE.Object3D, R: number, line: string, labelMode: ArrowMode, labelPx: number): void {
    mesh.userData.sel = { type: 'body', id } satisfies Selection;
    mesh.userData.name = name;
    mesh.userData.baseColor = ((mesh.material as THREE.MeshLambertMaterial).color ?? new THREE.Color(1, 1, 1)).clone();
    this.pickables.push(mesh);
    this.bodyMesh.set(id, mesh);
    this.bodyPos.set(id, this.track(anchor));
    this.bodyR.set(id, R);
    this.bodyAnchor.set(id, anchor);
    this.lineOf.set(id, line);
    this.bodyLabel.set(id, this.addLabel(name, anchor, new THREE.Vector3(0, -R, 0), labelMode, labelPx));
  }

  private buildPlanet(b: Body, r: number, a0: number, periodDays: number): void {
    const R = this.planetRadius(b);
    const g = new THREE.Group();
    g.position.set(Math.cos(a0) * r, 0, Math.sin(a0) * r);
    this.scene.add(g);
    this.planets.push({ obj: g, r, a0, periodDays });
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(R, 96, 64), this.planetMaterial(b));
    mesh.rotation.z = 0.2;
    g.add(mesh);
    this.spinners.push({ obj: mesh, ax: 0, ay: b.kind === '가스 행성' ? 0.35 : 0.18 });
    this.registerBody(b.id, b.name, mesh, g, R, b.id, 'far', 12);

    const moons = this.spec.bodies.filter((m) => m.parent === b.id);
    const moonOrbit = R * 2.4;
    moons.forEach((m, i) => {
      const a = (-35 + i * 70) * (Math.PI / 180);
      const anchor = new THREE.Group();
      anchor.position.set(Math.cos(a) * moonOrbit, 0, Math.sin(a) * moonOrbit);
      g.add(anchor);
      this.moons.push({ obj: anchor, r: moonOrbit, a0: a, periodDays: ORBIT_MOON_DAYS * (1 + 0.25 * Math.min(2, moons.length - 1)) });
      if (i === 0) this.addOrbit(moonOrbit, 0x6f8fe0, 0.55, g);
      const mr = this.planetRadius(m);
      const mm = new THREE.Mesh(new THREE.SphereGeometry(mr, 48, 32), this.planetMaterial(m));
      anchor.add(mm);
      this.spinners.push({ obj: mm, ax: 0, ay: 0.1 });
      this.registerBody(m.id, m.name, mm, anchor, mr, b.id, 'mid', 10);
    });
    if (moons.length) this.addOrbit(R * 3.1, 0xdfe6f2, 0.8, g, true);
    this.systems.push({ id: b.id, center: this.bodyPos.get(b.id)!, radius: R * 3.1 });
  }

  private buildBelt(b: Body, [r0, r1]: [number, number], baseAng: number, periodDays: number): void {
    const g = new THREE.Group();
    this.scene.add(g);
    this.belts.push({ obj: g, periodDays });
    const n = 3200;
    const arr = new Float32Array(n * 3);
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < n; i++) {
      const a = rnd() * Math.PI * 2;
      const r = r0 + (r1 - r0) * (0.5 + (rnd() - 0.5) * (rnd() + 0.3));
      arr[i * 3] = Math.cos(a) * r;
      arr[i * 3 + 1] = (rnd() - 0.5) * 0.5;
      arr[i * 3 + 2] = Math.sin(a) * r;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    g.add(new THREE.Points(geo, new THREE.PointsMaterial({ color: 0xbfb6a8, size: 0.39, sizeAttenuation: true, map: dotTexture(), alphaTest: 0.3, transparent: true })));

    const feats = b.features ?? [];
    const sizes = [0.7, 0.8, 1.05, 0.72, 0.85];
    let firstAnchor: THREE.Object3D | null = null;
    feats.forEach((f, i) => {
      const a = baseAng + (i / Math.max(1, feats.length)) * Math.PI * 2;
      const r = (r0 + r1) / 2 + (i % 2 ? 0.5 : -0.5);
      const anchor = new THREE.Group();
      anchor.position.set(Math.cos(a) * r, 0, Math.sin(a) * r);
      g.add(anchor);
      firstAnchor ??= anchor;
      const R = sizes[i % sizes.length];
      const look = lookFor(f.id, f.name, f.desc);
      const mesh = new THREE.Mesh(asteroidGeometry(R * 0.8, look), asteroidMaterial(look));
      mesh.rotation.set(rr(i) * 3, rr(i + 9) * 3, rr(i + 17) * 3);
      anchor.add(mesh);
      this.spinners.push({ obj: mesh, ax: 0.08 + i * 0.04, ay: 0.18 + (i % 3) * 0.07 });
      // 이름 있는 큰 소행성은 행성과 같은 위상(0.2.1)
      this.registerBody(f.id, f.name, mesh, anchor, R, f.id, 'far', 11);
      this.systems.push({ id: f.id, center: this.bodyPos.get(f.id)!, radius: R * 2.2 });
    });
    let rep: THREE.Object3D | null = firstAnchor;
    if (!rep) {
      rep = new THREE.Group();
      rep.position.set(Math.cos(baseAng) * ((r0 + r1) / 2), 0, Math.sin(baseAng) * ((r0 + r1) / 2));
      g.add(rep);
    }
    // 소행성대 자체는 고를 수 없고 이름도 보이지 않는다(0.2.1). 띠에 바로 짓는 우주 기지는 대표 위치에 둔다
    this.bodyPos.set(b.id, this.track(rep));
    this.bodyR.set(b.id, 0.6);
    this.bodyAnchor.set(b.id, rep);
    this.lineOf.set(b.id, feats[0]?.id ?? b.id);
    if (!feats.length) this.systems.push({ id: b.id, center: this.bodyPos.get(b.id)!, radius: 2.2 });
  }

  /** 미탐사 천체는 어둡게, 이름표에 '미탐사' */
  private applyExplored(s: SimState): void {
    for (const [id, mesh] of this.bodyMesh) {
      const done = !!s.explored[id];
      const mat = mesh.material as THREE.MeshLambertMaterial;
      const base = mesh.userData.baseColor as THREE.Color;
      if (mat.color && base) mat.color.copy(base).multiplyScalar(done ? 1 : 0.38);
      const lb = this.bodyLabel.get(id);
      if (lb) {
        lb.classList.toggle('unexplored', !done);
        lb.title = done ? '' : '미탐사: 탐사를 마쳐야 거점을 세울 수 있다';
      }
      mesh.userData.name = `${this.world.bodies[id]?.name ?? id}${done ? '' : ' (미탐사)'}`;
    }
  }

  private updateOrbits(force = false): boolean {
    const d = this.orbitOn ? this.day : this.frozenDay;
    const moved = force || d !== this.orbitDay;
    if (moved) {
      this.orbitDay = d;
      for (const o of this.planets) {
        const a = o.a0 - (2 * Math.PI * d) / o.periodDays;
        o.obj.position.set(Math.cos(a) * o.r, 0, Math.sin(a) * o.r);
      }
      for (const o of this.moons) {
        const a = o.a0 - (2 * Math.PI * d) / o.periodDays;
        o.obj.position.set(Math.cos(a) * o.r, 0, Math.sin(a) * o.r);
      }
      for (const b of this.belts) b.obj.rotation.y = (2 * Math.PI * d) / b.periodDays;
      this.scene.updateMatrixWorld();
      for (const t of this.trackers) t.v.copy(t.local).applyMatrix4(t.obj.matrixWorld);
    }
    if (moved || this.markStale) {
      this.markStale = false;
      this.scene.updateMatrixWorld();
      for (const t of this.markTrackers) t.v.copy(t.local).applyMatrix4(t.obj.matrixWorld);
    }
    return moved;
  }

  /** 거점 + 세우는 중인 새 거점(자재 모으기·건설 단계) */
  private markersOf(s: SimState): Marker[] {
    const out: Marker[] = s.bases.map((b) => ({ id: b.id, kind: b.kind, body: b.body, loc: b.loc, name: b.name, space: b.space }));
    for (const st of s.sites) {
      if (st.kind !== 'newbase' || st.phase === 'travel' || !st.body || !st.loc || !st.baseKind) continue;
      out.push({ id: `site:${st.id}`, kind: st.baseKind, body: st.body, loc: st.loc, name: `${this.world.bodies[st.body]?.name ?? ''} ${BASES[st.baseKind].name}(세우는 중)`, space: BASES[st.baseKind].space, ghost: st });
    }
    return out;
  }

  private buildMarks(s: SimState, marks: Marker[]): void {
    for (const o of this.markObjs) o.removeFromParent();
    for (const m of this.structs) {
      m.obj.removeFromParent();
      m.obj.traverse((o) => (o as THREE.Mesh).geometry?.dispose?.());
    }
    this.markObjs = [];
    this.markSprites = [];
    this.markTrackers = [];
    this.pickables = this.pickables.filter((o) => o.userData.sel?.type !== 'base');
    this.markPos.clear();
    this.markPx.clear();
    this.surfacePins = [];
    this.structs = [];
    const addStruct = (m: StructureModel, parent: THREE.Object3D, at: THREE.Vector3) => {
      m.obj.position.copy(at);
      parent.add(m.obj);
      this.structs.push(m);
    };

    // 스웜: 모든 스웜 구획의 전력 합으로 모형 하나
    const swarm = marks.filter((m) => m.loc === 'star');
    if (swarm.some((m) => !m.ghost)) addStruct(dysonSwarmModel(STAR_R, swarmSpec(swarmPower(s) * 1000)), this.scene, new THREE.Vector3());
    swarm.forEach((m, i) => this.addMarkSprite(m, this.scene, new THREE.Vector3(STAR_R * 3.4, STAR_R * 0.4, i * 1.1), false));

    // 천체별
    const byBody = new Map<string, Marker[]>();
    for (const m of marks) {
      if (m.loc === 'star') continue;
      (byBody.get(m.body) ?? byBody.set(m.body, []).get(m.body)!).push(m);
    }
    for (const [bodyId, list] of byBody) {
      const host = this.bodyAnchor.get(bodyId);
      if (!host) continue;
      const R = this.bodyR.get(bodyId) ?? 0.5;
      const sb = this.world.bodies[bodyId];
      const isPlanet = !!sb && !sb.parent;
      const isBelt = sb?.type === 'belt';
      const surface = list.filter((m) => m.loc === 'surface');
      const orbital = list.filter((m) => m.loc !== 'surface');
      if (isPlanet && !isBelt) {
        // 행성 지표: 카메라를 향한 반구 위의 핀
        surface.forEach((m, i) => {
          const phi = (i / Math.max(1, surface.length)) * Math.PI * 2 + 0.6;
          const spread = surface.length > 1 ? 0.55 : 0;
          const sp = this.addMarkSprite(m, host, this.surfacePoint(R, phi, spread), true);
          this.surfacePins.push({ sp, R, phi, spread });
        });
        // 궤도 거점·개척선: 행성 오른쪽에 나란히(대기 부유 기지는 행성 위)
        orbital.forEach((m, i) => {
          const p = m.kind === 'floatbase' ? new THREE.Vector3(0, R * 1.15, -R * 0.2 - i * 0.6) : new THREE.Vector3(R * 1.75 + i * R * 0.75, 0, 0);
          if (m.kind === 'habitat' && !m.ghost) {
            addStruct(habitatModel(R * 0.3), host, p);
            this.addMarkSprite(m, host, p.clone().add(new THREE.Vector3(0, R * 0.35, -R * 0.5)), false);
          } else this.addMarkSprite(m, host, p, false);
        });
      } else {
        // 위성·큰 소행성·소행성대: 천체 옆에 나란히(궤도 거점은 조금 위)
        list.forEach((m, k) => {
          const p = new THREE.Vector3(R * 2.2 + k * 0.75, m.loc === 'surface' ? 0.1 : 0.55, 0);
          if (m.kind === 'habitat' && !m.ghost) addStruct(habitatModel(0.22), host, p.clone().add(new THREE.Vector3(0, -0.35, 0)));
          this.addMarkSprite(m, host, p, false);
        });
      }
    }
    this.placedView = this.viewKey();
    this.markStale = true;
    this.updateOrbits();
    this.dirty = true;
    this.placeSelRing();
  }

  private viewKey(): string {
    return `${this.elev.toFixed(2)}|${this.az.toFixed(2)}`;
  }

  private surfacePoint(R: number, phi: number, spread: number): THREE.Vector3 {
    const ce = Math.cos(this.elev);
    const camDir = new THREE.Vector3(ce * Math.sin(this.az), Math.sin(this.elev), ce * Math.cos(this.az)).normalize();
    const right = new THREE.Vector3(Math.cos(this.az), 0, -Math.sin(this.az));
    const up = new THREE.Vector3().crossVectors(camDir, right).normalize().negate();
    const dir = camDir.add(right.multiplyScalar(Math.cos(phi) * spread)).add(up.multiplyScalar(Math.sin(phi) * spread)).normalize();
    return dir.multiplyScalar(R * 1.02);
  }

  private placeSurface(): void {
    this.placedView = this.viewKey();
    for (const pin of this.surfacePins) pin.sp.position.copy(this.surfacePoint(pin.R, pin.phi, pin.spread));
    this.markStale = true;
    this.updateOrbits();
    this.placeSelRing();
  }

  private addMarkSprite(m: Marker, parent: THREE.Object3D, local: THREE.Vector3, surface: boolean): THREE.Sprite {
    const key = `${m.kind}|${surface}`;
    let tex = this.iconCache.get(key);
    if (!tex) {
      tex = iconTexture(BASE_ICON[m.kind], surface ? '#e6f3ff' : '#cfe3ff', surface ? '#173f63' : '#132036', surface ? '#6fb8e6' : '#3a6aa8');
      this.iconCache.set(key, tex);
    }
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: !surface, opacity: m.ghost ? 0.45 : 1 }));
    sp.position.copy(local);
    sp.renderOrder = surface ? 5 : 3;
    const id = m.id;
    sp.userData.sel = (m.ghost ? null : ({ type: 'base', id: m.id } satisfies Selection)) as Selection | null;
    sp.userData.name = m.ghost ? m.name : `${m.name}`;
    sp.userData.mark = m.id;
    parent.add(sp);
    // 아이콘 크기: 공간의 로그 비례(화면 14~34px)
    const px = Math.max(14, Math.min(34, 15 + 4 * Math.log10(Math.max(100, m.space) / 100)));
    this.markObjs.push(sp);
    this.markSprites.push({ sp, px, surface, id });
    if (sp.userData.sel) this.pickables.push(sp);
    else {
      sp.userData.ghost = true;
      this.pickables.push(sp);
    }
    this.markPos.set(m.id, this.track(sp, new THREE.Vector3(), this.markTrackers));
    this.markPx.set(m.id, px);
    return sp;
  }

  private addLabel(text: string, anchor: THREE.Object3D, local: THREE.Vector3, minMode: ArrowMode, offset: number): HTMLSpanElement {
    const el = h('span', { class: `label3d m-${minMode}` }, text);
    this.labels.append(el);
    this.labelEls.push({ el, pos: this.track(anchor, local), minMode, offset });
    return el;
  }

  // ---------------------------------------------------------------- 카메라
  private resize(): void {
    const r = this.el.getBoundingClientRect();
    if (r.width < 10 || r.height < 10) return;
    this.W = r.width;
    this.H = r.height;
    this.renderer.setSize(this.W, this.H, false);
    this.camera.aspect = this.W / this.H;
    this.camera.updateProjectionMatrix();
    this.overlay.setAttribute('viewBox', `0 0 ${this.W} ${this.H}`);
    if (!this.fitted) {
      this.fitted = true;
      this.fit();
    }
    this.dirty = true;
  }

  fit(): void {
    const maxR = Math.max(10, this.maxOrbitR + 3);
    const tanH = Math.tan(((FOV / 2) * Math.PI) / 180);
    const byW = maxR / (tanH * this.camera.aspect);
    const byH = (maxR * Math.sin(this.elev) + 4) / tanH;
    this.dist = Math.max(byW, byH) * 1.08;
    this.target.set(0, 0, 0);
    this.applyCamera();
  }

  private applyCamera(): void {
    this.dist = Math.max(2.2, Math.min(400, this.dist));
    const lim = this.maxOrbitR + 20;
    this.target.x = Math.max(-lim, Math.min(lim, this.target.x));
    this.target.z = Math.max(-lim, Math.min(lim, this.target.z));
    this.elev = Math.max(ELEV_MIN, Math.min(ELEV_MAX, this.elev));
    const ce = Math.cos(this.elev);
    this.camera.position.set(this.target.x + this.dist * ce * Math.sin(this.az), this.target.y + this.dist * Math.sin(this.elev), this.target.z + this.dist * ce * Math.cos(this.az));
    this.camera.up.set(-Math.sin(this.az), 0, -Math.cos(this.az));
    this.camera.lookAt(this.target);
    this.camera.updateMatrixWorld();
    if (this.viewKey() !== this.placedView) this.placeSurface();
    this.dirty = true;
  }

  private planePoint(cx: number, cy: number): THREE.Vector3 | null {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((cx / this.W) * 2 - 1, -(cy / this.H) * 2 + 1), this.camera);
    const p = new THREE.Vector3();
    return ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -this.target.y), p) ? p : null;
  }

  zoomAt(f: number, cx = this.W / 2, cy = this.H / 2): void {
    if (this.focusSel) {
      this.dist *= f;
      this.applyCamera();
      return;
    }
    const before = this.planePoint(cx, cy);
    this.dist *= f;
    this.applyCamera();
    const after = this.planePoint(cx, cy);
    if (before && after) {
      this.target.add(before.sub(after));
      this.applyCamera();
    }
  }

  private panBy(x0: number, y0: number, x1: number, y1: number): void {
    if (this.focusSel) this.focus(null);
    const a = this.planePoint(x0, y0);
    const b = this.planePoint(x1, y1);
    if (a && b) {
      this.target.add(a.sub(b));
      this.target.y = 0;
      this.applyCamera();
    }
  }

  private rotateView(dx: number, dy: number): void {
    this.az -= dx * 0.008;
    this.elev += dy * 0.006;
    this.applyCamera();
  }

  private key(e: KeyboardEvent): void {
    if (document.querySelector('.modal-back')) return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    if (!this.el.isConnected || this.el.offsetParent === null) return;
    const step = 60;
    if (e.key === '=' || e.key === '+') this.zoomAt(1 / 1.3);
    else if (e.key === '-' || e.key === '_') this.zoomAt(1.3);
    else if (e.key === '0') this.resetView();
    else if (e.key === 'ArrowLeft') this.panBy(this.W / 2, this.H / 2, this.W / 2 + step, this.H / 2);
    else if (e.key === 'ArrowRight') this.panBy(this.W / 2, this.H / 2, this.W / 2 - step, this.H / 2);
    else if (e.key === 'ArrowUp') this.panBy(this.W / 2, this.H / 2, this.W / 2, this.H / 2 + step);
    else if (e.key === 'ArrowDown') this.panBy(this.W / 2, this.H / 2, this.W / 2, this.H / 2 - step);
    else return;
    hideTip();
    e.preventDefault();
  }

  private bindInput(): void {
    const el = this.renderer.domElement;
    const local = (e: { clientX: number; clientY: number }) => {
      const r = el.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top] as const;
    };
    el.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        hideTip();
        const [x, y] = local(e);
        this.zoomAt(Math.exp(e.deltaY * 0.0012), x, y);
      },
      { passive: false },
    );
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('mousedown', (e) => {
      if (e.button === 1) e.preventDefault();
    });

    const touches = new Map<number, { x: number; y: number }>();
    let panning = false;
    let rotating = false;
    let moved = 0;
    let twoMoved = 0;
    let downBtn = -1;
    let last: [number, number] = [0, 0];
    let pinch = 0;
    el.addEventListener('pointerdown', (e) => {
      const p = local(e);
      if (e.pointerType === 'touch') {
        touches.set(e.pointerId, { x: p[0], y: p[1] });
        if (touches.size === 2) {
          const [a, b] = [...touches.values()];
          pinch = Math.hypot(a.x - b.x, a.y - b.y);
          last = [(a.x + b.x) / 2, (a.y + b.y) / 2];
          twoMoved = 0;
        } else {
          last = [p[0], p[1]];
        }
        moved = touches.size >= 2 ? 99 : 0;
        downBtn = 0;
        el.setPointerCapture(e.pointerId);
        return;
      }
      if (e.button === 1 || (e.buttons & 3) === 3) {
        panning = true;
        rotating = false;
        el.setPointerCapture(e.pointerId);
        el.classList.add('panning');
      }
      if (e.button === 0) {
        downBtn = 0;
        moved = 0;
        el.setPointerCapture(e.pointerId);
      }
      last = [p[0], p[1]];
    });
    el.addEventListener('pointermove', (e) => {
      const p = local(e);
      if (e.pointerType === 'touch' && touches.has(e.pointerId)) {
        touches.set(e.pointerId, { x: p[0], y: p[1] });
        if (touches.size === 2) {
          const [a, b] = [...touches.values()];
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          const mid: [number, number] = [(a.x + b.x) / 2, (a.y + b.y) / 2];
          if (pinch > 0 && d > 0) this.zoomAt(pinch / d, mid[0], mid[1]);
          twoMoved += Math.hypot(mid[0] - last[0], mid[1] - last[1]);
          if (!this.focusSel || twoMoved > 14) this.panBy(last[0], last[1], mid[0], mid[1]);
          pinch = d;
          last = mid;
          moved = 99;
          hideTip();
        } else if (touches.size === 1) {
          const dx = p[0] - last[0];
          const dy = p[1] - last[1];
          moved += Math.abs(dx) + Math.abs(dy);
          if (moved > 6) {
            this.rotateView(dx, dy);
            hideTip();
          }
          last = [p[0], p[1]];
        }
        return;
      }
      if (!panning && (e.buttons & 3) === 3) {
        panning = true;
        rotating = false;
        el.classList.remove('rotating');
        el.setPointerCapture(e.pointerId);
        el.classList.add('panning');
      }
      if (panning) {
        hideTip();
        this.panBy(last[0], last[1], p[0], p[1]);
        last = [p[0], p[1]];
        moved = 99;
        return;
      }
      if (e.buttons === 1 && downBtn === 0) {
        const dx = p[0] - last[0];
        const dy = p[1] - last[1];
        moved += Math.abs(dx) + Math.abs(dy);
        if (moved > 4) {
          if (!rotating) {
            rotating = true;
            el.classList.add('rotating');
          }
          hideTip();
          this.rotateView(dx, dy);
        }
        last = [p[0], p[1]];
        return;
      }
      last = [p[0], p[1]];
      if (!e.buttons) this.hover(p[0], p[1], e.clientX, e.clientY);
    });
    const end = (e: PointerEvent) => {
      const p = local(e);
      if (e.pointerType === 'touch') {
        touches.delete(e.pointerId);
        if (touches.size < 2) pinch = 0;
        if (touches.size === 0 && moved <= 6 && e.type === 'pointerup') this.pick(p[0], p[1]);
        if (touches.size === 1) {
          const [a] = [...touches.values()];
          last = [a.x, a.y];
          moved = 99;
        }
        return;
      }
      if (panning && (e.buttons & 3) !== 3 && !(e.buttons & 4)) {
        panning = false;
        el.classList.remove('panning');
      }
      if (rotating && !(e.buttons & 1)) {
        rotating = false;
        el.classList.remove('rotating');
      }
      if (e.type === 'pointerup' && e.button === 0 && downBtn === 0 && moved <= 4 && !panning) this.pick(p[0], p[1]);
      if (!(e.buttons & 1)) downBtn = -1;
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('pointerleave', () => {
      hideTip();
      el.style.cursor = '';
    });
  }

  private raycast(x: number, y: number): THREE.Object3D | null {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((x / this.W) * 2 - 1, -(y / this.H) * 2 + 1), this.camera);
    const shown = (o: THREE.Object3D | null): boolean => {
      for (let x = o; x; x = x.parent) if (!x.visible) return false;
      return true;
    };
    const hits = ray.intersectObjects(this.pickables, false).filter((hh) => shown(hh.object));
    if (!hits.length) return null;
    const mark = hits.find((hh) => hh.object.userData.mark);
    return (mark ?? hits[0]).object;
  }

  private lastHover = 0;
  private hover(x: number, y: number, cx: number, cy: number): void {
    const now = performance.now();
    if (now - this.lastHover < 50) return;
    this.lastHover = now;
    const o = this.raycast(x, y);
    this.renderer.domElement.style.cursor = o && o.userData.sel ? 'pointer' : '';
    if (o) showTip(this.hoverHtml(o), cx, cy);
    else hideTip();
  }

  private hoverHtml(o: THREE.Object3D): string {
    const s = this.st;
    const name = esc(String(o.userData.name ?? ''));
    const sel = o.userData.sel as Selection | null;
    if (s && sel?.type === 'base') {
      const b = s.bases.find((x) => x.id === sel.id);
      if (b) {
        const sites = s.sites.filter((x) => x.base === b.id).length;
        return `<b>${name}</b><br>${BASES[b.kind].name} · 사는 사람 ${num(b.residents)} · 공간 ${num(b.space)}${sites ? ` · 공사 ${sites}` : ''}<br><span class="muted">누르면 거점 상세</span>`;
      }
    }
    if (o.userData.ghost) {
      const st = s?.sites.find((x) => `site:${x.id}` === o.userData.mark);
      if (st) return `<b>${name}</b><br>${siteLine(st)}<br><span class="muted">${esc(st.reason)}</span>`;
    }
    if (sel?.type === 'body') {
      const b = this.world.bodies[sel.id];
      return `<b>${name}</b>${b ? `<br>${esc(this.spec.bodies.find((x) => x.id === sel.id)?.typeLabel ?? this.spec.bodies.flatMap((x) => x.features ?? []).find((f) => f.id === sel.id)?.desc.split('.')[0] ?? '')}` : ''}<br><span class="muted">누르면 천체 정보</span>`;
    }
    return `<b>${name}</b>`;
  }

  private pick(x: number, y: number): void {
    const o = this.raycast(x, y);
    // 세우는 중인 새 거점(반투명)은 고를 수 없다: 말풍선만
    if (o?.userData.ghost) return;
    const sel = (o?.userData.sel as Selection | undefined) ?? null;
    this.selected = sel;
    this.placeSelRing();
    this.opts.onSelect(sel);
  }

  private posOf(sel: Selection): [THREE.Vector3, number] | null {
    if (sel.type === 'star') return [this.bodyPos.get(STAR)!, STAR_R];
    if (sel.type === 'body') {
      const p = this.bodyPos.get(sel.id);
      return p ? [p, this.bodyR.get(sel.id) ?? 1] : null;
    }
    const p = this.markPos.get(sel.id);
    return p ? [p, 0.35] : null;
  }

  private placeSelRing(): void {
    const hit = this.selected ? this.posOf(this.selected) : null;
    if (!hit) {
      this.selRing.visible = false;
      return;
    }
    this.selRing.visible = true;
    this.selRing.position.copy(hit[0]);
    this.selRing.scale.set(hit[1] * 2.9, hit[1] * 2.9, 1);
  }

  private followFocus(): void {
    if (!this.focusSel) return;
    const hit = this.posOf(this.focusSel);
    if (!hit) {
      this.focus(null);
      return;
    }
    if (this.target.distanceToSquared(hit[0]) < 1e-10) return;
    this.target.copy(hit[0]);
    this.applyCamera();
  }

  // ---------------------------------------------------------------- 매 프레임
  private frame(t: number): void {
    const dt = Math.min(0.1, (t - this.lastT) / 1000);
    this.lastT = t;
    // 날짜는 부드럽게 따라간다(재생은 100ms마다 달을 조금씩 넘긴다)
    if (this.day !== this.dayTarget) {
      const d = this.dayTarget - this.day;
      this.day = Math.abs(d) < 0.05 ? this.dayTarget : this.day + d * Math.min(1, dt * 8);
    }
    for (const sp of this.spinners) {
      sp.obj.rotation.y += sp.ay * dt;
      sp.obj.rotation.x += sp.ax * dt;
    }
    const moved = this.updateOrbits();
    if (this.focusSel) this.followFocus();
    if (moved) this.placeSelRing();
    this.selRing.material.rotation += dt * 0.4;
    for (const m of this.structs) m.tick(dt);
    const tanH = Math.tan(((FOV / 2) * Math.PI) / 180);
    const wp = new THREE.Vector3();
    for (const it of this.markSprites) {
      const d = this.camera.position.distanceTo(it.sp.getWorldPosition(wp));
      const perPx = (2 * d * tanH) / this.H;
      const sc = it.px * perPx;
      it.sp.scale.set(sc, sc, 1);
      it.sp.visible = !(it.surface && this.mode === 'far');
    }
    this.renderer.render(this.scene, this.camera);
    if (moved && t - this.lastArrow > 33) this.dirty = true;
    if (this.dirty) {
      this.dirty = false;
      this.lastArrow = performance.now();
      this.updateOverlay();
    }
    this.raf = requestAnimationFrame((tt) => this.frame(tt));
  }

  private project(v: THREE.Vector3): [number, number, boolean] {
    const p = v.clone().project(this.camera);
    return [((p.x + 1) / 2) * this.W, ((1 - p.y) / 2) * this.H, p.z < 1];
  }

  private screenRadius(center: THREE.Vector3, r: number): number {
    const [x0, y0] = this.project(center);
    const [x1, y1] = this.project(center.clone().add(new THREE.Vector3(r, 0, 0)));
    return Math.hypot(x1 - x0, y1 - y0);
  }

  private arrowMode(): { mode: ArrowMode; sys: SysInfo | null } {
    let best: SysInfo | null = null;
    let bestD = Infinity;
    for (const sy of this.systems) {
      const [x, y] = this.project(sy.center);
      const d = Math.hypot(x - this.W / 2, y - this.H / 2);
      if (d < bestD) {
        bestD = d;
        best = sy;
      }
    }
    if (!best) return { mode: 'far', sys: null };
    const rpx = this.screenRadius(best.center, best.radius);
    const minDim = Math.min(this.W, this.H);
    if (rpx < minDim * 0.16) return { mode: 'far', sys: best };
    if (rpx < minDim * 0.85) return { mode: 'mid', sys: best };
    return { mode: 'near', sys: best };
  }

  /** 화면 위 거점 표시의 자리(보이지 않으면 null) */
  private markScreen(id: string): ScreenNode | null {
    const p = this.markPos.get(id);
    if (!p) return null;
    const it = this.markSprites.find((x) => x.id === id);
    if (it && !it.sp.visible) return null;
    const [x, y, ok] = this.project(p);
    return ok ? { x, y, r: (this.markPx.get(id) ?? 20) / 2 } : null;
  }

  private bodyScreen(id: string): ScreenNode | null {
    const p = this.bodyPos.get(id);
    if (!p) return null;
    const [x, y, ok] = this.project(p);
    return ok ? { x, y, r: Math.max(5, this.screenRadius(p, this.bodyR.get(id) ?? 0.5)) } : null;
  }

  private updateOverlay(): void {
    const { mode, sys } = this.arrowMode();
    this.mode = mode;
    this.el.dataset.mode = mode;
    const rank = { far: 0, mid: 1, near: 2 };
    for (const lb of this.labelEls) {
      const [x, y, ok] = this.project(lb.pos);
      const show = ok && rank[mode] >= rank[lb.minMode] && x > -60 && x < this.W + 60 && y > -20 && y < this.H + 20;
      lb.el.style.display = show ? '' : 'none';
      if (show) lb.el.style.transform = `translate(${x.toFixed(1)}px, ${(y + lb.offset).toFixed(1)}px) translate(-50%, 0)`;
    }
    while (this.arrowLayer.firstChild) this.arrowLayer.removeChild(this.arrowLayer.firstChild);
    while (this.markLayer.firstChild) this.markLayer.removeChild(this.markLayer.firstChild);
    const s = this.st;
    if (!s) return;
    this.drawMarks(s);
    if (!this.arrowsOn) return;
    this.drawFlows(s, mode, sys);
  }

  /** 공사 진행 링, 새 거점 이동 경로, 탐사 미션 */
  private drawMarks(s: SimState): void {
    const L = this.markLayer;
    const ring = (n: ScreenNode, frac: number, cls: string, tip: string) => {
      const r = n.r + 4;
      const c = 2 * Math.PI * r;
      const g = svg('g', { class: `site-ring ${cls}` });
      g.append(svg('circle', { cx: n.x.toFixed(1), cy: n.y.toFixed(1), r: r.toFixed(1), class: 'bg' }));
      g.append(svg('circle', { cx: n.x.toFixed(1), cy: n.y.toFixed(1), r: r.toFixed(1), class: 'fg', 'stroke-dasharray': `${(c * Math.max(0.02, frac)).toFixed(1)} ${c.toFixed(1)}`, transform: `rotate(-90 ${n.x.toFixed(1)} ${n.y.toFixed(1)})` }));
      const t = svg('title');
      t.textContent = tip;
      g.append(t);
      L.append(g);
    };
    // 거점 안 공사: 평균 진행률
    const byBase = new Map<string, Site[]>();
    for (const st of s.sites) if (st.kind !== 'newbase' && st.base) (byBase.get(st.base) ?? byBase.set(st.base, []).get(st.base)!).push(st);
    for (const [bid, list] of byBase) {
      const n = this.markScreen(bid);
      if (!n) continue;
      const frac = list.reduce((a, x) => a + siteFrac(x), 0) / list.length;
      ring(n, frac, list.every((x) => x.phase === 'gather') ? 'gather' : 'build', `공사 ${list.length}곳 · 평균 진행 ${Math.round(frac * 100)}%\n${list.slice(0, 6).map(siteLine).join('\n')}`);
      if (list.length > 1) {
        const tx = svg('text', { x: (n.x + n.r + 6).toFixed(1), y: (n.y - n.r - 2).toFixed(1), class: 'site-count' });
        tx.textContent = String(list.length);
        L.append(tx);
      }
    }
    // 세우는 중인 새 거점
    const home = this.bodyScreen(this.world.home);
    for (const st of s.sites) {
      if (st.kind !== 'newbase' || !st.body) continue;
      if (st.phase === 'travel') {
        const to = this.bodyScreen(st.body);
        if (home && to && st.body !== this.world.home) this.path(home, to, 'people', `${this.world.bodies[st.body]?.name ?? st.body}로 가는 개척 인력 · ${st.travelLeft}개월 남음 · 사람 ${Math.round(st.crew.h)} · 드론 ${Math.round(st.crew.d)}`);
        continue;
      }
      const n = this.markScreen(`site:${st.id}`);
      if (n) ring(n, siteFrac(st), st.phase, siteLine(st));
    }
    // 탐사 미션
    for (const ms of s.missions) {
      const to = this.bodyScreen(ms.body);
      const name = this.world.bodies[ms.body]?.name ?? ms.body;
      if (!to) continue;
      if (ms.phase === 'travel' && home) this.path(home, to, 'probe', `탐사선 → ${name} · ${ms.left}개월 남음 · 드론 ${ms.drones}대`);
      else if (ms.phase === 'survey') {
        const c = svg('circle', { cx: to.x.toFixed(1), cy: to.y.toFixed(1), r: (to.r + 8).toFixed(1), class: 'survey-ring' });
        const t = svg('title');
        t.textContent = `${name} 조사 중 · ${ms.left}개월 남음 · 드론 ${ms.drones}대`;
        c.append(t);
        L.append(c);
      } else if (ms.phase === 'build' && home) {
        const g = svg('g', { class: 'probe-build', transform: `translate(${(home.x + home.r + 4).toFixed(1)} ${(home.y + home.r).toFixed(1)}) scale(0.6)` });
        g.innerHTML = `<path d="${PROBE_ICON}"/>`;
        const t = svg('title');
        t.textContent = `${name} 탐사선을 만드는 중 · ${ms.left}개월 남음`;
        g.append(t);
        L.append(g);
      }
    }
  }

  private path(a: ScreenNode, b: ScreenNode, cls: string, tip: string): void {
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2 - Math.hypot(b.x - a.x, b.y - a.y) * 0.18;
    const p = svg('path', { d: `M${a.x.toFixed(1)} ${a.y.toFixed(1)} Q${mx.toFixed(1)} ${my.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`, class: `travel-path ${cls}` });
    const t = svg('title');
    t.textContent = tip;
    p.append(t);
    this.markLayer.append(p);
  }

  /** 이번 달 흐름 + 최근 FLOW_HOLD개월 안에 보였던 흐름(반대 방향이 생기면 버린다). 커서가 뒤로 가면 기억을 비운다 */
  private heldFlows(s: SimState): RouteFlow[] {
    if (s.m < this.flowHoldM) {
      this.flowHold.clear();
      this.flowRun.clear();
    }
    const newMonth = s.m !== this.flowHoldM;
    this.flowHoldM = s.m;
    const now = transportFlows(s);
    const nowKeys = new Set(now.map((f) => `${f.from}>${f.to}`));
    for (const f of now) {
      const k = `${f.from}>${f.to}`;
      this.flowHold.set(k, { m: s.m, flow: f });
      if (newMonth) {
        const r = this.flowRun.get(k);
        this.flowRun.set(k, { m: s.m, n: r && r.m === s.m - 1 ? r.n + 1 : 1 });
      }
    }
    const out = [...now];
    for (const [k, h] of this.flowHold) {
      if (nowKeys.has(k)) continue;
      const rev = this.flowRun.get(`${h.flow.to}>${h.flow.from}`);
      const flipped = !!rev && rev.m === s.m && rev.n >= FLOW_REV;
      if (s.m - h.m > FLOW_HOLD || flipped || !s.bases.some((b) => b.id === h.flow.from) || !s.bases.some((b) => b.id === h.flow.to)) {
        this.flowHold.delete(k);
        continue;
      }
      out.push(h.flow);
    }
    return out;
  }

  /** 수송 화살표(거점별 순수지로 어림한 흐름) */
  private drawFlows(s: SimState, mode: ArrowMode, sys: SysInfo | null): void {
    const flows = this.heldFlows(s);
    if (!flows.length) return;
    const byId = new Map(s.bases.map((b) => [b.id, b]));
    const lineOfBase = (b: Base) => (b.loc === 'star' ? STAR : this.lineOf.get(b.body) ?? b.body);
    const nodeOf = (id: string): string | null => {
      const b = byId.get(id);
      if (!b) return null;
      const lb = lineOfBase(b);
      if (mode === 'far') return `body:${lb}`;
      if (!sys || lb !== sys.id) return null;
      return `mark:${b.id}`;
    };
    const nodePos = (key: string): ScreenNode | null => {
      const id = key.slice(key.indexOf(':') + 1);
      if (key.startsWith('mark:')) {
        const n = this.markScreen(id);
        if (n) return n;
        const b = byId.get(id);
        return b ? this.bodyScreen(b.body) : null;
      }
      return id === STAR ? this.bodyScreen(STAR) : this.bodyScreen(id);
    };
    const nameOf = (key: string) => {
      const id = key.slice(key.indexOf(':') + 1);
      if (key.startsWith('mark:')) return byId.get(id)?.name ?? id;
      return id === STAR ? this.spec.star.name : this.world.bodies[id]?.name ?? id;
    };
    const agg = new Map<string, { from: string; to: string; group: FlowGroup; t: number; res: Partial<Record<ResId, number>>; parts: string[] }>();
    for (const f of flows) {
      const a = nodeOf(f.from);
      const b = nodeOf(f.to);
      if (!a || !b || a === b) continue;
      for (const [r, amt] of Object.entries(f.res) as [ResId, number][]) {
        const group = FLOW_GROUP_OF[r];
        const k = `${a}>${b}>${group}`;
        let cur = agg.get(k);
        if (!cur) agg.set(k, (cur = { from: a, to: b, group, t: 0, res: {}, parts: [] }));
        cur.res[r] = (cur.res[r] ?? 0) + amt;
        cur.t += amt * RES_MASS_OF(r);
      }
      const pa = `${byId.get(f.from)?.name} → ${byId.get(f.to)?.name}`;
      for (const cur of agg.values()) if (cur.from === a && cur.to === b && !cur.parts.includes(pa)) cur.parts.push(pa);
    }
    const nodes = new Map<string, ScreenNode>();
    const specs: ArrowSpec[] = [];
    for (const a of agg.values()) {
      if (a.t < 0.05) continue;
      for (const key of [a.from, a.to]) {
        if (nodes.has(key)) continue;
        const np = nodePos(key);
        if (np) nodes.set(key, np);
      }
      specs.push({
        from: a.from,
        to: a.to,
        color: FLOW_COLOR[a.group],
        weight: a.t,
        group: a.group,
        tip: () => {
          const rows = (Object.entries(a.res) as [ResId, number][]).sort((x, y) => y[1] * RES_MASS_OF(y[0]) - x[1] * RES_MASS_OF(x[0])).map(([r, v]) => `<li>${esc(RES_NAME[r])} ${num(v)}/월</li>`).join('');
          return `<b>${esc(a.group)} 수송(어림)</b><br>${esc(nameOf(a.from))} → ${esc(nameOf(a.to))} · <b>${num(a.t)} t/월</b><ul class="tip-list">${rows}</ul>${a.parts.length > 1 ? `<span class="muted">${a.parts.slice(0, 5).map(esc).join('<br>')}</span>` : ''}`;
        },
      });
    }
    const [sx, sy] = mode === 'far' ? this.project(new THREE.Vector3()) : sys ? this.project(sys.center) : [this.W / 2, this.H / 2];
    drawArrows(this.arrowLayer, specs, nodes, [sx, sy]);
  }
}

const RES_MASS_OF = (r: ResId) => RES_MASS[r];

/** 스웜 구획 용량 합 × 단위 출력(kW, 별빛 계수 없이 어림) */
function swarmPower(s: SimState): number {
  let v = 0;
  for (const b of s.bases) if (b.loc === 'star') v += (b.fac.swarm?.cap ?? 0) * 100000;
  return Math.round(Math.log10(Math.max(1, v)) * 4);
}

function rr(i: number): number {
  const x = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function orbitAU(b: Body): number {
  if (b.orbitRangeAU) return Math.sqrt(b.orbitRangeAU[0] * b.orbitRangeAU[1]);
  return b.orbitAU ?? 1;
}
