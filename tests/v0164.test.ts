// v0.16.4: AI 용량 개편(안 A) — AI 용량은 안드로이드 투입 한도, 드론 감독은 사람만, 남는 용량은 연구(상한 10% 미만), AI 성향이 안드로이드 목표를 정한다
import { describe, expect, it } from 'vitest';
import { initState } from '../src/sim/init';
import { aiCap, aiTotalCap } from '../src/sim/model';
import { RESEARCH } from '../src/sim/data';
import { runSim, stepMonth } from '../src/sim/sim';
import { OP } from '../src/sim/tuning';

describe('v0.16.4 AI 용량 개편', () => {
  it('일하는 안드로이드 수 × aiPerAndroid ≤ AI 용량(천체계별 합)', () => {
    const keep = OP.aiPerAndroid;
    try {
      for (const c of [2, 10]) {
        OP.aiPerAndroid = c;
        let worst = 0, prevCap = 0;
        runSim({ seed: 2, year: 2070, system: 'keiron', months: 12 * 40, onMonth: (s) => {
          // 같은 달에 재해로 연산 센터를 잃을 수 있어 전달·이번 달 용량 중 큰 쪽과 견준다
          worst = Math.max(worst, s.laborUse.android * c - Math.max(prevCap, aiTotalCap(s)));
          prevCap = aiTotalCap(s);
          expect(s.laborUse.ai).toBeGreaterThanOrEqual(s.laborUse.android * c - 1e-6);
        } });
        expect(worst).toBeLessThan(1e-6);
      }
    } finally {
      OP.aiPerAndroid = keep;
    }
  });

  it('AI 용량은 시설에 직접 일하지 않는다(f.labor.ai = 0)', () => {
    let aiLabor = 0;
    runSim({ seed: 1, year: 2090, system: 'keiron', months: 12 * 10, onMonth: (s) => {
      for (const b of s.bases) for (const f of Object.values(b.fac)) aiLabor += f.labor.ai;
    } });
    expect(aiLabor).toBe(0);
  });

  it('드론 감독(안 B): 끄면 사람만 감독해 AI 용량과 무관하고, 켜면 AI가 먼저 맡아 사람이 덜 든다', () => {
    const run = (ai: number, sup: number) => {
      const keep = OP.aiSupervise;
      OP.aiSupervise = sup;
      try {
        const s = initState({ seed: 1, year: 2050, system: 'keiron' });
        s.aiBase[s.world.homeSystem] = ai;
        for (let i = 0; i < 6; i++) stepMonth(s);
        return { drone: s.laborUse.drone, human: s.laborUse.human, ai: s.laborUse.ai };
      } finally {
        OP.aiSupervise = keep;
      }
    };
    const off20 = run(20, 0);
    expect(off20.drone).toBeGreaterThan(0);
    expect(run(100000, 0).drone).toBeCloseTo(off20.drone, 6);
    expect(off20.ai).toBe(0);
    const on = run(20, 1);
    expect(on.ai).toBeGreaterThan(0);
    expect(on.drone).toBeGreaterThanOrEqual(off20.drone - 1e-6);
    expect(on.human).toBeLessThanOrEqual(off20.human + 1e-6);
  });

  it('남는 AI 용량의 연구는 연구소 연구의 10% 미만이다', () => {
    let ai = 0, lab = 0, idle = 0;
    runSim({ seed: 3, year: 2090, system: 'keiron', months: 12 * 60, onMonth: (s) => {
      ai += s.researchMonth.ai;
      lab += s.researchMonth.lab;
      idle += s.laborUse.aiIdle ?? 0;
    } });
    expect(idle).toBeGreaterThan(0);
    expect(ai / (ai + lab)).toBeLessThan(0.1);
    expect(RESEARCH.aiShareMax).toBeLessThan(0.1);
  });

  it('남는 AI 연구는 기술 등급이 높을수록 크다(차등)', () => {
    expect(RESEARCH.aiTier[1]).toBeLessThan(RESEARCH.aiTier[2]);
    expect(RESEARCH.aiTier[2]).toBeLessThan(RESEARCH.aiTier[3]);
  });

  it('AI에 호의적인 사회는 안드로이드를 더 많이 두고 연산 센터를 짓는다', () => {
    const run = (axis: number) => {
      let androids = 0, ai = 0;
      for (const seed of [4, 5, 6]) {
        const r = runSim({ seed, year: 2070, system: 'keiron', months: 12 * 90, onMonth: (s) => {
          s.society.axes.ai = axis;
        } });
        androids += r.state.androids;
        ai += aiTotalCap(r.state);
      }
      return { androids, ai };
    };
    const friendly = run(100);
    const averse = run(-100);
    expect(friendly.androids).toBeGreaterThan(averse.androids);
    expect(friendly.ai).toBeGreaterThanOrEqual(averse.ai);
  });

  it('aiCap은 개척선 기본값(시대값)과 연산 센터의 합이다', () => {
    const s = initState({ seed: 1, year: 2070, system: 'keiron' });
    expect(aiCap(s, s.world.homeSystem)).toBe(100);
  });
});
