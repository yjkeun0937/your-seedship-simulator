// 선택 기록 탭과 자동 결정 알림(v0.13.1, 기획자 요청).
// 자동으로 고른 선택(추천안·성향 확률)이 무엇이었는지 이야기 탭과 따로 모아 보인다(이야기 탭에서는 지우지 않는다).

import type { SegmentRecord } from '../sim/story/types';
import type { SimState } from '../sim/types';
import { metricName } from '../sim/story/engine';
import { adDate, policyName } from '../narrate/brief';
import type { ChoiceBy, ChoiceRec, PlayRecordV4 } from '../narrate/record';
import { h } from './dom';

export const BY_NAME: Record<ChoiceBy, string> = { player: '플레이어', 'auto-recommend': '자동 · 추천안', 'auto-prob': '자동 · 성향 확률' };

export interface ChoiceView {
  c: ChoiceRec;
  seg?: SegmentRecord;
  question: string;
  options: { label: string; hint: string; p: number; rec: boolean; kind: string }[];
}

function segOf(s: SimState, i: number): SegmentRecord | undefined {
  const st = s.story;
  return st?.segments.find((x) => x.i === i) ?? (st?.cur?.i === i ? st.cur : undefined);
}

/** 기록의 선택 하나를 화면용으로(AI가 쓴 질문·선택안 이름이 있으면 그것) */
export function choiceView(rec: PlayRecordV4, c: ChoiceRec, seg?: SegmentRecord): ChoiceView {
  const sg = seg ?? segOf(rec.current, c.seg);
  const ch = rec.chapters.find((x) => x.choiceSeg === c.seg);
  const n = ch?.narration;
  const options = (sg?.options ?? []).map((o, i) => ({
    label: n?.options?.[i]?.label ?? o.label,
    hint: n?.options?.[i]?.hint ?? o.hint,
    p: o.p,
    rec: i === 0,
    kind: o.kind === 'action' ? '바로 실행' : '방침',
  }));
  return { c, seg: sg, question: n?.question ?? sg?.question ?? '', options };
}

export function choiceLogEl(rec: PlayRecordV4, upTo: number, autoOnly: boolean, onFilter: (v: boolean) => void): HTMLElement {
  const wrap = h('div', { class: 'choice-log' });
  const all = rec.choices.filter((c) => c.m <= upTo);
  const autoN = all.filter((c) => c.by !== 'player').length;
  const cb = h('input', { type: 'checkbox', checked: autoOnly });
  cb.addEventListener('change', () => onFilter(cb.checked));
  wrap.append(h('div', { class: 'row small' }, h('span', { class: 'muted' }, `선택 ${all.length}번 · 자동 ${autoN}번`), h('label', { class: 'check' }, cb, ' 자동으로 고른 것만')));
  const list = (autoOnly ? all.filter((c) => c.by !== 'player') : all).slice().reverse();
  if (!list.length) wrap.append(h('p', { class: 'muted small' }, autoOnly ? '자동으로 고른 선택이 아직 없다' : '아직 선택이 없다'));
  const s = rec.current;
  for (const c of list) {
    const v = choiceView(rec, c);
    const sg = v.seg;
    // 평가는 그 방침 기간이 끝난 뒤에만(재생 커서보다 앞선 결과를 미리 보이지 않는다)
    const ev = sg && sg.endM <= upTo ? sg.evaluation : undefined;
    const item = h('article', { class: `cl-item${c.by === 'player' ? '' : ' auto'}` },
      h('header', {},
        h('span', { class: 'muted small' }, adDate(s, c.m)), ' ',
        h('b', {}, sg?.agenda?.label ?? '평시'),
        sg?.weight ? h('span', { class: `p-badge w-${sg.weight}` }, sg.weight) : null,
        h('span', { class: `cl-by${c.by === 'player' ? '' : ' auto'}` }, BY_NAME[c.by])));
    if (v.question) item.append(h('p', { class: 'cl-q' }, v.question));
    const ol = h('ol', { class: 'cl-opts' });
    v.options.forEach((o, i) => {
      ol.append(h('li', { class: i === c.idx ? 'chosen' : '' },
        h('span', { class: 'cl-mark' }, i === c.idx ? '✔' : String(i + 1)),
        h('span', {}, h('b', {}, o.label), o.rec ? h('span', { class: 'p-badge rec' }, '추천') : null, h('small', { class: 'muted' }, ` · ${o.kind} · ${o.hint}`)),
        h('span', { class: 'cl-p' }, `${Math.round(o.p * 100)}%`)));
    });
    if (!v.options.length) ol.append(h('li', { class: 'chosen' }, h('span', { class: 'cl-mark' }, '✔'), policyName(c.policy)));
    item.append(ol);
    if (ev) item.append(h('p', { class: `small ev-${ev.result}` }, `결과: ${metricName(ev.metric)} ${ev.result}`));
    wrap.append(item);
  }
  return wrap;
}

/** 자동 결정 알림(항성계 오른쪽 아래). 단추가 5초 동안 차오른 뒤 닫히고, 누르면 바로 닫힌다 */
export function choiceToastEl(rec: PlayRecordV4, v: ChoiceView, onClose: () => void): HTMLElement {
  const o = v.options[v.c.idx];
  const close = h('button', { class: 'btn small toast-close' }, h('i', { class: 'fill' }), h('span', {}, '닫기'));
  close.addEventListener('click', onClose);
  return h('div', { class: 'p-toast', role: 'status' },
    h('div', { class: 'row' }, h('span', { class: `cl-by${v.c.by === 'player' ? '' : ' auto'}` }, v.c.by === 'player' ? '직접 선택' : `자동 결정 · ${BY_NAME[v.c.by].replace('자동 · ', '')}`), h('span', { class: 'muted small' }, `${adDate(rec.current, v.c.m)} · ${v.seg?.agenda?.label ?? '평시'}`)),
    h('p', { class: 'toast-main' }, '✔ ', h('b', {}, o?.label ?? policyName(v.c.policy)), o ? h('span', { class: 'muted small' }, ` (${Math.round(o.p * 100)}%${o.rec ? ' · 추천' : ''})`) : null),
    o?.hint ? h('p', { class: 'small muted' }, o.hint) : null,
    h('div', { class: 'row end' }, close));
}
