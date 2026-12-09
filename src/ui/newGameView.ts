// 새 이야기 창: 출발 연도, 항성계, 출발 상황, 출발 조건(v0.14: 운·개척선 항목 배수·여건 등급), 선택안 수, 구간 길이, AI 확인.

import { freeCallsLeft, isReady, loadAi, modelNameOf, planOf, PROVIDERS, type AiConfig } from '../ai/config';
import { loadSettings, saveSettings, segMonthsOf, SEGMENT_YEAR_STEPS, type Settings } from '../app/settings';
import type { PlaySettings } from '../narrate/record';
import type { SimOptions } from '../sim/sim';
import { generateSystem, keironSystem } from '../sim/starsystem';
import { buildWorld } from '../sim/world';
import { gradeOf, LUCK_LEVELS, MULT_KEYS, MULT_LABEL, MULT_STEPS, normMult, shipNumbers, type LuckLevel, type MultKey } from '../sim/start';
import { openAiSettings } from './aiSettingsView';
import { clear, h } from './dom';
import { openModal } from './modal';

export interface NewGame {
  sim: SimOptions;
  settings: PlaySettings;
  title: string;
}

const YEARS: [2050 | 2070 | 2090, string][] = [
  [2050, '2050 시제품 시대 — 생존극'],
  [2070, '2070 건설 시대 — 건설극'],
  [2090, '2090 풍요 시대 — 목적극'],
];

const randSeed = () => 1 + Math.floor(Math.random() * 2 ** 31);

export function openNewGame(onStart: (g: NewGame, cfg: AiConfig) => void): void {
  const st: Settings = loadSettings();
  let year: 2050 | 2070 | 2090 = 2070;
  let system: 'keiron' | number = 'keiron';
  let emergency: 0 | 1 | 3 | 5 = 0;
  let luck: LuckLevel | '무작위' = '보통';
  const mult: Partial<Record<MultKey, number>> = {};
  const m = openModal('새 이야기');
  const body = h('div', { class: 'new-game' });
  m.body.append(body);

  const draw = () => {
    clear(body);
    const cfg = loadAi();
    // 출발 연도
    // v0.14.4(기획자 요청): 연도마다 한 줄
    const yCol = h('div', { class: 'radio-col' });
    const yRow = h('div', { class: 'field top' }, h('span', { class: 'field-label' }, '출발 연도'), yCol);
    for (const [y, label] of YEARS) {
      const r = h('input', { type: 'radio', name: 'ng-year', checked: y === year });
      r.addEventListener('change', () => {
        year = y;
        draw();
      });
      yCol.append(h('label', { class: 'radio' }, r, label));
    }
    // 항성계
    const sRow = h('div', { class: 'field' }, h('span', { class: 'field-label' }, '항성계'));
    const kr = h('input', { type: 'radio', name: 'ng-sys', checked: system === 'keiron' });
    kr.addEventListener('change', () => {
      system = 'keiron';
      draw();
    });
    const rr = h('input', { type: 'radio', name: 'ng-sys', checked: system !== 'keiron' });
    rr.addEventListener('change', () => {
      system = randSeed();
      draw();
    });
    sRow.append(h('label', { class: 'radio' }, kr, '케이론(프리셋)'), h('label', { class: 'radio' }, rr, '무작위'));
    if (system !== 'keiron') {
      const spec = generateSystem(system);
      const again = h('button', { class: 'btn small' }, '다시 뽑기');
      again.addEventListener('click', () => {
        system = randSeed();
        draw();
      });
      sRow.append(h('span', { class: 'muted' }, `${spec.star.name} · ${spec.star.type}형 · 천체 ${spec.bodies.length}개`), again);
    }
    // 출발 상황
    const eRow = h('div', { class: 'field' }, h('span', { class: 'field-label' }, '출발 상황'));
    const eSel = h('select', {});
    for (const [v, label] of [[0, '정상 출발'], [5, '긴급 출발(준비 5년)'], [3, '긴급 출발(준비 3년)'], [1, '긴급 출발(준비 1년)']] as const) {
      eSel.append(h('option', { value: v, selected: v === emergency }, label));
    }
    eSel.addEventListener('change', () => {
      emergency = Number(eSel.value) as typeof emergency;
      draw();
    });
    eRow.append(eSel);
    if (emergency) eRow.append(h('span', { class: 'muted small' }, `생존 열망 ${emergency === 1 ? 'I' : emergency === 3 ? 'II' : 'III'}: 처음 수십 년 나쁜 일의 영향을 줄인다`));
    // 출발 조건(v0.14): 운, 개척선 항목 배수, 출발 여건 등급
    const luckRow = h('div', { class: 'field' }, h('span', { class: 'field-label' }, '도착의 운'));
    const lSel = h('select', {});
    for (const v of [...LUCK_LEVELS, '무작위'] as const) lSel.append(h('option', { value: v, selected: v === luck }, v));
    lSel.addEventListener('change', () => {
      luck = lSel.value as typeof luck;
    });
    luckRow.append(lSel, h('span', { class: 'muted small' }, '도착 점검 보고서의 행운·불행 카드. 카드 없음은 기준 판'));
    const nm = normMult(mult);
    const ship = shipNumbers(year, nm);
    const shown: Record<MultKey, string> = {
      dormant: `${ship.dormant}명`, embryos: `${Math.round(ship.embryos)}개`, wombs: `${ship.wombs}대`, kit: `×${nm.kit}`, drones: `${ship.drones}대`,
      stock: `×${nm.stock}`, reactor: `${Math.round(ship.reactorE)}`, foodMonths: `${Math.round(ship.foodMonths)}개월`, hydro: `${ship.hydro}`,
    };
    const multBox = h('div', { class: 'mult-grid' });
    for (const k of MULT_KEYS) {
      const sel = h('select', {});
      for (const v of MULT_STEPS) sel.append(h('option', { value: v, selected: v === nm[k] }, `×${v}`));
      sel.addEventListener('change', () => {
        mult[k] = Number(sel.value);
        draw();
      });
      multBox.append(h('label', { class: 'mult-item' }, h('span', {}, MULT_LABEL[k]), sel, h('span', { class: 'muted small' }, shown[k])));
    }
    const reset = h('button', { class: 'btn small' }, '모두 ×1');
    reset.addEventListener('click', () => {
      for (const k of MULT_KEYS) delete mult[k];
      draw();
    });
    const multRow = h('div', { class: 'field' }, h('span', { class: 'field-label' }, '개척선에 실은 것'), multBox, reset);
    const spec = system === 'keiron' ? keironSystem() : generateSystem(system);
    const grade = gradeOf(buildWorld(spec, year), year, nm, emergency || undefined);
    const gradeBox = h('div', { class: 'grade-box' },
      h('div', { class: `grade-name g${grade.index}` }, grade.name),
      h('div', { class: 'muted small' }, grade.desc),
      h('div', { class: 'grade-bars' }, ...grade.bars.map((b) => h('div', { class: 'grade-bar' },
        h('span', { class: 'gb-label' }, b.label),
        h('span', { class: 'gb-track' }, h('span', { class: 'gb-fill', style: `width:${Math.round(Math.max(0, Math.min(1, b.value)) * 100)}%` })),
        h('span', { class: 'gb-val muted small' }, `${Math.round(b.value * 100)}`)))));
    const gradeRow = h('div', { class: 'field' }, h('span', { class: 'field-label' }, '출발 여건'), gradeBox);
    // 선택안 수, 구간 길이
    const oRow = h('div', { class: 'field' }, h('span', { class: 'field-label' }, '선택안 수'));
    for (const [v, label] of [['2', '2개'], ['2-3', '2~3개']] as const) {
      const r = h('input', { type: 'radio', name: 'ng-opt', checked: st.optionCount === v });
      r.addEventListener('change', () => {
        st.optionCount = v;
      });
      oRow.append(h('label', { class: 'radio' }, r, label));
    }
    const segRow = h('div', { class: 'field' }, h('span', { class: 'field-label' }, '구간 길이'));
    const mk = (key: 'segmentMinYears' | 'segmentMaxYears') => {
      const sel = h('select', {});
      for (const y of SEGMENT_YEAR_STEPS) sel.append(h('option', { value: y, selected: st[key] === y }, `${y}년`));
      sel.addEventListener('change', () => {
        st[key] = Number(sel.value);
      });
      return sel;
    };
    segRow.append(mk('segmentMinYears'), '~', mk('segmentMaxYears'), h('span', { class: 'muted' }, '선택지 사이의 기간(구간마다 무작위)'));
    // AI
    const left = freeCallsLeft(cfg);
    const aiBtn = h('button', { class: 'btn small' }, 'AI 설정');
    aiBtn.addEventListener('click', () => openAiSettings({ onClose: () => draw() }));
    const aiRow = h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'AI'),
      h('span', {}, `${PROVIDERS[cfg.provider].name} · ${planOf(cfg).label} · ${modelNameOf(cfg)}${left !== null ? ` · 오늘 남은 호출 약 ${left}` : ''}`), aiBtn);
    const warn = isReady(cfg) ? null : h('p', { class: 'warn-note' }, 'AI 키가 없다. AI 설정에서 키를 넣거나 모의 AI를 고른다. 그대로 시작하면 코드 문장으로 진행한다.');
    const note = h('p', { class: 'muted' }, '400년 한 판은 약 200구간이고, 구간마다 AI를 한 번 부른다. 선택안별 미리 생성을 켜면 선택안 수만큼 더 부른다(설정).');

    const start = h('button', { class: 'btn primary big' }, '출발');
    const quick = h('button', { class: 'btn big', title: 'AI를 부르지 않고 코드 문장으로 바로 진행한다(호출·비용 없음)' }, 'AI 없이 바로 보기');
    const go = (noAi: boolean) => {
      saveSettings(st);
      const c = loadAi();
      const pre = st.pregenerate === 'on' || (st.pregenerate === 'plan' && planOf(c).pregenerateDefault);
      const sysName = system === 'keiron' ? '케이론' : generateSystem(system).star.name;
      const g: NewGame = {
        sim: {
          seed: randSeed(),
          year,
          system,
          emergency: emergency || undefined,
          start: { luck, mult: { ...mult } },
          story: { chooser: 'external', options: st.optionCount === '2' ? 2 : '2-3', segMonths: segMonthsOf(st) },
        },
        settings: { autoDecide: st.autoDecide, holdSec: st.holdSec, holdInfinite: st.holdInfinite, pregenerate: pre && !noAi, ...(noAi ? { noAi: true } : {}) },
        title: `${sysName} · ${year}년 출발${emergency ? ` · 긴급(${emergency}년)` : ''} · ${grade.name}`,
      };
      m.close();
      onStart(g, c);
    };
    start.addEventListener('click', () => go(false));
    quick.addEventListener('click', () => go(true));
    body.append(yRow, sRow, eRow, luckRow, multRow, gradeRow, oRow, segRow, aiRow, ...(warn ? [warn] : []), note, h('div', { class: 'row center' }, quick, start));
  };
  draw();
}
