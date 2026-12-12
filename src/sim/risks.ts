// 위험 사건(13장)과 지구 링크(15-2). 월마다 시드로 굴린다(용도별 스트림).

import { FAC, FLARE, FLARE_DMG, FLARE_TUNE, LOSS, RESEARCH, RES_NAME, flareDist, type ResId, type Sev } from './data';
import { addMod, capOf, event, fmt, isSpaceBase, modMul, popSplit, shadeMul as shadeMulOf, systemOf } from './model';
import { OP } from './tuning';
import { addResearch, guardChance, labLoss, totalLabCap } from './research';
import { riskMul } from './story/directive';
import { overworkEffect } from './overwork';
import { between, rng } from './rng';
import type { Base, SimState, Trace } from './types';
import { cohesionSoftenC, disasterAverted, earthNews, resolveDisaster } from './social';

const SEV_NAME: Record<Sev, string> = { minor: '경미', major: '중대', fatal: '치명' };

export function pickSev(r: () => number, p: [number, number, number]): Sev {
  const x = r();
  return x < p[0] ? 'minor' : x < p[0] + p[1] ? 'major' : 'fatal';
}

/** 거점 규모 기준 인구(v0.16.3, 20-5 ②): 이보다 큰 거점은 재해 피해 비율이 줄어든다 */
export const DISASTER_SIZE_REF = 5000;
/** 지표·우주 거점을 모두 치는 재해(항성 플레어, 생명유지 사고): 최종 비율에 지표 ×0.9, 우주 ×1.1 */
const BOTH_KINDS = ['flare', 'lifesupport'];

/**
 * 재해 피해 배율(v0.16.3, 20-5 ②): 큰 거점일수록 대비할 인프라·인력이 넉넉해 피해 비율(인구·시설·드론)이 준다.
 * size = min(1, √(5,000 ÷ 거점 인구)). 예: 2만 명 ×0.5, 9만 명 ×0.24.
 * 지표·우주를 모두 치는 재해는 거기에 지표 ×0.9·우주 ×1.1. 질병(정착지 전체)은 이 배율을 쓰지 않는다
 */
export function disasterScale(base: Base, kind: string): { size: number; env: number; mul: number } {
  const size = base.residents > DISASTER_SIZE_REF ? Math.sqrt(DISASTER_SIZE_REF / base.residents) : 1;
  const env = BOTH_KINDS.includes(kind) ? (base.loc === 'surface' ? 0.9 : 1.1) : 1;
  return { size, env, mul: size * env };
}

/** 결속의 피해 낮춤(v0.11.1: (결속 − 50)%, 최대 40%). 위험 사건은 resolveDisaster를 거친다 */
export const cohesionSoften = cohesionSoftenC;

/** 사람을 나이 가중치(아동 0.3, 성인 1, 노년 1.5)로 줄인다 */
export function removePeople(s: SimState, n: number): number {
  const c = s.people.cohorts;
  const w = (a: number) => (a < 18 ? 0.3 : a >= 65 ? 1.5 : 1);
  let tot = 0;
  for (let a = 0; a < c.length; a++) tot += c[a] * w(a);
  if (tot <= 0 || n <= 0) return 0;
  let removed = 0;
  for (let a = 0; a < c.length; a++) {
    const d = Math.min(c[a], (n * c[a] * w(a)) / tot);
    c[a] -= d;
    removed += d;
  }
  s.people.vital.deaths += removed;
  s.people.vital.deathsAccident += removed;
  s.vitalMonth[1] += removed;
  return removed;
}

export function lossAt(s: SimState, r: () => number, base: Base, sev: Sev, opts: { facs?: (t: string) => number; people?: number; machines?: boolean; mul?: number; noGuard?: boolean; facRange?: Record<Sev, [number, number]> }): string[] {
  const out: string[] = [];
  const mul = opts.mul ?? 1;
  // 연구로 대비(8-13): 중대·치명 피해를 확률 b로 없앤다
  if (sev !== 'minor' && !opts.noGuard) {
    const g = guardChance(s);
    if (g > 0 && r() < g) return [`연구로 대비해 피해 없음(확률 ${(g * 100).toFixed(0)}%)`];
  }
  const [f0, f1] = (opts.facRange ?? LOSS.facility)[sev];
  const frac = Math.min(1, between(r, f0, f1) * mul);
  const labs = totalLabCap(s);
  for (const f of Object.values(base.fac)) {
    // 개척선 원자로와 거점 본부(6-3, v0.14 결정: 고정 시설)는 피해를 입지 않는다
    if (f.type === 'shipreactor' || f.type === 'hq') continue;
    const w = opts.facs ? opts.facs(f.type) : r() < 0.5 ? 1 : 0;
    if (w <= 0 || f.cap <= 0) continue;
    const lost = f.cap * frac * w;
    f.cap -= lost;
    // v0.15.3: 잃은 용량은 파손으로 남아 싸게 복구한다(스웜 구획은 공장이 다시 만든다)
    if (f.type !== 'swarm') f.broken = (f.broken ?? 0) + lost;
    if (lost > 0.01) out.push(`${FAC[f.type].name} −${(frac * w * 100).toFixed(0)}%`);
    // 연구소 피해: 잃은 연구소 비율 × 10%의 연구가 깎인다
    if (f.type === 'lab') {
      const v = labLoss(s, lost, labs);
      if (v >= 1) out.push(`연구 −${fmt(v)}`);
    }
  }
  if (opts.people && base.residents > 0) {
    const [p0, p1] = LOSS.people[sev];
    const n = base.residents * between(r, p0, p1) * opts.people * mul;
    const d = removePeople(s, n);
    if (d >= 0.5) out.push(`사망 ${Math.round(d)}명`);
  }
  if (opts.machines) {
    const working = Object.values(base.fac).reduce((a, f) => a + f.labor.d, 0);
    const [m0, m1] = LOSS.machines[sev];
    const d = working * Math.min(1, between(r, m0, m1) * mul);
    s.drones = Math.max(0, s.drones - d);
    if (d >= 1) out.push(`드론 −${Math.round(d)}`);
  }
  return out;
}

function hasFac(s: SimState, type: string): boolean {
  return s.bases.some((b) => (b.fac[type]?.cap ?? 0) > 0);
}

export function risksStep(s: SimState): void {
  const w = s.world;
  const m = s.m;
  const P = (rate: number) => rate / 12;
  const obs = hasFac(s, 'observatory') ? 0.3 : 1;

  // 1. 근접 소천체
  {
    const r = rng(s.seed, '소천체', m);
    const belt = Object.values(w.bodies).some((b) => b.type === 'belt');
    const beltAu = Object.values(w.bodies).find((b) => b.type === 'belt')?.au ?? 0;
    const gasOut = Object.values(w.bodies).some((b) => b.type === 'gas' && beltAu > 0 && b.au > beltAu && b.au < beltAu * 2.5);
    const rate = 0.5 * (belt ? 1 : 0.3) * (gasOut ? 1.5 : 1) * modMul(s, 'risk', undefined, 'asteroid');
    if (r() < P(rate)) {
      const x = r();
      const tr: Trace = { base: rate, factors: [{ name: '소행성대', value: belt ? '있음' : '없음 ×0.3' }, { name: '가스 행성 공명', value: gasOut ? '×1.5' : '—' }], roll: x };
      if (x < 0.7) event(s, 'risk', '근접 소천체가 지나갔다(빗맞음). 관측 화제가 되었다', { trace: tr });
      else if (x < 0.9) {
        const cost = between(r, 300, 1000);
        if (s.stock.prop >= cost * 1.5) {
          const res: ResId = (['base', 'rare', 'vol'] as ResId[])[Math.floor(r() * 3)];
          const amt = res === 'vol' ? between(r, 3000, 15000) : between(r, 2000, 10000);
          s.stock.prop -= cost;
          s.stock[res] += amt;
          event(s, 'capture', `근접 소천체 포획: 추진제 ${fmt(cost)}를 써서 ${RES_NAME[res]} ${fmt(amt)}를 얻었다`, { trace: tr });
        } else event(s, 'risk', '근접 소천체를 포획할 기회였지만 추진제가 모자랐다', { trace: tr });
      } else {
        const def = hasFac(s, 'defense') ? 0.3 : 1;
        tr.factors.push({ name: '행성 방어', value: def, how: 'mul' });
        if (r() < def) {
          const cands = Object.values(w.bodies).filter((b) => !b.giant && b.type !== 'belt');
          const tot = cands.reduce((a, b) => a + b.diameterKm ** 2, 0);
          let y = r() * tot;
          const hit = cands.find((b) => (y -= b.diameterKm ** 2) <= 0) ?? cands[0];
          const bases = s.bases.filter((b) => b.body === hit?.id && b.loc === 'surface');
          if (hit && bases.length) {
            const base = bases[Math.floor(r() * bases.length)];
            const { sev, out } = resolveDisaster(s, r, base, pickSev(r, [0.8, 0.18, 0.02]), tr, 'asteroid', { people: obs });
            event(s, 'risk', `소천체 충돌(${SEV_NAME[sev]}) — ${base.name}: ${out.join(', ') || '피해 경미'}`, { ref: base.id, trace: tr });
          } else event(s, 'risk', `소천체가 ${hit?.name ?? '빈 곳'}에 떨어졌다. 거점 피해는 없다`, { trace: tr });
        } else {
          event(s, 'risk', '충돌 궤도의 소천체를 행성 방어가 비껴 냈다', { trace: tr });
          disasterAverted(s);
        }
      }
    }
  }

  // 2. 혜성
  {
    const r = rng(s.seed, '혜성', m);
    const ice = Object.values(w.bodies).some((b) => b.type === 'icegiant');
    const rate = 0.2 * (ice ? 0.5 : 1);
    if (r() < P(rate)) {
      const x = r();
      const tr: Trace = { base: rate, factors: [{ name: '얼음 거인 차단', value: ice ? '×0.5' : '—' }], roll: x };
      if (x < 0.85) {
        const months = Math.round(between(r, 6, 12));
        addMod(s, { source: 'event', target: { kind: 'morale' }, op: 'add', value: 5, duration: { months, startM: m }, label: '혜성 장관' });
        event(s, 'risk', `장주기 혜성이 하늘을 가로질렀다. 사기 +5(${months}개월)`, { trace: tr });
      } else if (x < 0.95) {
        const amt = between(r, 5000, 20000);
        if (s.stock.prop >= 800) {
          s.stock.prop -= 500;
          s.stock.vol += amt;
          event(s, 'capture', `혜성 조각 포획: 휘발물 ${fmt(amt)}`, { trace: tr });
        }
      } else if (r() < 0.01) {
        const bases = s.bases.filter((b) => b.loc === 'surface');
        if (bases.length) {
          const base = bases[Math.floor(r() * bases.length)];
          const { sev, out } = resolveDisaster(s, r, base, 'fatal', tr, 'asteroid', { people: obs });
          event(s, 'risk', `혜성 조각 충돌(${SEV_NAME[sev]}) — ${base.name}: ${out.join(', ')}`, { ref: base.id, trace: tr });
        }
      } else event(s, 'risk', '혜성이 가까이 지나갔다. 충돌 위협은 비껴갔다', { trace: tr });
    }
  }

  // 3. 항성 플레어
  {
    const r = rng(s.seed, '플레어', m);
    const fl = FLARE[w.starType] ?? FLARE.G;
    const strong = /매우 높음/.test(String(w.spec.star.flare)) ? 1.3 : 1;
    // 0.10 조정: 빈도 ×0.5, 중대·치명 비율 완화, 시설 손실 ×0.7(플레어가 판을 지배하지 않게)
    const rate = fl.rate * FLARE_TUNE.rate * strong * modMul(s, 'risk', undefined, 'flare');
    if (r() < P(rate)) {
      const tr: Trace = { base: rate, factors: [{ name: `별 ${w.starType}형`, value: fl.rate }, { name: '피해 계수', value: fl.dmg }, { name: '빈도 조정', value: FLARE_TUNE.rate }] };
      const exposed = s.bases.filter((b) => b.loc !== 'surface' || !w.bodies[b.body]?.atmosphere);
      const out: string[] = [];
      let carded = false;
      for (const base of exposed) {
        let sev0 = pickSev(r, FLARE_TUNE.sev);
        if (fl.dmg >= 2 && r() < 0.3) sev0 = sev0 === 'minor' ? 'major' : 'fatal';
        // 거리 배율(v0.11.4): 항성에 가까울수록 세다
        const dist = flareDist(w.bodies[base.body]?.flux);
        const { sev, out: res, card, mul } = resolveDisaster(s, r, base, sev0, tr, 'flare', (sev) => ({
          facs: (t) => FLARE_TUNE.loss * (FLARE_DMG.exposed.includes(t) ? 1 : 0.3) * (base.kind === 'ship' && t === 'housing' ? 0 : 1),
          people: sev === 'fatal' ? obs : 0,
          machines: true,
          mul: dist,
          facRange: FLARE_DMG.facility,
        }), !carded);
        if (card) carded = true;
        // 일시 정지(v0.11.4): 연구로 대비해 피해가 없으면 없다
        if (!res.some((x) => x.includes('대비해 피해 없음'))) {
          const k = dist * (mul ?? 1);
          const fr = Math.min(0.95, between(r, ...FLARE_DMG.outage[sev]) * k);
          const months = Math.round(between(r, ...FLARE_DMG.months[sev]));
          let any = false;
          for (const f of Object.values(base.fac)) {
            if (!FLARE_DMG.exposed.includes(f.type) || f.cap <= 0) continue;
            const cur = f.outage?.frac ?? 0;
            if (fr > cur) f.outage = { frac: fr, step: fr / Math.max(1, months) };
            any = true;
          }
          if (any) res.push(`발전·전자 시설 ${Math.round(fr * 100)}% 정지(${months}개월에 걸쳐 복구)`);
        }
        if (dist !== 1) tr.factors.push({ name: `${base.name} 거리 배율`, value: dist.toFixed(2), how: '√햇빛 세기(0.3~2)' });
        if (res.length) out.push(`${base.name}(${SEV_NAME[sev]}): ${res.join(', ')}`);
      }
      // 수리: 거점마다 부품 20 + 첨단 10(우주의 방사선 손상 전자 부품)
      const repair = Math.min(s.stock.chip, 10 * exposed.length);
      const repairP = Math.min(s.stock.parts, 20 * exposed.length);
      s.stock.chip -= repair;
      s.stock.parts -= repairP;
      if (exposed.length) event(s, 'risk', `강한 항성 플레어 — ${out.join(' / ') || '노출 거점 경미 피해'}. 수리에 부품 ${fmt(repairP)}·첨단 부품 ${fmt(repair)}`, { trace: tr });
      else event(s, 'risk', '강한 항성 플레어. 대기 아래 거점은 통신 장애만 겪었다', { trace: tr });
    }
  }

  // 4. 우주 쓰레기
  {
    const r = rng(s.seed, '쓰레기', m);
    const bySys = new Map<string, Base[]>();
    for (const b of s.bases) if (b.loc === 'orbit') {
      const sys = w.bodies[b.body]?.system ?? '';
      bySys.set(sys, [...(bySys.get(sys) ?? []), b]);
    }
    for (const [sys, arr] of bySys) {
      if (arr.length <= 5) continue;
      const ctl = arr.some((b) => b.fac.control) ? 0.3 : 1;
      if (r() < P(0.02 * (arr.length - 5) * ctl)) {
        const base = arr[Math.floor(r() * arr.length)];
        const res = lossAt(s, r, base, 'minor', { mul: disasterScale(base, 'debris').mul });
        event(s, 'risk', `궤도 쓰레기 충돌 — ${base.name}: ${res.join(', ') || '경미'}`, { ref: base.id, trace: { factors: [{ name: '천체계', value: sys }, { name: '궤도 구조물', value: arr.length }] } });
      }
    }
  }

  // 5. 지각 활동
  {
    const r = rng(s.seed, '지각', m);
    const bodies = new Set(s.bases.filter((b) => b.loc === 'surface').map((b) => b.body));
    for (const id of bodies) {
      const body = w.bodies[id];
      if (!body?.tectonic || r() >= P(body.tectonic)) continue;
      const arr = s.bases.filter((b) => b.body === id && b.loc === 'surface');
      const base = arr[Math.floor(r() * arr.length)];
      const tr: Trace = { base: body.tectonic, factors: [{ name: body.name, value: body.type }] };
      const { sev, out: res } = resolveDisaster(s, r, base, pickSev(r, [0.7, 0.27, 0.03]), tr, 'crust', { people: 1 });
      event(s, 'risk', `지각 활동(${SEV_NAME[sev]}) — ${base.name}: ${res.join(', ') || '경미'}`, { ref: base.id, trace: tr });
    }
  }

  // 6. 질병
  {
    const r = rng(s.seed, '질병', m);
    const crowd = s.shortage.housing > 0.05;
    const microbe = s.bases.some((b) => b.residents > 0 && w.bodies[b.body]?.microbes && b.loc === 'surface');
    if (crowd || microbe) {
      const pop = popSplit(s).awake;
      const med = capOf(s, 'medical') >= pop ? 0.5 : 1;
      const rate = (0.05 + (crowd ? 0.15 : 0)) * med * riskMul(s, 'disease') * modMul(s, 'risk', undefined, 'disease');
      if (r() < P(rate)) {
        const g = guardChance(s);
        if (g > 0 && r() < g) {
          event(s, 'risk', `전염병 조짐을 연구로 미리 막았다(확률 ${(g * 100).toFixed(0)}%)`);
        } else {
          const n = pop * between(r, 0.005, 0.02) * med;
          const d = removePeople(s, n);
          addMod(s, { source: 'event', target: { kind: 'morale' }, op: 'add', value: -5, duration: { months: 6, startM: m }, label: '전염병' });
          event(s, 'risk', `전염병 — 사망 ${Math.round(d)}명, 사기 −5(6개월)`, { trace: { base: rate, factors: [{ name: '과밀', value: crowd ? '예' : '아니오' }, { name: '미생물 행성', value: microbe ? '예' : '아니오' }, { name: '의료', value: med, how: 'mul' }] } });
        }
      }
    }
  }

  // 7. 생명유지 사고
  {
    const r = rng(s.seed, '생명유지', m);
    for (const base of s.bases) {
      if (base.residents < 1) continue;
      // 비상 근무 피로(v0.14): 사고 확률 ×(1 + 채널 값), 최종 ×1.1/1.25/1.5
      const rate = 0.02 * (base.env === 'E4' || base.env === 'E8' ? 2 : 1) * riskMul(s, 'lifesupport') * (1 + overworkEffect(s, 'accident'));
      if (r() >= P(rate)) continue;
      const tr: Trace = { base: rate, factors: [{ name: '환경', value: base.env }] };
      const { sev, out: res } = resolveDisaster(s, r, base, pickSev(r, [0.8, 0.2, 0]), tr, 'lifesupport', { facs: (t) => (t === 'housing' ? 0.2 : 0), people: 1 });
      event(s, 'risk', `생명유지 사고(${SEV_NAME[sev]}) — ${base.name}: ${res.join(', ') || '경미'}`, { ref: base.id, trace: tr });
    }
  }

  // 8. 발사 궤도 사고(v0.16.2, 13-2): 가속 발사대마다 연 0.003. 같은 천체계 우주 거점의 시설 경미·중대
  {
    const r = rng(s.seed, '발사사고', m);
    for (const d of s.proj?.done ?? []) {
      if (d.kind !== 'launcher' || r() >= P(0.003)) continue;
      const name = w.bodies[d.body]?.name ?? d.body;
      const sys = w.bodies[d.body]?.system;
      const cands = s.bases.filter((b) => isSpaceBase(b) && systemOf(s, b) === sys);
      const tr: Trace = { base: 0.003, factors: [{ name: '가속 발사대', value: name }, { name: '궤도 거점', value: cands.length }] };
      if (!cands.length) {
        event(s, 'risk', `발사 궤도 사고 — ${name} 가속 발사대의 화물이 궤도에서 빗나갔다. 피해를 입은 거점은 없다`, { trace: tr });
        continue;
      }
      const base = cands[Math.floor(r() * cands.length)];
      const { sev, out } = resolveDisaster(s, r, base, pickSev(r, [0.8, 0.2, 0]), tr, 'launch', {});
      event(s, 'risk', `발사 궤도 사고(${SEV_NAME[sev]}) — ${name} 가속 발사대의 화물이 ${base.name}을 덮쳤다: ${out.join(', ') || '피해 경미'}`, { ref: base.id, trace: tr });
    }
  }

  // 9. 케이블 사고(v0.16.2, 13-2): 우주 엘리베이터마다 연 0.002. 중대·치명
  //    리본이 상하면 운용 중단(중대 6~18개월, 치명 36~72개월에 걸쳐 복구), 치명은 리본 일부가 사라져 보강 단계 자재의 30%가 든다.
  //    지상 앵커 거점도 피해를 입는다
  {
    const r = rng(s.seed, '케이블', m);
    for (const d of s.proj?.done ?? []) {
      if (d.kind !== 'elevator' || r() >= P(0.002)) continue;
      const host = s.bases.find((b) => b.id === d.base);
      const el = host?.fac.elevator;
      if (!host || !el) continue;
      const name = w.bodies[d.body]?.name ?? d.body;
      const tr: Trace = { base: 0.002, factors: [{ name: '우주 엘리베이터', value: name }] };
      const { sev, out } = resolveDisaster(s, r, host, pickSev(r, [0, 0.8, 0.2]), tr, 'cable', (sv) => ({ people: sv === 'fatal' ? 1 : 0.3, facs: (t) => (t === 'elevator' ? 0 : r() < 0.5 ? 1 : 0) }));
      const frac = sev === 'fatal' ? 1 : sev === 'major' ? between(r, 0.4, 0.8) : 0.2;
      const months = sev === 'fatal' ? Math.round(between(r, 36, 72)) : sev === 'major' ? Math.round(between(r, 6, 18)) : 3;
      if (!out.some((x) => x.includes('대비해 피해 없음')) && frac > (el.outage?.frac ?? 0)) el.outage = { frac, step: frac / months };
      let lostText = '';
      if (sev === 'fatal' && !out.some((x) => x.includes('대비해 피해 없음'))) {
        const g = 0.3 + 0.7 * Math.min(1.5, Math.max(0, w.bodies[d.body]?.gravity ?? 1));
        const k = 0.3 * g * OP.projCostMul;
        for (const [res, v] of [['vol', 60000], ['alloy', 8000], ['chip', 2000]] as [ResId, number][]) s.stock[res] = Math.max(0, s.stock[res] - v * k);
        lostText = ', 리본 일부 손실';
      }
      event(s, 'risk', `케이블 사고(${SEV_NAME[sev]}) — ${name} 우주 엘리베이터: 운용 ${Math.round(frac * 100)}% 중단(${months}개월에 걸쳐 복구)${lostText}. 지상 앵커 ${host.name}: ${out.join(', ') || '피해 경미'}`, { ref: host.id, trace: tr });
    }
  }

  // 10. 행성 차광(v0.16.2, 13-2): 스웜 4단계(집광 띠)부터, 구획 수에 비례(연 0.00001 × 구획 수). 모항 지표 태양광·온실·개방 농지 −2~5%, 1~3년에 걸쳐 회복
  {
    const r = rng(s.seed, '차광', m);
    const ps = s.proj;
    const segs = s.bases.find((b) => b.kind === 'swarm')?.fac.swarm?.cap ?? 0;
    if (ps?.laser && segs > 0 && r() < P(0.00001 * segs)) {
      const frac = between(r, 0.02, 0.05);
      const months = Math.round(between(r, 12, 36));
      const cur = ps.shade ? (1 - shadeMulOf(s)) : 0;
      if (frac > cur) ps.shade = { frac, startM: m, months };
      const home = w.bodies[w.home]?.name ?? w.home;
      event(s, 'risk', `행성 차광 — 스웜 구획 ${Math.round(segs)}개가 ${home}의 햇빛 일부를 가렸다. 지표 태양광·온실 산출 −${(frac * 100).toFixed(0)}%(${months}개월에 걸쳐 회복)`, { trace: { base: 0.00001 * segs, factors: [{ name: '스웜 구획', value: Math.round(segs) }] } });
    }
  }

  // 시설 용량 0 정리
  for (const b of s.bases) for (const [k, f] of Object.entries(b.fac)) if (f.cap < 0.01 && k !== 'shipreactor') delete b.fac[k];
}

// ---------------------------------------------------------------- 지구 링크(15-2)

export const TECH_TARGETS = ['mine', 'smelter', 'greenhouse', 'hydro', 'chipfab', 'partsfab', 'goodsplant', 'propplant', 'solar', 'fission', 'icemine', 'dronefab'];

export function earthStep(s: SimState): void {
  if (s.m % 12 !== 6) return;
  if (s.m < s.earth.silentUntil) return;
  const r = rng(s.seed, '지구', s.m);
  const link = Math.min(3, s.world.era.link + (hasFac(s, 'earthcomm') ? 1 : 0) + (s.start?.linkBonus ?? 0));
  const n = link >= 3 ? 2 : 1;
  for (let i = 0; i < n; i++) {
    const x = r();
    if (x < 0.2) {
      const t = TECH_TARGETS[Math.floor(r() * TECH_TARGETS.length)];
      const v = between(r, 1.05, 1.2);
      addMod(s, { source: 'earth', target: { kind: 'facilityEff', facility: t }, op: 'mul', value: v, duration: 'permanent', label: `지구 패킷: ${FAC[t].name} 개량(+${((v - 1) * 100).toFixed(0)}%)` });
      event(s, 'earth', `지구 기술 패킷(즉시 적용형): ${FAC[t].name} 효율 +${((v - 1) * 100).toFixed(0)}%`);
    } else if (x < 0.3) {
      if (s.tech.level < 3) {
        const v = between(r, 0.5, 0.7);
        addMod(s, { source: 'earth', target: { kind: 'leapCost' }, op: 'mul', value: v, duration: 'permanent', label: `지구 패킷: 기술 도약 간소화(×${v.toFixed(2)})` });
        event(s, 'earth', `지구 기술 패킷(간소화형): 기술 도약 비용·기간 ×${v.toFixed(2)}`);
      }
    } else if (x < 0.4) {
      s.earth.frontier += 1;
      event(s, 'earth', `지구 기술 패킷(최전선형): 지금은 쓸 수 없는 이론(누적 ${s.earth.frontier})`);
      if (s.earth.frontier >= 3 && s.tech.level < 3) {
        s.earth.frontier = 0;
        addMod(s, { source: 'earth', target: { kind: 'leapCost' }, op: 'mul', value: 0.7, duration: 'permanent', label: '최전선 이론 세 편이 맞물려 도약이 쉬워졌다' });
        event(s, 'earth', '최전선 이론 세 편이 맞물렸다: 기술 도약 비용·기간 ×0.70');
      }
    } else if (x < 0.7) {
      if (s.earth.universal < 1.3) {
        const v = between(r, 1.005, 1.01);
        s.earth.universal *= v;
        addMod(s, { source: 'earth', target: { kind: 'efficiency' }, op: 'mul', value: v, duration: 'permanent', label: '지구 정기 패킷(범용 누적)' });
      }
    } else if (x < 0.85) {
      // 드물게 연구 자료가 함께 온다(8-13): 정착지 연구 산출의 1~3년분(최소 500)
      if (r() < RESEARCH.earthChance) {
        const monthly = s.researchMonth.lab + s.researchMonth.ai;
        const v = Math.max(RESEARCH.earthMin, monthly * between(r, RESEARCH.earthMonths[0], RESEARCH.earthMonths[1]));
        addResearch(s, v, 'earth');
        event(s, 'earth', `지구의 좋은 소식: 연구 자료 패킷 — 연구 +${fmt(v)}`);
      }
      earthNews(s, 'good');
    } else if (x < 0.97) {
      earthNews(s, 'bad');
    } else {
      const years = Math.round(between(r, 2, 10));
      s.earth.silentUntil = s.m + years * 12;
      event(s, 'earth', `지구 신호가 끊겼다(${years}년 동안 침묵)`);
    }
  }
}
