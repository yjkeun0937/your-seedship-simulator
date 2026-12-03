// 새로 하기(0.3.1): 항성계 → 개척선·출발 → 도착 운 → 진행 방식·AI 순서로 정하고 이야기를 시작한다.
// 위쪽의 '출발 여건 등급'은 고를 때마다 다시 계산한다(숫자 난이도가 아니라 말의 단계와 지표 막대로).
// 직접 배치와 유효성 검사는 0.6 이후.

import { isReady, loadAi, modelNameOf, modelOf, planOf, PROVIDERS, type AiConfig } from '../ai/config';
import { loadSettings, SEGMENT_YEAR_STEPS } from '../core/settings';
import type { PlayRecord } from '../core/types';
import { generateSystem, keironSystem, randomSeed, type GenOptions, type StarType, type SystemSpec } from '../engine/starsystem';
import { buildRecord, defaultConfig, ERAS, gradeOf, LUCK_LEVELS, MULT_LABEL, MULT_STEPS, shipOf, type EraYear, type MultKey, type StartConfig } from '../engine/conditions';
import { log } from '../core/log';
import { openAiSettings } from './aiSettingsView';
import { fmtKo, h, s } from './dom';
import { openModal } from './modal';
import { starColor } from './icons';

type SysMode = 'keiron' | 'random' | 'hidden';

/** 같은 창을 다시 열면 마지막 선택을 잇는다 */
let last: { mode: SysMode; seeds: number[]; idx: number; gen: GenOptions; cfg: StartConfig } | null = null;

export function openNewGame(onStart: (rec: PlayRecord, cfg: AiConfig) => void): void {
  const st = loadSettings();
  const m = openModal('새로 하기', { wide: true });
  const local = {
    optionCount: st.optionCount,
    min: st.segmentMinYears,
    max: st.segmentMaxYears,
    autoDecide: st.autoDecide,
    pregenerate: st.pregenerate,
  };
  const sel = last ?? { mode: 'keiron' as SysMode, seeds: [randomSeed()], idx: 0, gen: { starType: 'any', habitable: 'any' } as GenOptions, cfg: defaultConfig() };
  last = sel;
  let specCache: { key: string; spec: SystemSpec } | null = null;
  const spec = (): SystemSpec => {
    const key = sel.mode === 'keiron' ? 'keiron' : `${sel.seeds[sel.idx]}|${sel.gen.starType}|${sel.gen.habitable}`;
    if (specCache?.key !== key) specCache = { key, spec: sel.mode === 'keiron' ? keironSystem() : generateSystem(sel.seeds[sel.idx], sel.gen) };
    return specCache.spec;
  };

  const chip = <T extends string | number>(cur: T, value: T, label: string, pick: (v: T) => void, title?: string) => {
    const b = h('button', { class: 'chip', 'aria-pressed': String(cur === value), ...(title ? { title } : {}) }, label);
    b.addEventListener('click', () => {
      pick(value);
      draw();
    });
    return b;
  };
  const radio = <T extends string>(name: string, value: T, cur: T, label: string, pick: (v: T) => void) => {
    const input = h('input', { type: 'radio', name, value, checked: value === cur });
    input.addEventListener('change', () => {
      pick(value);
      draw();
    });
    return h('label', { class: 'radio' }, input, label);
  };
  const yearSel = (v: number, pick: (y: number) => void) => {
    const el = h('select', {});
    for (const y of SEGMENT_YEAR_STEPS) el.append(h('option', { value: String(y), selected: y === v }, `${y}년`));
    el.addEventListener('change', () => {
      pick(Number(el.value));
      if (local.min > local.max) [local.min, local.max] = [local.max, local.min];
      draw();
    });
    return el;
  };

  function draw(): void {
    const scroll = m.body.scrollTop;
    m.body.replaceChildren();
    const sp = spec();
    const cfg = sel.cfg;
    const hidden = sel.mode === 'hidden';
    const grade = gradeOf(sp, cfg, hidden);
    const ship = shipOf(sp, cfg);
    const era = ERAS[cfg.era];

    // ------------------------------------------------ 출발 여건 등급
    const bars = h('div', { class: 'grade-bars' });
    for (const b of grade.bars) {
      bars.append(h('div', { class: 'grade-bar' },
        h('span', { class: 'gb-label' }, b.label),
        h('span', { class: 'gb-track' }, b.hidden ? h('i', { class: 'unknown', style: 'width:100%' }) : h('i', { style: `width:${Math.round(b.value * 100)}%` })),
        h('span', { class: 'gb-val' }, b.hidden ? '?' : '')));
    }
    m.body.append(h('section', { class: 'grade-box' },
      h('div', { class: 'grade-head' }, h('small', {}, '출발 여건'), h('b', { class: `grade-name g${grade.index}` }, grade.name), h('span', { class: 'muted small' }, grade.desc)),
      bars,
      hidden ? h('p', { class: 'muted small' }, '비공개 항성계: 항성계 지표는 도착해서 드러난다. 등급은 실제 항성계로 계산한다.') : null));

    // ------------------------------------------------ ① 항성계
    const sysSec = h('section', { class: 'settings-section' }, h('h3', {}, '① 항성계'));
    sysSec.append(h('div', { class: 'chips' },
      chip(sel.mode, 'keiron', '케이론(연대기 1)', (v) => (sel.mode = v)),
      chip(sel.mode, 'random', '무작위', (v) => (sel.mode = v)),
      chip(sel.mode, 'hidden', '비공개 무작위', (v) => (sel.mode = v), '어떤 항성계인지 알려 주지 않고 시작한다. 도착 점검 보고서에서 처음 드러난다')));
    if (sel.mode !== 'keiron') {
      const starSel = h('select', {});
      for (const [v, l] of [['any', '아무 별'], ['F', 'F형(밝고 뜨거움)'], ['G', 'G형(태양형)'], ['K', 'K형(주황)'], ['M', 'M형(붉은 왜성)']]) starSel.append(h('option', { value: v, selected: sel.gen.starType === v }, l));
      starSel.addEventListener('change', () => {
        sel.gen.starType = starSel.value as StarType | 'any';
        draw();
      });
      const habSel = h('select', {});
      for (const [v, l] of [['any', '상관없음'], ['yes', '있어야 한다'], ['no', '없어야 한다']]) habSel.append(h('option', { value: v, selected: sel.gen.habitable === v }, l));
      habSel.addEventListener('change', () => {
        sel.gen.habitable = habSel.value as GenOptions['habitable'];
        draw();
      });
      const again = h('button', { class: 'btn' }, '다시 만들기');
      again.addEventListener('click', () => {
        sel.seeds = [...sel.seeds.slice(0, sel.idx + 1), randomSeed()].slice(-30);
        sel.idx = sel.seeds.length - 1;
        draw();
      });
      const prev = h('button', { class: 'btn', disabled: sel.idx <= 0 }, '이전 결과');
      prev.addEventListener('click', () => {
        sel.idx = Math.max(0, sel.idx - 1);
        draw();
      });
      const next = h('button', { class: 'btn', disabled: sel.idx >= sel.seeds.length - 1 }, '다음 결과');
      next.addEventListener('click', () => {
        sel.idx = Math.min(sel.seeds.length - 1, sel.idx + 1);
        draw();
      });
      sysSec.append(h('div', { class: 'field' },
        h('span', { class: 'field-label' }, '조건'), '별 ', starSel, ' 거주 영역 행성 ', habSel),
        h('div', { class: 'row gap' }, again, prev, next, h('span', { class: 'muted small' }, `${sel.idx + 1}/${sel.seeds.length}번째 결과`)));
    }
    if (hidden) {
      sysSec.append(h('p', { class: 'sys-hidden' }, '★ ? · 이 항성계는 비공개다. 개척민과 같이, 도착해서 처음 본다.'));
    } else {
      sysSec.append(systemView(sp));
    }
    m.body.append(sysSec);

    // ------------------------------------------------ ② 개척선과 출발
    const shipSec = h('section', { class: 'settings-section' }, h('h3', {}, '② 개척선과 출발'));
    shipSec.append(h('div', { class: 'field' }, h('span', { class: 'field-label' }, '출발 연도'),
      ...([2050, 2070, 2090] as EraYear[]).map((y) => chip(cfg.era, y, `${y} · ${ERAS[y].drama}`, (v) => (cfg.era = v), ERAS[y].name))));
    shipSec.append(h('div', { class: 'field' }, h('span', { class: 'field-label' }, '출발 상황'),
      chip(cfg.situation === 'normal' ? 'n' : `e${cfg.prepYears}`, 'n', '정상 계획 출발', () => (cfg.situation = 'normal')),
      ...([1, 3, 5] as const).map((p) => chip(cfg.situation === 'normal' ? 'n' : `e${cfg.prepYears}`, `e${p}`, `긴급 도피(준비 ${p}년)`, () => {
        cfg.situation = 'emergency';
        cfg.prepYears = p;
      }))));
    // 항해
    const voyage = h('div', { class: 'field' }, h('span', { class: 'field-label' }, '항해'));
    if (sp.distanceLy) {
      voyage.append(h('span', {}, hidden ? `거리 ? ÷ 순항 ${Math.round(era.cruiseC * 100)}% c` : `거리 ${sp.distanceLy}광년 ÷ 순항 ${Math.round(era.cruiseC * 100)}% c = `, h('b', {}, hidden ? '?' : `${ship.voyageYears}년`)));
    } else {
      const vin = h('input', { type: 'number', min: '50', max: '200', step: '10', value: String(cfg.voyageYears), class: 'num-input' });
      vin.addEventListener('change', () => {
        cfg.voyageYears = Math.max(50, Math.min(200, Number(vin.value) || 120));
        draw();
      });
      voyage.append(vin, h('span', {}, `년 × 순항 ${Math.round(era.cruiseC * 100)}% c = 거리 `, h('b', {}, `${ship.distanceLy}광년`)));
    }
    voyage.append(h('span', { class: 'muted small' }, ` · 도착 AD ${Math.floor(cfg.era + ship.voyageYears)}년쯤 · 동면 생존율 약 ${Math.round(ship.dormSurvival * 100)}%`));
    shipSec.append(voyage);
    const nameIn = h('input', { type: 'text', value: cfg.shipName, maxlength: '12', class: 'text-input' });
    nameIn.addEventListener('change', () => (cfg.shipName = nameIn.value.trim() || '씨앗호'));
    shipSec.append(h('div', { class: 'field' }, h('span', { class: 'field-label' }, '개척선 이름'), nameIn));
    // 개척선 항목(출발 연도 기본값의 0.5~2배)
    const val: Record<MultKey, string> = {
      colonists: `${fmtKo(ship.colonists)}명`,
      embryos: `${fmtKo(ship.embryos)}개`,
      wombs: `${ship.wombs}기`,
      printers: `${ship.printers}기`,
      drones: `${fmtKo(ship.drones)}기`,
      cargo: `${fmtKo(ship.cargoT)} t`,
      power: `${era.reactor.kind} ${Math.round(ship.powerMWe * 10) / 10} MWe × ${era.reactor.n}`,
    };
    const tbl = h('div', { class: 'mult-grid' });
    for (const k of Object.keys(MULT_LABEL) as MultKey[]) {
      const ms = h('select', {});
      for (const x of MULT_STEPS) ms.append(h('option', { value: String(x), selected: cfg.mult[k] === x }, x === 1 ? '기본' : `×${x}`));
      ms.addEventListener('change', () => {
        cfg.mult[k] = Number(ms.value);
        draw();
      });
      tbl.append(h('span', { class: 'mg-label' }, MULT_LABEL[k]), ms, h('span', { class: 'mg-val' }, val[k]));
    }
    const stockSel = h('select', {});
    for (const mo of [6, 12, 24, 36, 60]) stockSel.append(h('option', { value: String(mo), selected: cfg.foodStockMonths === mo }, `${mo}개월분`));
    stockSel.addEventListener('change', () => {
      cfg.foodStockMonths = Number(stockSel.value);
      draw();
    });
    const facSel = h('select', {});
    for (const x of MULT_STEPS) facSel.append(h('option', { value: String(x), selected: cfg.foodFac === x }, x === 1 ? '기본' : `×${x}`));
    facSel.addEventListener('change', () => {
      cfg.foodFac = Number(facSel.value);
      draw();
    });
    tbl.append(h('span', { class: 'mg-label' }, '비축 식량'), stockSel, h('span', { class: 'mg-val' }, `동면인 전원 기준 ${fmtKo(Math.round(ship.colonists * 0.45 * cfg.foodStockMonths / 12))} t`));
    tbl.append(h('span', { class: 'mg-label' }, '식량 시설'), facSel, h('span', { class: 'mg-val' }, `수경 농장 약 ${ship.foodFacPeople}명분`));
    shipSec.append(tbl);
    shipSec.append(h('p', { class: 'muted small era-note' },
      `${era.name}: ${era.ai} · ${era.printerNote} · 드론 ${era.droneNote} · ${era.wombNote} · ${era.refreeze} · 평균 수명 ${era.lifeExpectancy}세 · 처음 깨우는 인원 약 ${ship.lifeSupport}명 · 산업 배가 시간 ${ship.growthF === 1 ? '기준값(연대기)' : `기준의 ${ship.growthF.toFixed(2)}배(${ship.growthF < 1 ? '빠름' : '느림'})`}`));
    if (cfg.situation === 'emergency') shipSec.append(h('p', { class: 'note' }, `긴급 도피 출발: 최신 기술을 모두 실었지만 시험 비행이 없고, 배아·화물이 모자라며, 숨은 결함이 도착 뒤 차례로 드러날 수 있다. 대신 처음의 결속이 강하다.`));
    m.body.append(shipSec);

    // ------------------------------------------------ ③ 도착 운
    const luckSec = h('section', { class: 'settings-section' }, h('h3', {}, '③ 도착 운'));
    luckSec.append(h('div', { class: 'chips' }, ...LUCK_LEVELS.map((l) => chip(cfg.luck, l, l, (v) => (cfg.luck = v))), chip(cfg.luck, 'random', '무작위', (v) => (cfg.luck = v))),
      h('p', { class: 'muted small' }, '도착 운의 단계에 맞게 행운·불행 카드가 자동으로 정해진다(동면 실패, 설비 손상, AI 자기 개선, 자원이 관측보다 좋음 등). 카드는 첫 장면의 도착 점검 보고서에서 드러나고, 일부는 몇 해 뒤에야 드러난다.'));
    m.body.append(luckSec);

    // ------------------------------------------------ ④ AI와 진행 방식
    const ai = loadAi();
    const ready = isReady(ai);
    const plan = planOf(ai);
    const pre = local.pregenerate === 'plan' ? plan.pregenerateDefault : local.pregenerate === 'on';
    m.body.append(
      h('section', { class: 'settings-section' },
        h('h3', {}, '④ AI'),
        h('p', {}, `${PROVIDERS[ai.provider].name} · ${plan.label} — `, h('b', {}, modelNameOf(ai)), ' 모델이 사용됩니다.'),
        !ready ? h('p', { class: 'note' }, '키가 없다. AI 설정에서 키를 넣거나 모의 AI를 고른다.') : null,
        h('button', { class: 'btn', onclick: () => openAiSettings({ onClose: () => draw() }) }, 'AI 설정')),
      h('section', { class: 'settings-section' },
        h('h3', {}, '진행 방식 (이번 판에 고정)'),
        h('div', { class: 'field' }, h('span', { class: 'field-label' }, '선택지 수'),
          radio('ng-opt', '2', local.optionCount, '항상 2개', (v) => (local.optionCount = v)),
          radio('ng-opt', '2-3', local.optionCount, '2~3개', (v) => (local.optionCount = v))),
        h('div', { class: 'field' }, h('span', { class: 'field-label' }, '구간 길이'),
          yearSel(local.min, (v) => (local.min = v)), ' ~ ', yearSel(local.max, (v) => (local.max = v))),
        h('div', { class: 'field' }, h('span', { class: 'field-label' }, '자동 결정'),
          radio('ng-auto', 'prob', local.autoDecide, '확률 결정', (v) => (local.autoDecide = v)),
          radio('ng-auto', 'ai', local.autoDecide, 'AI 추천', (v) => (local.autoDecide = v))),
        h('div', { class: 'field' }, h('span', { class: 'field-label' }, '미리 생성'),
          radio('ng-pre', 'plan', local.pregenerate, `플랜 기본값(${plan.pregenerateDefault ? '켬' : '끔'})`, (v) => (local.pregenerate = v)),
          radio('ng-pre', 'on', local.pregenerate, '켬', (v) => (local.pregenerate = v)),
          radio('ng-pre', 'off', local.pregenerate, '끔', (v) => (local.pregenerate = v))),
        h('p', { class: 'muted small' }, pre
          ? '선택지가 나오면 선택안마다 다음 구간을 미리 만든다. 기다림이 줄지만 호출이 선택안 수만큼 는다.'
          : '선택한 뒤에 다음 구간을 만든다. 구간마다 AI 응답을 기다리지만 호출이 가장 적다.')),
    );
    const start = h('button', { class: 'btn primary big-ish', disabled: !ready }, '이야기 시작');
    start.addEventListener('click', () => {
      const id = `g-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.random().toString(36).slice(2, 7)}`;
      const rec = buildRecord(sp, structuredClone(cfg), {
        id,
        optionCount: local.optionCount,
        segmentYears: [local.min, local.max],
        autoDecide: local.autoDecide,
        pregenerate: pre,
        ai: { provider: ai.provider, plan: ai.plan, model: modelOf(ai) },
        hidden,
      });
      log.info('app', '시작 조건', { game: id, system: sp.id, hidden, grade: rec.start.grade, D: rec.world?.conditions.D, luck: rec.start.arrivalLuck, cards: rec.world?.arrivalCards.map((c) => `${c.card}${c.revealed === false ? '(지연)' : ''}`), config: cfg });
      m.close();
      onStart(rec, ai);
    });
    m.body.append(h('div', { class: 'row gap end' }, h('button', { class: 'btn', onclick: () => m.close() }, '취소'), start));
    m.body.scrollTop = scroll;
  }
  draw();
}

/** 항성계 미리보기: 로그 거리 그림 + 천체 표 */
function systemView(sp: SystemSpec): HTMLElement {
  const W = 900;
  const H = 120;
  const line = sp.bodies.filter((b) => b.kind !== '위성');
  const au = (b: (typeof line)[number]) => (b.orbitRangeAU ? Math.sqrt(b.orbitRangeAU[0] * b.orbitRangeAU[1]) : (b.orbitAU ?? 1));
  const minA = Math.min(...line.map(au)) * 0.6;
  const maxA = Math.max(...line.map(au)) * 1.4;
  const x = (a: number) => 70 + ((Math.log(a) - Math.log(minA)) / (Math.log(maxA) - Math.log(minA))) * (W - 100);
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'sys-svg' });
  const hz = Math.sqrt(sp.star.lumSun);
  svg.append(
    s('rect', { x: x(hz * 0.85), y: 10, width: Math.max(4, x(hz * 1.35) - x(hz * 0.85)), height: H - 34, class: 'hz-band' }),
    s('text', { x: x(hz), y: 22, class: 'sys-note', 'text-anchor': 'middle' }, '거주 가능 영역'),
    s('line', { x1: 30, x2: W - 10, y1: 56, y2: 56, class: 'sys-axis' }),
    s('circle', { cx: 28, cy: 56, r: 16, fill: starColor(sp.star.type) }),
    s('text', { x: 28, y: 96, class: 'sys-label', 'text-anchor': 'middle' }, sp.star.name),
  );
  for (const b of line) {
    const cx = x(au(b));
    if (b.kind === '소행성대') {
      const [a0, a1] = b.orbitRangeAU!;
      svg.append(s('line', { x1: x(a0), x2: x(a1), y1: 56, y2: 56, class: 'sys-belt' }));
    } else {
      const r = b.kind === '가스 행성' ? 9 : b.kind === '얼음 행성' ? 7 : 4 + Math.min(3, (Number(sp.phys[b.id]?.gravity_g ?? 1)) * 2.5);
      const cls = b.habitable ? 'p-ocean' : b.kind === '가스 행성' ? 'p-gas' : b.kind === '얼음 행성' ? 'p-ice' : 'p-rock';
      svg.append(s('circle', { cx, cy: 56, r, class: `${cls}${b.id === sp.home ? ' p-home' : ''}` }));
      sp.bodies.filter((mn) => mn.parent === b.id).forEach((mn, i) => svg.append(s('circle', { cx: cx + (i - 0.5) * 7, cy: 56 + r + 7, r: 2.2, class: 'p-moon' }, s('title', {}, mn.name))));
    }
    svg.append(s('text', { x: cx, y: 96, class: `sys-label${b.id === sp.home ? ' home' : ''}`, 'text-anchor': 'middle' }, b.name));
    svg.append(s('text', { x: cx, y: 110, class: 'sys-note', 'text-anchor': 'middle' }, `${Math.round(au(b) * 100) / 100} AU`));
  }
  const rows = sp.bodies.map((b) => {
    const ph = sp.phys[b.id] ?? {};
    const facts = [
      ph.class && ph.class !== '거대 행성' ? ph.class : '',
      ph.gravity_g ? `${ph.gravity_g}G` : '',
      ph.dv_surface_orbit_kms ? `궤도까지 Δv ${ph.dv_surface_orbit_kms} km/s` : '',
      ph.arable_km2 ? `농경 가능 ${fmtKo(ph.arable_km2)} km²` : '',
      (ph.resources ?? []).join('·'),
    ].filter(Boolean).join(' · ');
    return h('tr', { class: b.id === sp.home ? 'home' : '' },
      h('td', {}, `${b.kind === '위성' ? '└ ' : ''}${b.name}${b.id === sp.home ? ' ★' : ''}`),
      h('td', {}, b.typeLabel),
      h('td', { class: 'muted' }, facts));
  });
  return h('div', { class: 'sys-view' },
    h('p', {}, h('b', {}, `${sp.star.name}`), ` · ${sp.star.type} · 질량 ${sp.star.massSun} M☉ · 광도 ${sp.star.lumSun} L☉ — `, h('span', { class: 'muted' }, sp.star.desc)),
    svg,
    h('table', { class: 'body-table' }, ...rows),
    h('p', { class: 'muted small' }, '★ 첫 거주지 후보. 실제 첫 거주지는 이야기 속에서 정해질 수도 있다.'));
}
