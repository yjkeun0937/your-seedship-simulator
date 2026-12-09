// v0.14.4: 수송 화살표 유지(경로 × 자원), 관리력 수요·부족 기록
import { describe, expect, it } from 'vitest';
import { runSim } from '../src/sim/sim';
import { FlowHold, transportFlows } from '../src/ui/flows';
import { FLOW_GROUP_OF } from '../src/ui/icons';
import { RES_MASS, type ResId } from '../src/sim/data';
import { laborInfo } from '../src/ui/details';

const keysOf = (flows: ReturnType<typeof transportFlows>, min: number) => {
  const ks = new Set<string>();
  for (const f of flows) {
    const g = new Map<string, number>();
    for (const [r, a] of Object.entries(f.res) as [ResId, number][]) g.set(FLOW_GROUP_OF[r], (g.get(FLOW_GROUP_OF[r]) ?? 0) + a * RES_MASS[r]);
    for (const [gg, t] of g) if (t > min) ks.add(`${f.from}>${f.to}|${gg}`);
  }
  return ks;
};
const reappear = (h: Map<string, number[]>) => {
  let n = 0;
  for (const [, ms] of h) for (let i = 1; i < ms.length; i++) if (ms[i] - ms[i - 1] > 1) n++;
  return n;
};

describe('v0.14.4 화면 보조', () => {
  it('수송 화살표(경로 × 자원 묶음)가 다시 나타나는 횟수가 크게 준다', () => {
    const raw = new Map<string, number[]>();
    const held = new Map<string, number[]>();
    const fh = new FlowHold();
    runSim({ seed: 3, year: 2050, system: 'keiron', months: 240, onMonth: (s) => {
      for (const k of keysOf(transportFlows(s), 0.05)) (raw.get(k) ?? raw.set(k, []).get(k)!).push(s.m);
      for (const k of keysOf(fh.step(s), 0)) (held.get(k) ?? held.set(k, []).get(k)!).push(s.m);
    } });
    expect(reappear(raw)).toBeGreaterThan(50);
    expect(reappear(held)).toBeLessThan(reappear(raw) * 0.35);
  });

  it('관리력: 총량 ≥ 사용량, 여유는 +, 부족은 −', () => {
    const { state: s } = runSim({ seed: 3, year: 2050, system: 'keiron', months: 120 });
    const li = laborInfo(s);
    expect(li.total).toBeGreaterThanOrEqual(li.used - 1e-6);
    expect(s.laborUse.need).toBeGreaterThan(0);
    if (li.short > 0.5) expect(li.margin).toBeLessThan(0);
    else expect(li.margin).toBeGreaterThanOrEqual(0);
  });
});
