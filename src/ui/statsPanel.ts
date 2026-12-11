// 통계 탭(기획서 19-3): 자원(분류·자원별, 상한선), 관리력, 수송, 인구, 사회, 연구, 방침·결정 기록, 모디파이어 목록.
// 그래프는 월별 요약(기록 v4의 series)을 재생 커서 달까지 그린다. 표·목록은 커서 달의 보기 상태를 쓴다.

import { BASIC, DERIVED, FAC, RES_IDS, RES_NAME, type ResId } from '../sim/data';
import { modActive, modValue } from '../sim/model';
import type { MonthSummary, Modifier, SimState } from '../sim/types';
import { metricName } from '../sim/story/engine';
import { adDate, arrivalYear, num, policyName } from '../narrate/brief';
import type { PlayRecordV4 } from '../narrate/record';
import { clear, h, keepDetails } from './dom';
import { esc } from './tooltip';
import { legend, lineChart, type Line } from './charts';
import { resTable, traceHtml, transportDetail } from './details';

export const STAT_TABS = ['자원', '관리력', '수송', '인구', '사회', '연구', '결정', '모디파이어'] as const;
export type StatTab = (typeof STAT_TABS)[number];

const C = ['#7fb8ff', '#f39ac0', '#c9a46b', '#8fd9a8', '#ffd86b', '#b78cff', '#ff8a7a', '#8a9bb5'];
const pctF = (v: number) => `${Math.round(v)}%`;
const intF = (v: number) => num(v);

export class StatsPanel {
  readonly el: HTMLElement;
  private body: HTMLElement;
  private tab: StatTab = '자원';
  private res: string = 'basic';
  private lastKey = '';

  constructor(private onChange: () => void = () => {}, private open: Map<string, boolean> = new Map()) {
    const tabs = h('div', { class: 'subtabs', role: 'tablist' });
    for (const t of STAT_TABS) {
      const b = h('button', { class: 'chip', role: 'tab', 'aria-selected': String(t === this.tab) }, t);
      b.addEventListener('click', () => {
        this.tab = t;
        tabs.querySelectorAll('button').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
        this.lastKey = '';
        this.onChange();
      });
      tabs.append(b);
    }
    this.body = h('div', { class: 'stats-body' });
    this.el = h('div', { class: 'stats' }, tabs, this.body);
  }

  render(rec: PlayRecordV4, v: SimState): void {
    const key = `${this.tab}|${this.res}|${v.m}|${rec.series.length}`;
    if (key === this.lastKey) return;
    this.lastKey = key;
    clear(this.body);
    const ser = rec.series.filter((x) => x.m <= v.m);
    const ms = ser.map((x) => x.m);
    const y0 = arrivalYear(v);
    const base = { ms, label: (m: number) => adDate(v, m), yearOf: (m: number) => y0 + Math.floor(m / 12) };
    const chart = (title: string, lines: Line[], o: Partial<Parameters<typeof lineChart>[1]> = {}) => {
      this.body.append(h('h4', {}, title), lineChart(lines, { ...base, title, ...o }), legend(lines));
    };
    const col = (f: (x: MonthSummary) => number | undefined) => ser.map(f);
    switch (this.tab) {
      case '자원': {
        const sel = h('select', { class: 'small' });
        const opts: [string, string][] = [['basic', '기본 자원(합)'], ['derived', '파생 자원(합)'], ...RES_IDS.map((r) => [r, RES_NAME[r]] as [string, string])];
        for (const [k, n] of opts) sel.append(h('option', { value: k, selected: k === this.res }, n));
        sel.addEventListener('change', () => {
          this.res = sel.value;
          this.lastKey = '';
          this.onChange();
        });
        this.body.append(h('div', { class: 'row' }, h('span', { class: 'small muted' }, '자원'), sel));
        const ids: ResId[] = this.res === 'basic' ? BASIC : this.res === 'derived' ? DERIVED : [this.res as ResId];
        const ix = ids.map((r) => RES_IDS.indexOf(r));
        const sum = (arr: number[] | undefined) => (arr ? ix.reduce((a, i) => a + arr[i], 0) : undefined);
        chart(ids.length > 1 ? '비축 합계와 상한(서로 다른 자원을 단순히 더한 값)' : `${RES_NAME[ids[0]]} 비축과 상한`, [
          { name: '비축', color: C[0], vals: col((x) => sum(x.stock)) },
          { name: '상한', color: C[7], vals: col((x) => sum(x.cap)), dash: true },
        ]);
        this.body.append(h('h4', {}, '이번 달'));
        const t = h('div', { class: 'tablewrap' });
        t.innerHTML = resTable(v, ids.length > 1 ? ids : RES_IDS.filter((r) => r !== 'food'), rec.series);
        this.body.append(t);
        break;
      }
      case '관리력':
        chart('투입한 관리력', [
          { name: '사람', color: C[0], vals: col((x) => x.labor[0]) },
          { name: '드론(대)', color: C[2], vals: col((x) => x.labor[1]) },
          { name: '안드로이드(기)', color: C[1], vals: col((x) => x.labor[2]) },
          { name: '관리 AI 용량', color: C[5], vals: col((x) => x.labor[3]) },
        ]);
        chart('유휴 비율', [{ name: '쓰지 않은 관리력', color: C[3], vals: col((x) => x.labor[4] * 100), fmt: pctF }], { min: 0, max: 100, height: 90 });
        break;
      case '수송': {
        chart('추진제 사용/월', [{ name: '추진제', color: C[2], vals: col((x) => x.propellant) }]);
        chart('수송 부족', [{ name: '부족 비율', color: C[6], vals: col((x) => (x.tshort ?? 0) * 100), fmt: pctF }], { min: 0, max: 100, height: 80 });
        const t = h('div', { class: 'tablewrap' });
        t.innerHTML = transportDetail(v);
        this.body.append(h('h4', {}, '이번 달'), t);
        break;
      }
      case '인구': {
        chart('인구', [
          { name: '성인', color: C[0], vals: col((x) => x.pop[0]) },
          { name: '아동', color: C[1], vals: col((x) => x.pop[1]) },
          { name: '노년', color: C[2], vals: col((x) => x.pop[2]) },
          { name: '동면', color: C[7], vals: col((x) => x.pop[3]) },
          { name: '수용 한계', color: C[6], vals: col((x) => x.capacity[0]), dash: true },
        ]);
        // 해마다 합
        const yr = new Map<number, number[]>();
        for (const x of ser) {
          const y = Math.floor((x.m - 1) / 12);
          const a = yr.get(y) ?? [0, 0, 0, 0, 0];
          a[0] += x.vital[0];
          a[1] += x.vital[1];
          a[2] += x.vital[2];
          a[3] += x.vital[3];
          a[4] = Math.max(a[4], x.pop[4]);
          yr.set(y, a);
        }
        const ys = [...yr.keys()].sort((a, b) => a - b);
        const yo = { ms: ys.map((y) => y * 12 + 11), label: (m: number) => `${y0 + Math.floor(m / 12)}년`, yearOf: (m: number) => y0 + Math.floor(m / 12) };
        const lines: Line[] = [
          { name: '출생', color: C[3], vals: ys.map((y) => yr.get(y)![0]) },
          { name: '사망', color: C[6], vals: ys.map((y) => yr.get(y)![1]) },
          { name: '출산 실패', color: C[1], vals: ys.map((y) => yr.get(y)![3]) },
          { name: '포드 손실', color: C[7], vals: ys.map((y) => yr.get(y)![2]) },
          { name: '해동 중(최대)', color: C[0], vals: ys.map((y) => yr.get(y)![4]) },
        ];
        this.body.append(h('h4', {}, '해마다 출생·사망·출산 실패·포드 손실'), lineChart(lines, { ...yo, title: '해마다' }), legend(lines));
        break;
      }
      case '사회':
        chart('사회 지표(0~100)', [
          { name: '사기', color: C[0], vals: col((x) => x.society[0]), fmt: intF },
          { name: '결속', color: C[3], vals: col((x) => x.society[1]), fmt: intF },
          { name: '정당성', color: C[4], vals: col((x) => x.society[2]), fmt: intF },
          { name: '양극화', color: C[6], vals: col((x) => x.social?.[0]), fmt: intF },
        ], { min: 0, max: 100 });
        chart('성향(−100~+100)', [
          { name: '확장', color: C[0], vals: col((x) => x.social?.[1]), fmt: intF },
          { name: '모험', color: C[6], vals: col((x) => x.social?.[2]), fmt: intF },
          { name: '합의', color: C[3], vals: col((x) => x.social?.[3]), fmt: intF },
          { name: 'AI', color: C[5], vals: col((x) => x.social?.[4]), fmt: intF },
        ], { min: -100, max: 100 });
        chart('쾌적함', [{ name: '쾌적함 비율', color: C[1], vals: col((x) => x.social?.[5]), fmt: pctF }], { min: 0, height: 80 });
        break;
      case '연구':
        chart('연구 누적(로그)', [{ name: '연구', color: C[5], vals: col((x) => x.research[0]) }], { log: true });
        chart('달마다 연구 산출', [
          { name: '연구소', color: C[0], vals: col((x) => x.research[1]) },
          { name: '남는 AI', color: C[3], vals: col((x) => x.research[2]) },
          { name: '지구 자료', color: C[4], vals: col((x) => x.resSrc?.[0]) },
          { name: '탐사 발견', color: C[2], vals: col((x) => x.resSrc?.[1]) },
          { name: '손실', color: C[6], vals: col((x) => x.resSrc?.[2]) },
        ]);
        chart('연구 보너스 b', [{ name: 'b', color: C[1], vals: col((x) => x.research[3]), fmt: (y) => y.toFixed(3) }], { min: 0, height: 80 });
        break;
      case '결정':
        this.decisions(rec, v);
        break;
      case '모디파이어':
        this.modifiers(v);
        break;
    }
    keepDetails(this.body, this.open);
  }

  private decisions(rec: PlayRecordV4, v: SimState): void {
    const segs = (rec.current.story?.segments ?? []).filter((x) => x.startM <= v.m).slice(-30).reverse();
    this.body.append(h('h4', {}, '방침·선택 기록'));
    const ul = h('ul', { class: 'dec-list' });
    for (const sg of segs) {
      const opt = sg.options?.find((o) => o.policy === sg.chosen);
      // 평가는 그 방침 기간이 끝난 뒤에만(재생 커서보다 앞선 결과를 미리 보이지 않는다)
      const ev = sg.endM <= v.m ? sg.evaluation : undefined;
      const li = h('li', {},
        h('span', { class: 'muted small' }, adDate(v, sg.endM)), ' ',
        h('b', {}, sg.agenda?.label ?? '평시'), ' → ', opt?.label ?? policyName(sg.chosen ?? ''),
        sg.chooser && sg.chooser !== 'player' ? h('small', { class: 'muted' }, ` (${sg.chooser === 'auto-prob' ? '자동·성향' : sg.chooser.startsWith('auto') ? '자동·추천' : sg.chooser})`) : null,
        ev ? h('small', { class: `ev-${ev.result}` }, ` · ${metricName(ev.metric)} ${ev.result}`) : null);
      const why = h('details', { class: 'why', 'data-key': `seg:${sg.i}` }, h('summary', {}, '왜?'));
      why.innerHTML += `${sg.agenda ? `<p>의제 점수 ${sg.agenda.score.toFixed(2)}</p>${traceHtml(sg.agenda.trace)}` : ''}${sg.directive ? `<p>방침 세기 w0 ${sg.directive.w0.toFixed(2)} · 반영률 ${Math.round(sg.directive.reflection * 100)}% · 표결 지연 ${sg.directive.delayM}개월 · ${sg.directive.months}개월</p>` : ''}${sg.judge && sg.judge.applyM <= v.m ? `<p>판정 ${esc(sg.judge.category)} · ${sg.judge.success ? '성공' : '실패'}</p>${traceHtml(sg.judge.trace)}` : ''}${ev ? `<p>평가: 시작 ${num(ev.start)} → 끝 ${num(ev.end)}${ev.trend !== undefined ? ` (자연 추세 ${num(ev.trend)})` : ''} · 점수 ${ev.score?.toFixed(3) ?? '—'} · 정당성 ${ev.legitimacyDelta >= 0 ? '+' : ''}${ev.legitimacyDelta.toFixed(1)}</p>` : ''}`;
      li.append(why);
      ul.append(li);
    }
    if (!segs.length) ul.append(h('li', { class: 'muted' }, '아직 없음'));
    this.body.append(ul);
    this.body.append(h('h4', {}, '자동 운영자의 최근 결정'));
    const ul2 = h('ul', { class: 'dec-list' });
    const decs = v.decisions.filter((d) => d.m <= v.m).slice(-40).reverse();
    for (const d of decs) {
      const why = h('details', { class: 'why', 'data-key': `dec:${d.m}:${d.what}` }, h('summary', {}, '왜?'));
      why.innerHTML += `<p>${esc(d.why)}</p>${d.score !== undefined ? `<p class="muted">점수 ${num(d.score)}</p>` : ''}${traceHtml(d.trace)}`;
      ul2.append(h('li', {}, h('span', { class: 'muted small' }, adDate(v, d.m)), ' ', d.what, why));
    }
    if (!decs.length) ul2.append(h('li', { class: 'muted' }, '아직 없음'));
    this.body.append(ul2);
  }

  private modifiers(v: SimState): void {
    const act = v.modifiers.filter((md) => modActive(md, v.m));
    const SRC: Record<Modifier['source'], string> = { card: '도착 카드', earth: '지구', event: '사건', facility: '시설', location: '위치', choice: '선택', discovery: '발견', tech: '기술', era: '시대', labor: '노동', project: '대사업' };
    const KIND: Record<string, string> = { efficiency: '전역 효율', facilityEff: '시설 효율', upkeep: '유지보수', leapCost: '도약 비용', risk: '위험 확률', society: '사회', yield: '산출', modifier: '다른 모디파이어', morale: '사기', aiCap: 'AI 용량', thaw: '해동 한도', harm: '나쁜 효과 감쇄', overwork: '비상 근무 부담' };
    const CH: Record<string, string> = { morale: '사기', legitimacy: '정당성', birth: '자연 출생', accident: '생명유지 사고' };
    const size = (md: Modifier, value: number) => {
      if (md.channels) return Object.entries(md.channels).map(([k, c]) => `${CH[k] ?? k} ${k === 'birth' || k === 'accident' ? `×${(1 + c.v).toFixed(2)}→×${(1 + c.t).toFixed(2)}` : `${c.v.toFixed(1)}→${c.t}`}`).join(' · ');
      if (md.target.kind === 'harm') return `−${Math.round(modValue(md, v.m) * 100)}%`;
      return md.op === 'mul' ? `×${value.toFixed(3)}` : `${value >= 0 ? '+' : ''}${value.toFixed(2)}`;
    };
    const left = (md: Modifier) => {
      const d = md.duration;
      if (d === 'permanent') return '영구';
      if ('months' in d) return `${Math.max(0, d.startM + d.months - v.m)}개월`;
      if ('decayPerYear' in d) return `감쇠 연 ${Math.round(d.decayPerYear * 100)}%`;
      if ('ramp' in d) return `${Math.max(0, Math.round((d.ramp.startM + d.ramp.months - v.m) / 12))}년`;
      return '';
    };
    // 같은 이름·대상은 한 줄로 묶는다(곱은 곱, 합은 합)
    const groups = new Map<string, { md: Modifier; n: number; value: number }>();
    for (const md of act) {
      const k = `${md.label}|${md.source}|${md.target.kind}|${md.target.facility ?? ''}|${md.target.risk ?? ''}|${md.op}|${left(md)}`;
      const g = groups.get(k);
      if (g) {
        g.n++;
        g.value = md.op === 'mul' ? g.value * md.value : g.value + md.value;
      } else groups.set(k, { md, n: 1, value: md.value });
    }
    const tgt = (md: Modifier) => {
      const f = md.target.facility;
      if (!f) return '';
      return ` · ${esc(FAC[f]?.name ?? v.world.bodies[f]?.name ?? f)}`;
    };
    this.body.append(h('h4', {}, `지금 걸린 모디파이어 ${act.length}개`));
    const t = h('div', { class: 'tablewrap' });
    t.innerHTML = `<table class="tip-table mods"><thead><tr><th>이름</th><th>출처</th><th>대상</th><th>크기</th><th>남은 기간</th></tr></thead><tbody>${[...groups.values()]
      .map(({ md, n, value }) => `<tr><td>${esc(md.label)}${n > 1 ? ` <span class="muted">×${n}</span>` : ''}</td><td>${SRC[md.source] ?? md.source}</td><td>${KIND[md.target.kind] ?? md.target.kind}${tgt(md)}${md.target.risk ? ` · ${esc(md.target.risk)}` : ''}</td><td>${size(md, value)}</td><td>${left(md)}</td></tr>`)
      .join('') || '<tr><td colspan="5" class="muted">없음</td></tr>'}</tbody></table>`;
    this.body.append(t);
    const mems = v.social?.memories ?? [];
    if (mems.length) {
      this.body.append(h('h4', {}, `사회 기억 ${mems.length}개`));
      const t2 = h('div', { class: 'tablewrap' });
      t2.innerHTML = `<table class="tip-table"><thead><tr><th>기억</th><th>효과</th><th>남은</th></tr></thead><tbody>${mems
        .map((m) => `<tr><td>${esc(m.label)}${m.role ? ` <span class="muted">(${esc(m.role)})</span>` : ''}</td><td>${Object.entries(m.effects).map(([k, x]) => `${({ morale: '사기', cohesion: '결속', legitimacy: '정당성', polarization: '양극화' } as Record<string, string>)[k] ?? k} ${x! >= 0 ? '+' : ''}${x}`).join(' ')}</td><td>${Math.max(0, Math.round(((m.endM ?? m.startM + m.months) - v.m) / 12))}년</td></tr>`)
        .join('')}</tbody></table>`;
      this.body.append(t2);
    }
  }
}
