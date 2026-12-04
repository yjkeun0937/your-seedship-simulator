// 3D 항성계 화면(0.1.3, 0.1.4에서 기울이기, 0.3.2에서 공전·시점 조작·포커스)
// - 시점 조작(0.3.2): 왼쪽 버튼(터치는 한 손가락)을 누른 채 끌면 화면 가운데를 축으로 시점이 돈다.
//   좌우로 끌면 방향(방위각), 위아래로 끌면 기울기(28°~90°)가 바뀐다. 오른쪽 버튼만으로 하는 조작은 없다.
//   이동은 가운데 버튼, 왼쪽+오른쪽 버튼 함께 끌기, 화살표 키, 터치 두 손가락 끌기. 확대·축소는 휠, +/− 키, 두 손가락 벌리기·모으기.
//   0 키나 초기화 버튼은 기울기·방향·확대를 처음으로 되돌리고 포커스를 푼다.
// - 공전(0.3.2): 천체는 게임 날짜에 따라 항성 둘레를 돈다(리플레이·되감기와 같은 자리).
//   3배속에서 가장 안쪽 행성이 약 50초에 한 바퀴(0.3.3), 바깥 행성은 (궤도 반지름 비)^0.75배로 느리다(실제 주기 비의 제곱근).
//   위성은 3배속 기준 40초. 공전은 켜고 끌 수 있다(0.3.3). 행성에 딸린 위성·시설·구조물·이름표가 함께 움직인다.
// - 포커스(0.3.2): 고른 오브젝트를 화면 가운데에 두고 공전해도 따라간다. 화면을 옮기거나 초기화하면 풀린다.
// - 소행성대는 작은 알갱이 띠와, 기지가 들어설 수 있는 '큰 소행성'을 따로 그린다.
// - 이동 화살표: 축소(천체계 사이) / 중간(한 행성계 안) / 확대(행성계 안, 표면 정착지 하나하나까지). 켜고 끌 수 있다.
// - 천체·구조물을 누르면 선택을 알린다(정보 상자는 게임 화면이 그린다).

import * as THREE from 'three';
import { STAR_BODY, type Body, type PlayRecord, type Site } from '../../core/types';
import type { Snapshot } from '../../core/timeline';
import { DAYS_PER_YEAR } from '../../core/time';
import { deriveFlows, lineBodyId } from '../../core/flows';
import { fmtPower, fmtTons, h, s } from '../dom';
import { FLOW_COLOR, SITE_ICON } from '../icons';
import { esc, hideTip, showTip } from '../tooltip';
import { asteroidGeometry, asteroidMaterial, lookFor } from './asteroid';
import { dysonSwarmModel, elevatorModel, habitatModel, swarmSpec, type StructureModel } from './structures';
import { drawArrows, type ArrowSpec, type ScreenNode } from './arrows';
import { sameSelection } from './sameSelection';
import { bandsTexture, dotTexture, glowTexture, iconTexture, oceanTexture, ringTexture, rockyTexture, starTexture } from './textures';

export type Selection =
  | { type: 'star' }
  | { type: 'body'; id: string }
  | { type: 'moon'; id: string }
  | { type: 'feature'; body: string; id: string }
  | { type: 'site'; id: string };


const ELEV_MIN = (28 * Math.PI) / 180; // 시선이 평면과 이루는 각(기본값이자 최소)
const ELEV_MAX = Math.PI / 2; // 바로 위
const FOV = 36;
const STAR_R = 3;
const HOUSE = 'M4 20V10l8-6 8 6v10H4z M10 20v-6h4v6';
/** 0.3.3: 3배속(1초 = 1/12년)에서 가장 안쪽 행성이 50초에 한 바퀴(0.3.2의 10초에서 1/5로 늦춤) → 게임 날짜로 약 1,522일 */
export const ORBIT_INNER_DAYS = (50 * DAYS_PER_YEAR) / 12;
/** 0.3.3: 위성의 최소 표시 주기(3배속 40초) */
export const ORBIT_MOON_DAYS = (40 * DAYS_PER_YEAR) / 12;

/** 0.3.2: 표시 공전 주기(게임 날짜). 실제 주기 비(궤도 반지름 비의 1.5제곱)의 제곱근만큼 늘린다 */
export function displayPeriodDays(au: number, innerAU: number): number {
  return ORBIT_INNER_DAYS * Math.pow(Math.max(1, au / innerAU), 0.75);
}

type ArrowMode = 'far' | 'mid' | 'near';

interface SysInfo {
  id: string; // 선 위 천체 id
  center: THREE.Vector3; // bodyPos와 같은 객체(매 프레임 갱신)
  radius: number; // 행성계 경계(월드)
}

/** 위치를 따라가는 점: obj의 로컬 좌표 local을 월드로 옮긴 값을 v에 둔다 */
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

export interface View3DOptions {
  onSelect: (sel: Selection | null) => void;
  /** 0.3.2: 포커스가 바뀌면(사용자가 화면을 옮겨 풀린 경우 포함) 알린다 */
  onFocus?: (sel: Selection | null) => void;
}

export class SystemView3D {
  readonly el: HTMLDivElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private overlay: SVGSVGElement;
  private arrowLayer: SVGGElement;
  private labels: HTMLDivElement;
  private legend: HTMLDivElement;
  private ro: ResizeObserver;
  private raf = 0;
  private W = 800;
  private H = 500;
  private target = new THREE.Vector3();
  private dist = 120;
  private elev = ELEV_MIN;
  /** 0.3.2: 방위각(시선을 세로축으로 돌린 각) */
  private az = 0;
  private placedView = '';
  private surfacePins: { sp: THREE.Sprite; id: string; R: number; phi: number; spread: number }[] = [];
  private fitted = false;
  private snap: Snapshot | null = null;
  private arrowsOn = true;
  private dirty = true; // 화살표·이름표를 다시 계산할 때
  private lastArrow = 0;
  private lastT = performance.now();

  // 0.3.2: 공전과 위치 추적
  private day = 0;
  private orbitDay = NaN;
  /** 0.3.3: 공전 끄기. 끄면 그 순간의 자리에 멈추고, 다시 켜면 게임 날짜의 자리로 돌아간다 */
  private orbitOn = true;
  private frozenDay = 0;
  private planets: Orbiter[] = [];
  private moons: Orbiter[] = [];
  private belts: { obj: THREE.Object3D; periodDays: number }[] = [];
  private trackers: Tracker[] = [];
  private siteTrackers: Tracker[] = [];
  private maxOrbitR = 40;
  private focusSel: Selection | null = null;

  private bodyPos = new Map<string, THREE.Vector3>(); // 천체(위성 포함) 중심(월드, 매 프레임 갱신)
  private bodyR = new Map<string, number>(); // 보이는 반지름(월드)
  private bodyAnchor = new Map<string, THREE.Object3D>(); // 천체에 딸린 것을 붙이는 묶음(행성계·위성·큰 소행성)
  private featurePos = new Map<string, THREE.Vector3>(); // `${body}/${feature}`
  private sitePos = new Map<string, THREE.Vector3>();
  private systems: SysInfo[] = [];
  private spinners: { obj: THREE.Object3D; ax: number; ay: number }[] = [];
  private pickables: THREE.Object3D[] = [];
  private siteObjs: THREE.Object3D[] = [];
  private structs: StructureModel[] = [];
  private siteKey = '';
  private selRing: THREE.Sprite;
  private selected: Selection | null = null;
  private labelEls: { el: HTMLSpanElement; pos: THREE.Vector3; minMode: ArrowMode; offset: number }[] = [];
  private iconCache = new Map<string, THREE.CanvasTexture>();
  private siteSprites: { sp: THREE.Sprite; base: number; surface: boolean }[] = [];
  private mode: ArrowMode = 'far';
  private readonly onKey = (e: KeyboardEvent) => this.key(e);

  constructor(private rec: PlayRecord, private opts: View3DOptions) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.setClearColor(0x02040a);
    this.camera = new THREE.PerspectiveCamera(FOV, 1.6, 0.05, 3000);
    this.camera.up.set(0, 0, -1); // 바로 위에서 볼 때도 화면 위쪽이 흔들리지 않게
    this.overlay = s('svg', { class: 'arrow-overlay' });
    this.overlay.innerHTML = `<defs><marker id="m-arrow3d" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="context-stroke"/></marker></defs>`;
    this.arrowLayer = s('g');
    this.overlay.append(this.arrowLayer);
    this.labels = h('div', { class: 'label-layer' });
    this.legend = h('div', { class: 'flow-legend' });
    this.legend.innerHTML = (['에너지', '자원', '사람', '정보'] as const).map((k) => `<span><i style="background:${FLOW_COLOR[k]}"></i>${k}</span>`).join('');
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

  /** 0.3.2: 포커스. null이면 푼다 */
  focus(sel: Selection | null): void {
    const was = this.focusSel;
    this.focusSel = sel && this.posOf(sel) ? sel : null;
    if (this.focusSel) this.followFocus();
    if (!sameSelection(was, this.focusSel)) this.opts.onFocus?.(this.focusSel);
  }

  get focused(): Selection | null {
    return this.focusSel;
  }

  /** 0.3.3: 공전 켜기·끄기 */
  setOrbit(on: boolean): void {
    if (!on && this.orbitOn) this.frozenDay = this.day;
    this.orbitOn = on;
  }

  get orbiting(): boolean {
    return this.orbitOn;
  }

  /** 0.3.2: 기울기·방향·확대를 처음으로 되돌리고 포커스를 푼다 */
  resetView(): void {
    this.focus(null);
    this.elev = ELEV_MIN;
    this.az = 0;
    this.fit();
  }

  update(snap: Snapshot): void {
    this.snap = snap;
    this.day = snap.day;
    // 0.3.2: 다이슨 스웜은 모든 스웜 거점 전력 합의 단계(0.25자릿수)가 바뀌면 다시 만든다
    const swarmW = (body: string) => snap.sites.filter((x) => x.kind === '다이슨 스웜' && x.body === body).reduce((a, x) => a + x.energyProdW, 0);
    const key = snap.sites.map((x) => (x.kind === '다이슨 스웜' ? `${x.id}~${swarmSpec(swarmW(x.body)).count}` : x.id)).join(',');
    if (key !== this.siteKey) {
      this.siteKey = key;
      this.buildSites(snap.sites);
    }
    if (performance.now() - this.lastArrow > 150) this.dirty = true;
  }

  // ---------------------------------------------------------------- 장면 만들기
  private track(obj: THREE.Object3D, local = new THREE.Vector3(), list = this.trackers): THREE.Vector3 {
    const v = new THREE.Vector3();
    list.push({ v, obj, local });
    return v;
  }

  private build(): void {
    const sc = this.scene;
    sc.add(new THREE.AmbientLight(0xffffff, 0.75));
    const sun = new THREE.PointLight(0xfff1d6, 2.2, 0, 0);
    sc.add(sun);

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
    const star = new THREE.Mesh(new THREE.SphereGeometry(STAR_R, 48, 32), new THREE.MeshBasicMaterial({ map: starTexture(this.rec.system.star.name, this.rec.system.star.type) }));
    star.userData.sel = { type: 'star' } satisfies Selection;
    star.userData.name = this.rec.system.star.name;
    sc.add(star);
    this.spinners.push({ obj: star, ax: 0, ay: 0.03 });
    this.pickables.push(star);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(({ F: 'rgba(255,250,230,0.9)', G: 'rgba(255,230,140,0.9)', M: 'rgba(255,130,80,0.9)' } as Record<string, string>)[this.rec.system.star.type.charAt(0)] ?? 'rgba(255,214,110,0.9)'), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    glow.scale.set(STAR_R * 4.2, STAR_R * 4.2, 1);
    sc.add(glow);
    this.bodyPos.set('__star', new THREE.Vector3());
    this.bodyR.set('__star', STAR_R);
    this.bodyAnchor.set(STAR_BODY, sc);
    this.addLabel(this.rec.system.star.name, sc, new THREE.Vector3(0, -STAR_R, 0), 'far', 14);

    // 궤도 반지름: 로그 거리 + 최소 간격
    const line = this.rec.system.bodies.filter((b) => b.kind !== '위성').sort((a, b) => orbitAU(a) - orbitAU(b));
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

    // 각도: 황금각으로 흩어 놓아 서로 겹치지 않게(게임 0일의 자리)
    const golden = (137.5 * Math.PI) / 180;
    let ang = (-28 * Math.PI) / 180;
    for (const b of line) {
      const r = orbitR.get(b.id)!;
      const period = displayPeriodDays(orbitAU(b), innerAU);
      // 소행성대는 궤도선(원)을 그리지 않는다(0.2.1)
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

  private planetMaterial(b: Body): THREE.Material {
    let map: THREE.Texture;
    if (b.habitable) map = oceanTexture(b.id);
    else if (b.kind === '가스 행성') map = bandsTexture(b.id, ['#f1d3a1', '#d9a46a', '#c98a52', '#ead1a8', '#b9784a']);
    else if (b.kind === '얼음 행성') map = bandsTexture(b.id, ['#bfe6ee', '#8fc8dc', '#a7d8e6', '#6fa9c0']);
    else map = rockyTexture(b.id, b.kind === '위성' ? '#a7a39d' : '#b09e8a');
    return new THREE.MeshLambertMaterial({ map });
  }

  /** 행성계: 행성·위성·위성 궤도·경계선·시설을 한 묶음(g)에 넣고 묶음째 공전시킨다 */
  private buildPlanet(b: Body, r: number, a0: number, periodDays: number): void {
    const R = this.planetRadius(b);
    const g = new THREE.Group();
    g.position.set(Math.cos(a0) * r, 0, Math.sin(a0) * r);
    this.scene.add(g);
    this.planets.push({ obj: g, r, a0, periodDays });
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(R, 96, 64), this.planetMaterial(b));
    mesh.rotation.z = 0.2;
    mesh.userData.sel = { type: 'body', id: b.id } satisfies Selection;
    mesh.userData.name = b.name;
    g.add(mesh);
    this.spinners.push({ obj: mesh, ax: 0, ay: b.kind === '가스 행성' ? 0.35 : 0.18 });
    this.pickables.push(mesh);
    this.bodyPos.set(b.id, this.track(g));
    this.bodyR.set(b.id, R);
    this.bodyAnchor.set(b.id, g);
    this.addLabel(b.name, g, new THREE.Vector3(0, -R, 0), 'far', 12);

    // 위성
    const moons = this.rec.system.bodies.filter((m) => m.parent === b.id);
    const moonOrbit = R * 2.4;
    moons.forEach((m, i) => {
      const a = (-35 + i * 70) * (Math.PI / 180);
      const anchor = new THREE.Group();
      anchor.position.set(Math.cos(a) * moonOrbit, 0, Math.sin(a) * moonOrbit);
      g.add(anchor);
      // 같은 궤도를 돌므로 같은 주기로 돌아 서로 겹치지 않게 한다
      this.moons.push({ obj: anchor, r: moonOrbit, a0: a, periodDays: ORBIT_MOON_DAYS * (1 + 0.25 * Math.min(2, moons.length - 1)) });
      if (i === 0) this.addOrbit(moonOrbit, 0x6f8fe0, 0.55, g);
      const mr = this.planetRadius(m);
      const mm = new THREE.Mesh(new THREE.SphereGeometry(mr, 48, 32), this.planetMaterial(m));
      mm.userData.sel = { type: 'moon', id: m.id } satisfies Selection;
      mm.userData.name = m.name;
      anchor.add(mm);
      this.spinners.push({ obj: mm, ax: 0, ay: 0.1 });
      this.pickables.push(mm);
      this.bodyPos.set(m.id, this.track(anchor));
      this.bodyR.set(m.id, mr);
      this.bodyAnchor.set(m.id, anchor);
      this.addLabel(m.name, anchor, new THREE.Vector3(0, -mr, 0), 'mid', 10);
    });
    // 위성이 있는 행성계는 흰 점선 경계를 두른다
    if (moons.length) this.addOrbit(R * 3.1, 0xdfe6f2, 0.8, g, true);
    this.systems.push({ id: b.id, center: this.bodyPos.get(b.id)!, radius: R * 3.1 });
  }

  /** 소행성대: 띠·큰 소행성·그 시설을 한 묶음으로 천천히 돌린다 */
  private buildBelt(b: Body, [r0, r1]: [number, number], baseAng: number, periodDays: number): void {
    const g = new THREE.Group();
    this.scene.add(g);
    this.belts.push({ obj: g, periodDays });
    // 알갱이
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

    // 큰 소행성: 띠 위에 고르게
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
      mesh.userData.sel = { type: 'feature', body: b.id, id: f.id } satisfies Selection;
      mesh.userData.name = `${f.name} (${f.kind})`;
      anchor.add(mesh);
      this.spinners.push({ obj: mesh, ax: 0.08 + i * 0.04, ay: 0.18 + (i % 3) * 0.07 });
      this.pickables.push(mesh);
      const key = `${b.id}/${f.id}`;
      this.featurePos.set(key, this.track(anchor));
      this.bodyR.set(key, R);
      this.bodyAnchor.set(key, anchor);
      // 이름 있는 큰 소행성은 행성과 같은 위상: 축소 화면부터 이름을 보인다(0.2.1)
      this.addLabel(f.name, anchor, new THREE.Vector3(0, -R, 0), 'far', 11);
    });
    // 소행성대 자체의 이름은 표시하지 않는다(0.2.1)
    // 띠의 대표 위치: 첫 큰 소행성(없으면 띠 위의 한 점)
    let rep: THREE.Object3D | null = firstAnchor;
    if (!rep) {
      rep = new THREE.Group();
      rep.position.set(Math.cos(baseAng) * ((r0 + r1) / 2), 0, Math.sin(baseAng) * ((r0 + r1) / 2));
      g.add(rep);
    }
    this.bodyPos.set(b.id, this.track(rep));
    this.bodyR.set(b.id, 0.6);
    this.bodyAnchor.set(b.id, rep);
    this.systems.push({ id: b.id, center: this.bodyPos.get(b.id)!, radius: 2.2 });
  }

  /** 0.3.2: 게임 날짜로 공전 각도를 정하고, 따라가는 점들의 월드 위치를 갱신한다 */
  private updateOrbits(force = false): boolean {
    const d = this.orbitOn ? this.day : this.frozenDay;
    const moved = force || d !== this.orbitDay;
    if (moved) {
      this.orbitDay = d;
      // 반시계 방향(위에서 볼 때): 각도가 줄어드는 쪽으로 돈다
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
    if (moved || this.siteTrackersStale) {
      this.siteTrackersStale = false;
      this.scene.updateMatrixWorld();
      for (const t of this.siteTrackers) t.v.copy(t.local).applyMatrix4(t.obj.matrixWorld);
    }
    return moved;
  }
  private siteTrackersStale = true;

  /** 시설 표시(시설 목록이 바뀔 때마다 다시 만든다). 시설은 그 천체의 묶음에 붙어 함께 공전한다 */
  private buildSites(sites: Site[]): void {
    for (const o of this.siteObjs) o.removeFromParent();
    for (const m of this.structs) {
      m.obj.removeFromParent();
      m.obj.traverse((o) => (o as THREE.Mesh).geometry?.dispose?.());
    }
    this.siteObjs = [];
    this.siteSprites = [];
    this.siteTrackers = [];
    this.pickables = this.pickables.filter((o) => o.userData.sel?.type !== 'site');
    this.sitePos.clear();
    this.surfacePins = [];
    this.structs = [];
    const addStruct = (m: StructureModel, parent: THREE.Object3D, at: THREE.Vector3) => {
      m.obj.position.copy(at);
      parent.add(m.obj);
      this.structs.push(m);
    };
    const swarmW = (body: string) => sites.filter((x) => x.kind === '다이슨 스웜' && x.body === body).reduce((a, x) => a + x.energyProdW, 0);

    // 항성 둘레 시설: 다이슨 스웜(모든 스웜 거점의 전력 합으로 모형 하나), 항성 궤도 거주지
    const around = sites.filter((st) => st.body === STAR_BODY);
    let swarmDone = false;
    around.forEach((st, i) => {
      if (st.kind === '다이슨 스웜') {
        if (!swarmDone) addStruct(dysonSwarmModel(STAR_R, swarmSpec(swarmW(STAR_BODY))), this.scene, new THREE.Vector3());
        swarmDone = true;
        const k = around.filter((x, j) => j < i && x.kind === '다이슨 스웜').length;
        this.addSiteSprite(st, this.scene, new THREE.Vector3(STAR_R * 3.4, STAR_R * 0.4, k * 1.1), 0.9, false);
      } else {
        const a = 2.3 + i * 0.9;
        const p = new THREE.Vector3(Math.cos(a) * (STAR_R + 3.2), 0, Math.sin(a) * (STAR_R + 3.2));
        if (st.kind === '우주 거주지') addStruct(habitatModel(0.55), this.scene, p);
        this.addSiteSprite(st, this.scene, p.clone().add(new THREE.Vector3(0, 0.6, -0.9)), 0.6, false);
      }
    });

    const byLine = new Map<string, Site[]>();
    for (const st of sites) {
      if (st.body === STAR_BODY) continue;
      const lb = lineBodyId(this.rec, st.body);
      if (!byLine.has(lb)) byLine.set(lb, []);
      byLine.get(lb)!.push(st);
    }
    for (let [lb, list] of byLine) {
      const g = this.bodyAnchor.get(lb);
      if (!g) continue;
      const R = this.bodyR.get(lb) ?? 1;
      const body = this.rec.system.bodies.find((b) => b.id === lb)!;
      // 우주 엘리베이터: 행성(또는 위성) 중심에서 바깥쪽으로 뻗는다
      const elevators = list.filter((st) => st.kind === '우주 엘리베이터');
      elevators.forEach((st, i) => {
        const host = this.bodyAnchor.get(st.body) ?? g;
        const hr = this.bodyR.get(st.body) ?? R;
        const dir = new THREE.Vector3(-1, 0, 0.25 + i * 0.5).normalize();
        const len = st.body === lb ? hr * 1.9 : hr * 3;
        addStruct(elevatorModel(hr, len, dir), host, new THREE.Vector3());
        this.addSiteSprite(st, host, dir.clone().multiplyScalar(hr + len + hr * 0.25), Math.max(0.5, hr * 0.5), false);
      });
      list = list.filter((st) => st.kind !== '우주 엘리베이터');
      // 0.3.2: 행성·위성 둘레의 스웜(body가 행성·위성): 그 천체 둘레에 작은 모형
      const localSwarm = [...new Set(list.filter((st) => st.kind === '다이슨 스웜').map((st) => st.body))];
      for (const bid of localSwarm) {
        const host = this.bodyAnchor.get(bid) ?? g;
        const hr = this.bodyR.get(bid) ?? R;
        addStruct(dysonSwarmModel(hr * 0.9, swarmSpec(swarmW(bid)), 5), host, new THREE.Vector3());
      }
      // 표면 시설: 카메라를 향한 반구 위에 핀
      const surface = list.filter((st) => st.body === lb && !st.orbital && !st.feature);
      surface.forEach((st, i) => {
        const phi = (i / Math.max(1, surface.length)) * Math.PI * 2 + 0.6;
        const spread = surface.length > 1 ? 0.55 : 0;
        const sp = this.addSiteSprite(st, g, this.surfacePoint(R, phi, spread), R * 0.42, true);
        this.surfacePins.push({ sp, id: st.id, R, phi, spread });
      });
      // 궤도 시설(행성 궤도): 행성 오른쪽에 나란히
      const orbital = list.filter((st) => st.body === lb && st.orbital);
      orbital.forEach((st, i) => {
        const p = new THREE.Vector3(R * 1.75 + i * R * 0.75, 0, 0);
        if (st.kind === '우주 거주지') {
          // 바퀴 모형을 두고 아이콘은 그 위에 띄운다
          addStruct(habitatModel(R * 0.3), g, p);
          this.addSiteSprite(st, g, p.clone().add(new THREE.Vector3(0, R * 0.35, -R * 0.5)), R * 0.45, false);
        } else this.addSiteSprite(st, g, p, R * 0.55, false);
      });
      // 위성 시설: 위성 옆(위성과 함께 돈다)
      const moonSites = list.filter((st) => st.body !== lb && !st.feature);
      const perMoon = new Map<string, number>();
      for (const st of moonSites) {
        const host = this.bodyAnchor.get(st.body);
        if (!host) continue;
        const k = perMoon.get(st.body) ?? 0;
        perMoon.set(st.body, k + 1);
        const mr = this.bodyR.get(st.body) ?? 0.3;
        const p = new THREE.Vector3(mr * 2.2 + k * 0.75, st.orbital ? 0.5 : 0.1, 0);
        if (st.kind === '우주 거주지') addStruct(habitatModel(0.22), host, p.clone().add(new THREE.Vector3(0, -0.35, 0)));
        this.addSiteSprite(st, host, p, 0.6, false);
      }
      // 큰 소행성 시설
      const featSites = list.filter((st) => st.feature);
      for (const st of featSites) {
        const host = this.bodyAnchor.get(`${st.body}/${st.feature}`);
        if (!host) continue;
        const fr = this.bodyR.get(`${st.body}/${st.feature}`) ?? 0.5;
        this.addSiteSprite(st, host, new THREE.Vector3(fr * 1.9, 0.2, 0), 0.6, false);
      }
      // 소행성대인데 큰 소행성이 정해지지 않은 시설
      if (body.kind === '소행성대') {
        list.filter((st) => !st.feature).forEach((st, i) => this.addSiteSprite(st, g, new THREE.Vector3(1.4 + i * 0.7, 0.2, 0), 0.6, false));
      }
    }
    this.placedView = this.viewKey();
    this.siteTrackersStale = true;
    this.updateOrbits();
    this.dirty = true;
    this.placeSelRing();
  }

  private viewKey(): string {
    return `${this.elev.toFixed(2)}|${this.az.toFixed(2)}`;
  }

  /** 표면 핀 자리(행성 묶음의 로컬 좌표): 카메라를 향한 반구 위(시점을 돌리면 따라 옮긴다) */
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
    this.siteTrackersStale = true;
    this.updateOrbits();
    this.placeSelRing();
  }

  private addSiteSprite(st: Site, parent: THREE.Object3D, local: THREE.Vector3, size: number, surface: boolean): THREE.Sprite {
    const path = surface && st.kind === '거주지' ? HOUSE : SITE_ICON[st.kind];
    const key = `${st.kind}|${surface}`;
    let tex = this.iconCache.get(key);
    if (!tex) {
      tex = iconTexture(path, surface ? '#e6f3ff' : '#cfe3ff', surface ? '#173f63' : '#132036', surface ? '#6fb8e6' : '#3a6aa8');
      this.iconCache.set(key, tex);
    }
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: !surface }));
    sp.position.copy(local);
    sp.scale.set(size, size, 1);
    sp.renderOrder = surface ? 5 : 3;
    sp.userData.sel = { type: 'site', id: st.id } satisfies Selection;
    sp.userData.name = `${st.name} (${st.kind})`;
    parent.add(sp);
    this.siteObjs.push(sp);
    this.siteSprites.push({ sp, base: size, surface });
    this.pickables.push(sp);
    this.sitePos.set(st.id, this.track(sp, new THREE.Vector3(), this.siteTrackers));
    return sp;
  }

  private addLabel(text: string, anchor: THREE.Object3D, local: THREE.Vector3, minMode: ArrowMode, offset: number): void {
    const el = h('span', { class: `label3d m-${minMode}` }, text);
    this.labels.append(el);
    this.labelEls.push({ el, pos: this.track(anchor, local), minMode, offset });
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
    // 화면 위쪽 = 시선의 수평 방향(바로 위에서 볼 때도 흔들리지 않게)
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
    // 포커스 중에는 대상이 가운데에 머물도록 가운데를 기준으로 확대한다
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

  /** 화면 이동. 포커스를 푼다 */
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

  /** 0.3.2: 시점 조작. 화면 가운데(포커스 중이면 그 대상)를 축으로 방향과 기울기를 바꾼다 */
  private rotateView(dx: number, dy: number): void {
    this.az -= dx * 0.008;
    this.elev += dy * 0.006;
    this.applyCamera();
  }

  private key(e: KeyboardEvent): void {
    if (document.querySelector('.modal-back')) return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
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
      if (e.button === 1) e.preventDefault(); // 가운데 버튼 자동 스크롤 막기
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
      // 마우스: 가운데 버튼 또는 왼쪽+오른쪽 버튼을 누른 채 끌면 이동, 왼쪽 버튼만 끌면 시점 조작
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
          // 두 손가락: 벌리기·모으기는 확대·축소, 함께 끌기는 이동
          const [a, b] = [...touches.values()];
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          const mid: [number, number] = [(a.x + b.x) / 2, (a.y + b.y) / 2];
          if (pinch > 0 && d > 0) this.zoomAt(pinch / d, mid[0], mid[1]);
          twoMoved += Math.hypot(mid[0] - last[0], mid[1] - last[1]);
          // 포커스 중에는 조금 흔들린 것으로 풀리지 않게 한다
          if (!this.focusSel || twoMoved > 14) this.panBy(last[0], last[1], mid[0], mid[1]);
          pinch = d;
          last = mid;
          moved = 99;
          hideTip();
        } else if (touches.size === 1) {
          // 한 손가락: 시점 조작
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
      // 왼쪽을 누른 상태에서 오른쪽을 더 누르면 이동 시작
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
          moved = 99; // 두 손가락에서 한 손가락으로 바뀌면 고르기로 보지 않는다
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
    // 0.3.3: 화면에 보이지 않는 것(축소 화면에서 숨긴 표면 정착지 아이콘 등)은 고르지 않는다
    const shown = (o: THREE.Object3D | null): boolean => {
      for (let x = o; x; x = x.parent) if (!x.visible) return false;
      return true;
    };
    const hits = ray.intersectObjects(this.pickables, false).filter((hh) => shown(hh.object));
    if (!hits.length) return null;
    // 시설(스프라이트)을 천체보다 먼저 고른다
    const site = hits.find((hh) => hh.object.userData.sel?.type === 'site');
    return (site ?? hits[0]).object;
  }

  private lastHover = 0;
  private hover(x: number, y: number, cx: number, cy: number): void {
    const now = performance.now();
    if (now - this.lastHover < 50) return;
    this.lastHover = now;
    const o = this.raycast(x, y);
    this.renderer.domElement.style.cursor = o ? 'pointer' : '';
    if (o) showTip(`<b>${esc(String(o.userData.name ?? ''))}</b>`, cx, cy);
    else hideTip();
  }

  private pick(x: number, y: number): void {
    const o = this.raycast(x, y);
    const sel = (o?.userData.sel as Selection | undefined) ?? null;
    this.selected = sel;
    this.placeSelRing();
    this.opts.onSelect(sel);
  }

  /** 선택·포커스 대상의 지금 위치(월드)와 크기 */
  private posOf(sel: Selection): [THREE.Vector3, number] | null {
    if (sel.type === 'star') return [this.bodyPos.get('__star')!, STAR_R];
    if (sel.type === 'body' || sel.type === 'moon') {
      const p = this.bodyPos.get(sel.id);
      return p ? [p, this.bodyR.get(sel.id) ?? 1] : null;
    }
    if (sel.type === 'feature') {
      const p = this.featurePos.get(`${sel.body}/${sel.id}`);
      return p ? [p, this.bodyR.get(`${sel.body}/${sel.id}`) ?? 0.5] : null;
    }
    const p = this.sitePos.get(sel.id);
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

  /** 포커스 대상을 화면 가운데에 둔다. 대상이 사라졌으면(시설 폐쇄) 푼다 */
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
    for (const sp of this.spinners) {
      sp.obj.rotation.y += sp.ay * dt;
      sp.obj.rotation.x += sp.ax * dt;
    }
    const moved = this.updateOrbits();
    if (this.focusSel) this.followFocus();
    if (moved) this.placeSelRing();
    this.selRing.material.rotation += dt * 0.4;
    for (const m of this.structs) m.tick(dt);
    // 시설 아이콘은 화면에서 16~30px 사이로 유지한다(너무 작거나 크지 않게)
    const tanH = Math.tan(((FOV / 2) * Math.PI) / 180);
    const wp = new THREE.Vector3();
    for (const it of this.siteSprites) {
      const d = this.camera.position.distanceTo(it.sp.getWorldPosition(wp));
      const perPx = (2 * d * tanH) / this.H;
      const px = Math.max(16, Math.min(30, it.base / perPx));
      const sc = px * perPx;
      it.sp.scale.set(sc, sc, 1);
      it.sp.visible = !(it.surface && this.mode === 'far');
    }
    this.renderer.render(this.scene, this.camera);
    // 공전 중에는 화살표·이름표를 초당 약 30번 다시 그린다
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

  /** 지금 보이는 범위로 화살표 단계와 중심 행성계를 정한다 */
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

  private updateOverlay(): void {
    const { mode, sys } = this.arrowMode();
    this.mode = mode;
    this.el.dataset.mode = mode;
    // 이름표
    const rank = { far: 0, mid: 1, near: 2 };
    for (const lb of this.labelEls) {
      const [x, y, ok] = this.project(lb.pos);
      const show = ok && rank[mode] >= rank[lb.minMode] && x > -60 && x < this.W + 60 && y > -20 && y < this.H + 20;
      lb.el.style.display = show ? '' : 'none';
      if (show) lb.el.style.transform = `translate(${x.toFixed(1)}px, ${(y + lb.offset).toFixed(1)}px) translate(-50%, 0)`;
    }
    // 화살표
    while (this.arrowLayer.firstChild) this.arrowLayer.removeChild(this.arrowLayer.firstChild);
    if (!this.arrowsOn || !this.snap) return;
    const snap = this.snap;
    const sites = snap.sites;
    const flows = deriveFlows(this.rec, sites, snap.flows);
    const people = snap.flows.filter((f) => f.kind === '사람' || f.kind === '정보');

    // 노드: 축소 단계는 천체계 하나, 중간 단계는 중심 행성계 안의 행성·위성·시설
    const bigCache = new Map<string, boolean>();
    const detailed = (bodyId: string): boolean => {
      if (!bigCache.has(bodyId)) {
        const p = this.bodyPos.get(bodyId);
        bigCache.set(bodyId, !!p && this.screenRadius(p, this.bodyR.get(bodyId) ?? 0.3) >= 22);
      }
      return bigCache.get(bodyId)!;
    };
    // 소행성대 안의 시설은 그 큰 소행성에 붙인다(특정 소행성이 없으면 띠의 첫 큰 소행성). 큰 소행성은 행성과 같은 위상이다(0.2.1).
    const featKey = (st: Site): string | null => {
      const body = this.rec.system.bodies.find((b) => b.id === st.body);
      if (body?.kind !== '소행성대') return null;
      const fid = st.feature && this.featurePos.has(`${st.body}/${st.feature}`) ? st.feature : body.features?.[0]?.id;
      return fid ? `feat:${st.body}/${fid}` : null;
    };
    const nodeOf = (siteId: string): string | null => {
      const st = sites.find((x) => x.id === siteId);
      if (!st) return null;
      const lb = lineBodyId(this.rec, st.body);
      if (mode === 'far') return featKey(st) ?? (lb === STAR_BODY ? '__star' : lb);
      if (!sys || lb !== sys.id) return null;
      // 확대 단계, 또는 행성이 화면에서 충분히 크면 시설 하나하나를 잇는다(표면 정착지끼리도)
      if (this.sitePos.has(st.id) && (mode === 'near' || st.orbital || detailed(st.body))) return `site:${st.id}`;
      if (st.feature) return `feat:${st.body}/${st.feature}`;
      return st.body === lb ? `body:${lb}` : `moon:${st.body}`;
    };
    const nodePos = (key: string): [THREE.Vector3, number] | null => {
      if (key.startsWith('feat:')) {
        const id = key.slice(5);
        const p = this.featurePos.get(id);
        return p ? [p, this.bodyR.get(id) ?? 0.5] : null;
      }
      if (mode === 'far') {
        const p = this.bodyPos.get(key);
        return p ? [p, this.bodyR.get(key) ?? 1] : null;
      }
      const [kind, id] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
      if (kind === 'body' || kind === 'moon') {
        const p = this.bodyPos.get(id);
        return p ? [p, this.bodyR.get(id) ?? 0.3] : null;
      }
      if (kind === 'feat') {
        const p = this.featurePos.get(id);
        return p ? [p, this.bodyR.get(id) ?? 0.5] : null;
      }
      const p = this.sitePos.get(id);
      return p ? [p, 0.3] : null;
    };

    const agg = new Map<string, { from: string; to: string; kind: string; amount: number; parts: string[] }>();
    const add = (from: string | null, to: string | null, kind: string, amount: number, part: string) => {
      if (!from || !to || from === to) return;
      const k = `${from}>${to}>${kind}`;
      const cur = agg.get(k);
      if (cur) {
        cur.amount += amount;
        cur.parts.push(part);
      } else agg.set(k, { from, to, kind, amount, parts: [part] });
    };
    const nameOf = (id: string) => sites.find((x) => x.id === id)?.name ?? id;
    for (const f of flows) {
      const fmt = f.kind === '에너지' ? fmtPower(f.amount) : `${fmtTons(f.amount)}/년`;
      add(nodeOf(f.from), nodeOf(f.to), f.kind, f.amount, `${nameOf(f.from)} → ${nameOf(f.to)} · ${f.recordedOnly ? `약 ${fmt}(기록된 경로, 남는 양으로 어림)` : fmt}`);
    }
    for (const f of people) add(nodeOf(f.from), nodeOf(f.to), f.kind, 1, `${nameOf(f.from)} → ${nameOf(f.to)}`);

    const nodes = new Map<string, ScreenNode>();
    const specs: ArrowSpec[] = [];
    const nodeName = (key: string) => {
      if (mode === 'far' && !key.startsWith('feat:')) return key === '__star' ? this.rec.system.star.name : (this.rec.system.bodies.find((b) => b.id === key)?.name ?? key);
      const id = key.slice(key.indexOf(':') + 1);
      if (key.startsWith('site:')) return nameOf(id);
      if (key.startsWith('feat:')) {
        const [b, fid] = id.split('/');
        return this.rec.system.bodies.find((x) => x.id === b)?.features?.find((x) => x.id === fid)?.name ?? fid;
      }
      return this.rec.system.bodies.find((b) => b.id === id)?.name ?? id;
    };
    for (const a of agg.values()) {
      for (const key of [a.from, a.to]) {
        if (nodes.has(key)) continue;
        const np = nodePos(key);
        if (!np) continue;
        const [x, y] = this.project(np[0]);
        // 시설은 아이콘 크기(화면 16~30px)를 반지름으로 쓴다
        nodes.set(key, { x, y, r: key.startsWith('site:') ? 13 : Math.max(5, this.screenRadius(np[0], np[1])) });
      }
      const amountTxt = a.kind === '에너지' ? fmtPower(a.amount) : a.kind === '자원' ? `${fmtTons(a.amount)}/년` : '';
      specs.push({
        from: a.from,
        to: a.to,
        color: FLOW_COLOR[a.kind] ?? '#ccc',
        weight: a.amount,
        group: a.kind,
        tip: () =>
          `<b>${esc(a.kind)} 이동${a.kind === '사람' || a.kind === '정보' ? '' : ' (추정)'}</b><br>${esc(nodeName(a.from))} → ${esc(nodeName(a.to))}${amountTxt ? ` · <b>${amountTxt}</b>` : ''}<ul class="tip-list">${a.parts.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>`,
      });
    }
    const [sx, sy] = mode === 'far' ? this.project(new THREE.Vector3()) : sys ? this.project(sys.center) : [this.W / 2, this.H / 2];
    drawArrows(this.arrowLayer, specs, nodes, [sx, sy]);
  }
}

/** 0~1 사이의 고정된 난수 */
function rr(i: number): number {
  const x = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function orbitAU(b: Body): number {
  if (b.orbitRangeAU) return Math.sqrt(b.orbitRangeAU[0] * b.orbitRangeAU[1]);
  return b.orbitAU ?? 1;
}
