// v0.16.6: 기획자 결정 반영 — 2050 인공자궁 장치 20대, c=1·s=0.1(감독 먼저), 안드로이드 칩 유지비 1.5, 연산 센터 전력 1000
import { describe, expect, it } from 'vitest';
import { ERAS, FAC } from '../src/sim/data';
import { initState } from '../src/sim/init';
import { runSim } from '../src/sim/sim';
import { OP } from '../src/sim/tuning';

const wombDevices = (s: ReturnType<typeof initState>) => s.bases.reduce((a, b) => a + (b.fac.womb?.cap ?? 0) * 4, 0);

describe('v0.16.6 결정 반영', () => {
  it('용량 비용·유지비 기본값', () => {
    expect(OP.aiPerAndroid).toBe(1); // 안드로이드 감독 용량 비용(c)
    expect(OP.aiPerSup).toBe(0.1); // 드론 감독 용량 비용(s)
    expect(OP.aiAndroidFirst).toBe(0); // 드론 감독 먼저
    expect(OP.androidChip).toBe(1.5);
    expect(FAC.compute.energy).toBe(1000);
    expect(FAC.compute.ai).toBe(20);
  });

  it('2050 시작 인공자궁 장치는 20대, 2070은 40대 그대로', () => {
    expect(ERAS[2050].wombs).toBe(20);
    expect(wombDevices(initState({ seed: 1, year: 2050, system: 'keiron' }))).toBe(20);
    expect(wombDevices(initState({ seed: 1, year: 2070, system: 'keiron' }))).toBe(40);
  });

  it('인공자궁실 건설은 T2부터라 2050 T1 동안 장치 수가 늘지 않는다', () => {
    let t1Max = 0;
    runSim({ seed: 2, year: 2050, system: 'keiron', months: 12 * 30, onMonth: (s) => {
      if (s.tech.level < 2) t1Max = Math.max(t1Max, wombDevices(s));
    } });
    expect(t1Max).toBe(20);
  });
});
