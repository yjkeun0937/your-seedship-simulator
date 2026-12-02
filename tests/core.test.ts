import { describe, expect, it } from 'vitest';
import sample from '../src/data/sample-keiron.json';
import type { PlayRecord } from '../src/core/types';
import { validateRecord } from '../src/core/validate';
import { adDate, colonyDate, colonyLabel } from '../src/core/time';
import { Timeline } from '../src/core/timeline';
import { maskSecrets } from '../src/core/log';
import { deriveFlows, lineBodyId } from '../src/core/flows';

const rec = sample as unknown as PlayRecord;
const clone = (): PlayRecord => JSON.parse(JSON.stringify(rec));

describe('샘플 기록', () => {
  it('검산 오류와 경고가 없다', () => {
    expect(validateRecord(rec)).toEqual([]);
  });

  it('33구간, 64년', () => {
    expect(rec.segments.length).toBe(33);
    expect(Math.round(rec.segments[32].endDay / 365.25)).toBe(64);
  });
});

describe('검산이 잡아내는 오류', () => {
  it('구간이 끊기면 오류', () => {
    const r = clone();
    r.segments[3].startDay += 10;
    expect(validateRecord(r).some((i) => i.level === 'error' && i.path === 'segments[3].startDay')).toBe(true);
  });

  it('사건이 구간 밖이면 오류', () => {
    const r = clone();
    r.segments[2].events[0].day = r.segments[2].endDay + 5;
    expect(validateRecord(r).some((i) => i.level === 'error' && i.path.startsWith('segments[2].events'))).toBe(true);
  });

  it('선택안 수가 설정과 다르면 오류', () => {
    const r = clone();
    r.settings.optionCount = '2';
    const seg = r.segments.find((s) => s.choice && s.choice.options.length === 3)!;
    expect(validateRecord(r).some((i) => i.level === 'error' && i.path === `segments[${seg.index}].choice`)).toBe(true);
  });

  it('고른 선택안이 없으면 오류', () => {
    const r = clone();
    r.segments[0].choice!.chosen = 'Z';
    expect(validateRecord(r).some((i) => i.level === 'error' && i.path === 'segments[0].choice')).toBe(true);
  });

  it('없는 거주지를 가리키면 오류', () => {
    const r = clone();
    r.segments[0].events[3].sites = ['nowhere'];
    expect(validateRecord(r).some((i) => i.level === 'error' && i.msg.includes('nowhere'))).toBe(true);
  });

  it('에너지 소비가 생산보다 많으면 오류', () => {
    const r = clone();
    r.segments[4].endState.energyUse['제조'] = r.segments[4].endState.energyW * 2;
    expect(validateRecord(r).some((i) => i.level === 'error' && i.path === 'segments[4].endState.energyUse')).toBe(true);
  });

  it('누적 사망이 줄면 오류', () => {
    const r = clone();
    r.segments[10].endState.vital.deaths = 0;
    expect(validateRecord(r).some((i) => i.level === 'error' && i.path === 'segments[10].endState.vital.deaths')).toBe(true);
  });

  it('형식 버전이 다르면 오류', () => {
    const r = clone() as unknown as { formatVersion: number };
    r.formatVersion = 1;
    expect(validateRecord(r as unknown as PlayRecord).some((i) => i.path === 'formatVersion')).toBe(true);
  });

  it('양육 비율을 넘으면 경고', () => {
    const r = clone();
    r.segments[10].endState.population.children = 99999;
    expect(validateRecord(r).some((i) => i.level === 'warn' && i.msg.includes('양육 비율'))).toBe(true);
  });
});

describe('날짜', () => {
  it('개척력은 지구년 + 일', () => {
    expect(colonyDate(0)).toEqual({ years: 0, days: 0 });
    expect(colonyDate(400)).toEqual({ years: 1, days: 34 });
    expect(colonyLabel(365.25 * 10 + 3)).toBe('개척력 10년 3일');
  });

  it('AD 날짜', () => {
    expect(adDate('2268-09-14', 0)).toBe('2268-09-14');
    expect(adDate('2268-09-14', 30)).toBe('2268-10-14');
    expect(adDate('2268-09-14', 366)).toBe('2269-09-15');
  });
});

describe('보간', () => {
  const tl = new Timeline(rec);
  it('구간 끝에서는 끝 상태와 같다', () => {
    const s = rec.segments[5];
    const snap = tl.at(s.endDay - 0.0001);
    expect(snap.population.adults).toBe(s.endState.population.adults);
  });
  it('에너지는 단조 증가', () => {
    let prev = 0;
    for (let d = 0; d < tl.endDay; d += 200) {
      const e = tl.at(d).energyW;
      expect(e).toBeGreaterThanOrEqual(prev * 0.999);
      prev = e;
    }
  });
  it('거주지는 처음 언급한 사건 날에 나타난다', () => {
    const ev = rec.segments[0].events.find((e) => e.sites?.includes('seonyeok'))!;
    expect(tl.at(ev.day - 1).sites.some((s) => s.id === 'seonyeok')).toBe(false);
    expect(tl.at(ev.day + 1).sites.some((s) => s.id === 'seonyeok')).toBe(true);
  });
});

describe('로그', () => {
  it('API 키를 가린다', () => {
    expect(maskSecrets('key=sk-ant-api03-abcdefghijklmnop')).toBe('key=[키 가림]');
    expect(maskSecrets('AIzaSyA1234567890abcdefghijklmnopqrstu')).toBe('[키 가림]');
  });
});

describe('흐름 추정과 합계', () => {
  const tl = new Timeline(rec);
  it('어느 시점에서도 거주지 소비 합이 생산을 넘지 않는다', () => {
    for (let d = 0; d < tl.endDay; d += 97) {
      const sn = tl.at(d);
      const use = sn.sites.reduce((a, x) => a + x.energyUseW, 0);
      expect(use).toBeLessThanOrEqual(sn.energyW * 1.001);
      const ruse = sn.sites.reduce((a, x) => a + x.resUseTpy, 0);
      expect(ruse).toBeLessThanOrEqual(sn.productionTpy * 1.001);
    }
  });
  it('상단 합계는 거주지 합과 같다', () => {
    const sn = tl.at(9.7 * 365.25);
    expect(sn.energyW).toBeCloseTo(sn.sites.reduce((a, x) => a + x.energyProdW, 0), 0);
  });
  it('9.7년: 새터에서 자갈띠로 에너지가 흐른다', () => {
    const sn = tl.at(9.7 * 365.25);
    const bodyOf = (id: string) => lineBodyId(rec, sn.sites.find((s) => s.id === id)!.body);
    const flows = deriveFlows(rec, sn.sites, sn.flows).map((f) => ({ ...f, from: bodyOf(f.from), to: bodyOf(f.to) }));
    expect(flows.some((f) => f.kind === '에너지' && f.from === 'saeter' && f.to === 'gravel' && f.amount > 0)).toBe(true);
    expect(flows.some((f) => f.kind === '자원' && f.from === 'gravel' && f.to === 'saeter')).toBe(true);
  });
  it('모자라는 곳은 받은 흐름으로 채워진다', () => {
    const sn = tl.at(30 * 365.25);
    const flows = deriveFlows(rec, sn.sites, sn.flows);
    for (const x of sn.sites) {
      const deficit = x.energyUseW - x.energyProdW;
      if (deficit <= 0) continue;
      const got = flows.filter((f) => f.kind === '에너지' && f.to === x.id).reduce((a, f) => a + f.amount, 0);
      expect(got).toBeGreaterThan(deficit * 0.98);
    }
  });
});

describe('거대 구조물(0.1.4)', () => {
  it('항성 둘레 시설(body: star)을 허용하고 미리보기는 수치를 바꾸지 않는다', async () => {
    const { withPreview } = await import('../src/ui/three/preview');
    const r = structuredClone(sample) as unknown as PlayRecord;
    const last = r.segments[r.segments.length - 1].endState;
    last.sites.push({ ...last.sites[0], id: 'swarm1', name: '스웜', body: 'star', kind: '다이슨 스웜', orbital: true, feature: undefined });
    expect(validateRecord(r).filter((i) => i.level === 'error' && i.msg.includes('없는 천체'))).toEqual([]);
    const rec = sample as unknown as PlayRecord;
    const snap = new Timeline(rec).at(400);
    const pv = withPreview(rec, snap);
    expect(pv.sites.length).toBeGreaterThan(snap.sites.length);
    expect(deriveFlows(rec, pv.sites, pv.flows)).toEqual(deriveFlows(rec, snap.sites, snap.flows));
  });
});
