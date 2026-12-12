// 새 이야기 창(v0.16.1: 0.3.3의 항성계 미리보기·조건·이전/다음 결과·비공개·항해·개척선 이름을 되살림): 출발 연도, 항성계, 출발 상황, 출발 조건(v0.14: 운·개척선 항목 배수·여건 등급), 선택안 수, 구간 길이, AI 확인.

import { freeCallsLeft, isReady, loadAi, modelNameOf, planOf, PROVIDERS, type AiConfig } from '../ai/config';
import { loadSettings, saveSettings, segMonthsOf, SEGMENT_YEAR_STEPS, type Settings } from '../app/settings';
import type { PlaySettings } from '../narrate/record';
import type { SimOptions } from '../sim/sim';
import { generateSystem, keironSystem, type GenOptions, type StarType, type SystemSpec } from '../sim/starsystem';
import { DEFAULT_DISTANCE_LY, cruiseOf, voyageYears } from '../narrate/brief';
import { ERAS } from '../sim/data';
import { buildWorld } from '../sim/world';
import { EM_SURV, gradeOf, LUCK_LEVELS, MULT_KEYS, MULT_LABEL, MULT_STEPS, normMult, shipNumbers, type LuckLevel, type MultKey } from '../sim/start';
import { openAiSettings } from './aiSettingsView';
import { clear, h } from './dom';
import { openModal } from './modal';
import { systemView } from './systemView';
import { openStarEdit } from './starEditView';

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
  // 항성계(v0.16.1): 케이론 / 무작위(조건·다시 만들기·이전/다음 결과) / 비공개 무작위(어떤 정보도 보이지 않는다)
  type SysMode = 'keiron' | 'random' | 'hidden';
  let mode: SysMode = 'keiron';
  let seeds: number[] = [randSeed()];
  let idx = 0;
  const gen: { starType: StarType | 'any'; habitable: NonNullable<GenOptions['habitable']> } = { starType: 'any', habitable: 'any' };
  let shipName = '';
  const genOpts = (): GenOptions | undefined => (gen.starType === 'any' && gen.habitable === 'any' ? undefined : { starType: gen.starType, habitable: gen.habitable });
  let cache: { key: string; spec: SystemSpec } | null = null;
  // 직접 설정한 항성계(v0.16.3): 케이론·무작위 현재 결과에서 시작해 별개의 창에서 고친 것. 모드를 바꾸면 버린다
  let custom: SystemSpec | null = null;
  const baseSpec = (): SystemSpec => {
    const key = mode === 'keiron' ? 'keiron' : `${seeds[idx]}|${gen.starType}|${gen.habitable}`;
    if (cache?.key !== key) cache = { key, spec: mode === 'keiron' ? keironSystem() : generateSystem(seeds[idx], genOpts()) };
    return cache.spec;
  };
  const specNow = (): SystemSpec => (custom && mode !== 'hidden' ? custom : baseSpec());
  let emergency: 0 | 1 | 3 | 5 = 0;
  let luck: LuckLevel | '무작위' = '보통';
  const mult: Partial<Record<MultKey, number>> = {};
  const m = openModal('새 이야기', { wide: true });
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
    const hidden = mode === 'hidden';
    const sRow = h('div', { class: 'field' }, h('span', { class: 'field-label' }, '항성계'));
    for (const [v, label, tip] of [
      ['keiron', '케이론(프리셋)', ''],
      ['random', '무작위', ''],
      ['hidden', '비공개 무작위', '어떤 항성계인지 알려 주지 않고 시작한다. 도착해서 처음 본다'],
    ] as const) {
      const r = h('input', { type: 'radio', name: 'ng-sys', checked: mode === v });
      r.addEventListener('change', () => {
        mode = v;
        custom = null;
        draw();
      });
      sRow.append(h('label', { class: 'radio', ...(tip ? { title: tip } : {}) }, r, label));
    }
    const sysBlock = h('div', { class: 'sys-block' });
    if (mode !== 'keiron') {
      const starSel = h('select', { ...(custom ? { disabled: true } : {}) });
      for (const [v, l] of [['any', '아무 별'], ['F', 'F형(밝고 뜨거움)'], ['G', 'G형(태양형)'], ['K', 'K형(주황)'], ['M', 'M형(붉은 왜성)']]) starSel.append(h('option', { value: v, selected: gen.starType === v }, l));
      starSel.addEventListener('change', () => {
        gen.starType = starSel.value as StarType | 'any';
        draw();
      });
      const habSel = h('select', { ...(custom ? { disabled: true } : {}) });
      for (const [v, l] of [['any', '상관없음'], ['yes', '있어야 한다'], ['no', '없어야 한다']]) habSel.append(h('option', { value: v, selected: gen.habitable === v }, l));
      habSel.addEventListener('change', () => {
        gen.habitable = habSel.value as typeof gen.habitable;
        draw();
      });
      sysBlock.append(h('div', { class: 'field' }, h('span', { class: 'field-label' }, '조건'), '별 ', starSel, ' 거주 영역 행성 ', habSel));
      if (!hidden) {
        const lock = custom ? { disabled: true, title: '직접 설정한 항성계를 되돌린 뒤에 쓸 수 있다' } : {};
        const again = h('button', { class: 'btn small', ...lock }, '다시 만들기');
        again.addEventListener('click', () => {
          seeds = [...seeds.slice(0, idx + 1), randSeed()].slice(-30);
          idx = seeds.length - 1;
          draw();
        });
        const prev = h('button', { class: 'btn small', ...lock, ...(idx <= 0 ? { disabled: true } : {}) }, '이전 결과');
        prev.addEventListener('click', () => {
          idx = Math.max(0, idx - 1);
          draw();
        });
        const next = h('button', { class: 'btn small', ...lock, ...(idx >= seeds.length - 1 ? { disabled: true } : {}) }, '다음 결과');
        next.addEventListener('click', () => {
          idx = Math.min(seeds.length - 1, idx + 1);
          draw();
        });
        sysBlock.append(h('div', { class: 'field' }, again, prev, next, h('span', { class: 'muted small' }, `${idx + 1}/${seeds.length}번째 결과`)));
      }
    }
    if (hidden) sysBlock.append(h('p', { class: 'sys-hidden' }, '★ ? · 이 항성계는 비공개다. 개척민과 같이, 도착해서 처음 본다.'));
    else {
      // 직접 설정(v0.16.3)
      const editB = h('button', { class: 'btn small', title: '지금 항성계에서 시작해 별·천체를 고치고, 지우고, 더한다' }, custom ? '다시 고치기' : '직접 설정…');
      editB.addEventListener('click', () => openStarEdit(specNow(), (sp) => {
        custom = sp;
        draw();
      }));
      const undoB = custom ? h('button', { class: 'btn small' }, '직접 설정 되돌리기') : null;
      undoB?.addEventListener('click', () => {
        custom = null;
        draw();
      });
      sysBlock.append(h('div', { class: 'field' }, editB, undoB, custom ? h('span', { class: 'muted small' }, `직접 설정한 항성계(${mode === 'keiron' ? '케이론' : `무작위 ${idx + 1}번째 결과`}에서 시작)`) : h('span', { class: 'muted small' }, '지금 항성계를 고쳐서 시작한다')), systemView(specNow()));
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
    // 항해(v0.16.1): 거리 ÷ 순항 속도. 비공개일 때는 항성계에서 나오는 값(거리·도착 연도)을 보이지 않는다
    const era = ERAS[year];
    const dormSurv = Math.round(era.dormantSurvival * (EM_SURV[emergency] ?? 1) * 100);
    const cruisePct = Math.round(cruiseOf(year) * 100);
    const vRow = h('div', { class: 'field' }, h('span', { class: 'field-label' }, '항해'));
    if (hidden) {
      vRow.append(h('span', {}, `순항 ${cruisePct}% c`), h('span', { class: 'muted small' }, `거리·도착 연도는 알 수 없다 · 동면 생존율 약 ${dormSurv}%`));
    } else {
      const sp0 = specNow();
      const ly = sp0.distanceLy ?? DEFAULT_DISTANCE_LY;
      const yrs = voyageYears(year, ly);
      vRow.append(
        h('span', {}, `거리 ${ly}광년 ÷ 순항 ${cruisePct}% c = `, h('b', {}, `${yrs}년`)),
        h('span', { class: 'muted small' }, `${sp0.distanceLy ? '' : '무작위 항성계는 거리가 정해져 있지 않아 기준값 10광년을 쓴다 · '}도착 AD ${year + yrs}년쯤 · 동면 생존율 약 ${dormSurv}%`));
    }
    // 개척선 이름(v0.16.1): 비워 두면 '개척선'
    const nameIn = h('input', { type: 'text', value: shipName, maxlength: '12', placeholder: '개척선', class: 'text-input' });
    nameIn.addEventListener('change', () => {
      shipName = nameIn.value.trim().slice(0, 12);
    });
    const nameRow = h('div', { class: 'field' }, h('span', { class: 'field-label' }, '개척선 이름'), nameIn, h('span', { class: 'muted small' }, '이야기 속 개척선의 이름. 비워 두면 \'개척선\''));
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
    // 시대 설명(v0.16.1): 출발 연도 표의 값
    const awake = Math.min(Math.round(ship.dormant * era.dormantSurvival * (EM_SURV[emergency] ?? 1)), era.shipHousing * 20);
    const eraNote = h('p', { class: 'muted small era-note' },
      `${year}년 출발(기술 T${era.level}): 평균 수명 ${era.lifeExp}세 · 안드로이드 ${era.androids}기 · 선행 탐사선 ${era.probes}기 · 지구와의 통신 ${era.link}단계 · 처음 깨어 있는 사람 약 ${awake}명`);
    // 출발 여건 등급: 비공개 항성계에서는 아무 정보도 주지 않는다(등급이 항성계에서 나오기 때문)
    let grade: ReturnType<typeof gradeOf> | null = null;
    let gradeRow: HTMLElement;
    if (hidden) {
      gradeRow = h('div', { class: 'field' }, h('span', { class: 'field-label' }, '출발 여건'), h('span', { class: 'muted' }, '비공개 항성계라 알 수 없다. 도착해서 도착 점검 보고서로 처음 드러난다.'));
    } else {
      const g0 = gradeOf(buildWorld(specNow(), year), year, nm, emergency || undefined);
      grade = g0;
      const gradeBox = h('div', { class: 'grade-box' },
        h('div', { class: `grade-name g${g0.index}` }, g0.name),
        h('div', { class: 'muted small' }, g0.desc),
        h('div', { class: 'grade-bars' }, ...g0.bars.map((b) => h('div', { class: 'grade-bar' },
          h('span', { class: 'gb-label' }, b.label),
          h('span', { class: 'gb-track' }, h('span', { class: 'gb-fill', style: `width:${Math.round(Math.max(0, Math.min(1, b.value)) * 100)}%` })),
          h('span', { class: 'gb-val muted small' }, `${Math.round(b.value * 100)}`)))));
      gradeRow = h('div', { class: 'field' }, h('span', { class: 'field-label' }, '출발 여건'), gradeBox);
    }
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
      const sysName = hidden ? '비공개 항성계' : mode === 'keiron' ? '케이론' : specNow().star.name;
      const g: NewGame = {
        sim: {
          seed: randSeed(),
          year,
          system: mode === 'keiron' ? 'keiron' : seeds[idx],
          ...(mode !== 'keiron' && genOpts() ? { systemOpts: genOpts() } : {}),
          ...(custom && mode !== 'hidden' ? { customSpec: custom } : {}),
          ...(shipName ? { shipName } : {}),
          emergency: emergency || undefined,
          start: { luck, mult: { ...mult } },
          story: { chooser: 'external', options: st.optionCount === '2' ? 2 : '2-3', segMonths: segMonthsOf(st) },
        },
        settings: { autoDecide: st.autoDecide, holdSec: st.holdSec, holdInfinite: st.holdInfinite, pregenerate: pre && !noAi, ...(noAi ? { noAi: true } : {}) },
        title: `${sysName} · ${year}년 출발${emergency ? ` · 긴급(${emergency}년)` : ''}${grade ? ` · ${grade.name}` : ''}`,
      };
      m.close();
      onStart(g, c);
    };
    start.addEventListener('click', () => go(false));
    quick.addEventListener('click', () => go(true));
    body.append(yRow, sRow, sysBlock, eRow, vRow, nameRow, luckRow, multRow, eraNote, gradeRow, oRow, segRow, aiRow, ...(warn ? [warn] : []), note, h('div', { class: 'row center' }, quick, start));
  };
  draw();
}
