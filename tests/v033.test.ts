// 0.3.3: 0.3.2 판 로그(12/04 11:43) 수정
import { describe, expect, it } from 'vitest';
import { newKeironRecord } from '../src/engine/world';
import { parseJsonLines } from '../src/engine/parse';
import { checkSegment, emptyLedger, fixSiteIdTypos } from '../src/engine/check';
import { mockSegmentText } from '../src/engine/mock';
import { buildPrompt, type SegmentPlan } from '../src/engine/prompt';
import { growthRef } from '../src/engine/growth';
import { previewSegment } from '../src/core/demography';

function setup() {
  const rec = newKeironRecord({ id: 't-033', optionCount: '2', segmentYears: [1, 3], autoDecide: 'prob', pregenerate: false, ai: { provider: 'mock', plan: 'normal', model: 'mock' } });
  const plan: SegmentPlan = { index: 0, startDay: 0, endDay: 700, dice: [0.42, 0.91, 0.17, 0.66, 0.08, 0.73, 0.29, 0.55, 0.97, 0.31], optionCount: '2', optionN: 2, lastSegment: false };
  plan.growth = growthRef(rec, rec.initialState, 0, 700);
  plan.demo = previewSegment(rec, 0, 0, 700);
  const lines = mockSegmentText({ rec, base: rec.initialState, ledger: emptyLedger(), plan }, 1, false).split('\n').map((l) => JSON.parse(l));
  return { rec, plan, lines, ctx: { rec, base: rec.initialState, baseLedger: emptyLedger(), plan, history: [] } };
}

describe('0.3.3: 로그 수정', () => {
  it('거점 id 오타(mothersship)는 원래 id로 되돌리고 흐름·사건 참조도 맞춘다', () => {
    const { lines, ctx } = setup();
    const st = lines.find((l) => l.type === 'state');
    const ms = st.sites.find((x: { id: string }) => x.id === 'mothership');
    ms.id = 'mothersship';
    st.flows = [{ from: 'chutter', to: 'mothership', kind: '정보', scale: 1 }];
    const ev = lines.find((l) => l.type === 'event' && !l.roll);
    ev.sites = ['mothersship'];
    const r = checkSegment(lines, ctx);
    expect(r.errors).toEqual([]);
    const ids = r.segment!.endState.sites.map((x) => x.id);
    expect(ids).toContain('mothership');
    expect(ids).not.toContain('mothersship');
    expect(r.segment!.endState.flows.length).toBe(1);
    expect(r.segment!.events.find((x) => x.title === ev.title)!.sites).toEqual(['mothership']);
    expect(r.repairs.join()).toMatch(/잘못 쓴 것으로 보고 되돌렸다/);
  });

  it('이름도 천체도 다른 새 거점은 오타로 보지 않는다', () => {
    const { rec } = setup();
    const base = rec.initialState;
    const end = structuredClone(base);
    end.sites = end.sites.filter((x) => x.id !== 'mothership');
    end.sites.push({ ...base.sites[1], id: 'motherbase', name: '다른 기지', body: 'didim' });
    expect(fixSiteIdTypos(base, end, () => {}).size).toBe(0);
  });

  it('사건 줄의 facts만 깨졌으면 facts를 빼고 읽는다', () => {
    const text = [
      '{"type":"event","date":"2228-11-04","kind":"추세","title":"생명의 탄생","text":"아이들이 태어났다.","roll":null,"facts":[{"path":"population.adults","population.children","population.elderly","value":null}]}',
      '{"type":"state","population":{"adults":1,"children":0,"elderly":0,"dormant":0}}',
    ].join('\n');
    const p = parseJsonLines(text);
    expect(p.objects.length).toBe(2);
    expect(p.objects[0].title).toBe('생명의 탄생');
    expect(p.fixed!.join()).toMatch(/facts를 빼고/);
  });

  it('프롬프트: 판정 사건은 roll을 제목·본문보다 먼저 쓴다', () => {
    const { rec, plan } = setup();
    const p = buildPrompt(rec, rec.initialState, emptyLedger(), [], plan);
    expect(p.system[0]).toMatch(/roll을 title·text보다 먼저 쓴다/);
    expect(p.system[0]).toMatch(/"kind":"사건","roll":\{"category":"유력"/);
  });
});
