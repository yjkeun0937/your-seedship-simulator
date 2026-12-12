// 항성계 직접 설정 창(v0.16.3): 새 이야기 창에서 만든 항성계(케이론·무작위)를 별개의 창에서 천체 단위로 고친다.
// 별·천체를 고치고, 지우고, 더하고, 자원·대기·큰 소행성 같은 세부사항을 넣는다. 계산은 sim/starEdit.ts가 한다.

import {
  ASTEROID_KINDS, CLASSES, FLARES, NEW_KINDS, STAR_TYPES,
  addBody, arableOf, asteroidDesc, asteroidInfo, cloneSpec, describeRocky, finalizeSpec, hasAtmoClass, isGiant, removeBody, rederive,
  rederiveAll, setStarType, validateSpec, type AsteroidKind, type NewKind,
} from '../sim/starEdit';
import type { Body, PlanetClass, StarType, SystemSpec } from '../sim/starsystem';
import { clear, h } from './dom';
import { openModal } from './modal';
import { systemView } from './systemView';

type Sel = { kind: 'star' } | { kind: 'body'; id: string };

/** 창을 연다. 적용하면 onApply에 마무리된 항성계(복사본)를 넘긴다 */
export function openStarEdit(initial: SystemSpec, onApply: (spec: SystemSpec) => void): void {
  const original = cloneSpec(initial);
  let spec = cloneSpec(initial);
  let sel: Sel = { kind: 'star' };
  let addKind: NewKind = 'rocky';
  let addMsg = '';
  const m = openModal('항성계 직접 설정', { wide: true });
  const root = h('div', { class: 'star-edit' });
  m.body.append(root);

  const body = (id: string) => spec.bodies.find((b) => b.id === id);
  const num = (v: number | undefined, d = 3) => (v === undefined || Number.isNaN(v) ? '' : String(Math.round(v * 10 ** d) / 10 ** d));

  // ---- 입력칸 도우미: 값이 확정(change)되면 set을 부르고 다시 그린다
  function numInput(label: string, v: number | undefined, set: (x: number) => void, o: { step?: number; min?: number; max?: number; hint?: string; auto?: boolean } = {}): HTMLElement {
    const inp = h('input', { type: 'number', value: num(v, 4), step: o.step ?? 'any', ...(o.min !== undefined ? { min: o.min } : {}), ...(o.max !== undefined ? { max: o.max } : {}), class: 'text-input narrow' });
    inp.addEventListener('change', () => {
      const x = Number(inp.value);
      if (inp.value === '' || Number.isNaN(x)) return draw();
      set(x);
      draw();
    });
    return h('div', { class: 'field' }, h('span', { class: 'field-label' }, label), inp, o.auto ? h('span', { class: 'muted small' }, '(자동 계산, 고칠 수 있다)') : null, o.hint ? h('span', { class: 'muted small' }, o.hint) : null);
  }
  function textInput(label: string, v: string, set: (x: string) => void, o: { wide?: boolean; hint?: string; max?: number } = {}): HTMLElement {
    const inp = h('input', { type: 'text', value: v, maxlength: o.max ?? 40, class: `text-input${o.wide ? ' wide' : ''}` });
    inp.addEventListener('change', () => {
      set(inp.value.trim());
      draw();
    });
    return h('div', { class: 'field' }, h('span', { class: 'field-label' }, label), inp, o.hint ? h('span', { class: 'muted small' }, o.hint) : null);
  }
  function area(label: string, v: string, set: (x: string) => void): HTMLElement {
    const t = h('textarea', { rows: 2, class: 'text-input area' });
    t.value = v;
    t.addEventListener('change', () => {
      set(t.value.trim());
      draw();
    });
    return h('div', { class: 'field top' }, h('span', { class: 'field-label' }, label), t);
  }
  function select<T extends string>(label: string, v: T, opts: readonly (readonly [T, string])[], set: (x: T) => void, hint?: string): HTMLElement {
    const sl = h('select', {});
    for (const [val, l] of opts) sl.append(h('option', { value: val, selected: val === v }, l));
    sl.addEventListener('change', () => {
      set(sl.value as T);
      draw();
    });
    return h('div', { class: 'field' }, h('span', { class: 'field-label' }, label), sl, hint ? h('span', { class: 'muted small' }, hint) : null);
  }
  const btn = (label: string, fn: () => void, o: { title?: string; disabled?: boolean; cls?: string } = {}) => {
    const b = h('button', { class: `btn small ${o.cls ?? ''}`, type: 'button', ...(o.title ? { title: o.title } : {}), ...(o.disabled ? { disabled: true } : {}) }, label);
    b.addEventListener('click', fn);
    return b;
  };
  const resourcesField = (id: string): HTMLElement =>
    textInput('자원', (spec.phys[id]?.resources ?? []).join(', '), (x) => {
      (spec.phys[id] ??= {}).resources = x.split(/[,，]/).map((t) => t.trim()).filter(Boolean);
    }, { wide: true, max: 120, hint: '쉼표로 나눈다. 새 자원 이름도 넣을 수 있다' });

  // ---- 별 편집
  function starForm(): HTMLElement {
    const st = spec.star;
    const letter = (st.type.charAt(0) as StarType) || 'G';
    const sub = Number(/^[A-Z](\d)/.exec(st.type)?.[1] ?? 2);
    return h('div', { class: 'se-form' },
      h('h3', {}, '별'),
      textInput('이름', st.name, (x) => (st.name = x)),
      select('종류', letter, STAR_TYPES.map((t) => [t, `${t}형`] as const), (x) => setStarType(spec, x, sub, st.massSun), '바꾸면 광도와 모든 천체의 별빛·폐열이 다시 계산된다'),
      numInput('세부 등급(0~9)', sub, (x) => setStarType(spec, letter, x, st.massSun), { step: 1, min: 0, max: 9 }),
      numInput('질량(M☉)', st.massSun, (x) => setStarType(spec, letter, sub, x), { step: 0.01, min: 0.1, max: 2.5, auto: false, hint: '0.1~2.5. 바꾸면 광도가 종류·질량에서 다시 계산된다' }),
      numInput('광도(L☉)', st.lumSun, (x) => {
        st.lumSun = x;
        rederiveAll(spec);
      }, { step: 0.001, min: 0.001, max: 20, hint: '직접 고치면 거주 가능 영역과 별빛이 따라 바뀐다' }),
      select('플레어 활동', st.flare, FLARES.map((f) => [f, f] as const), (x) => (st.flare = x), '위험 사건(항성 플레어)의 세기에 쓰인다'),
      numInput('금속 함량', st.metal, (x) => (st.metal = x), { step: 0.05, min: 0.3, max: 1.6, hint: '0.3~1.6. 0.6 미만이면 희소 원소·핵원료가 줄고, 1.3 넘으면 늘어난다' }),
      numInput('거리(광년)', spec.distanceLy, (x) => (spec.distanceLy = x), { step: 0.1, min: 1, max: 100, hint: spec.distanceLy ? '항해 기간과 도착 연도에 쓰인다' : '비워 두면 기준 10광년. 입력하면 정해진다' }),
      area('설명', st.desc, (x) => (st.desc = x)),
    );
  }

  // ---- 천체 편집
  function bodyForm(b: Body): HTMLElement {
    const ph = (spec.phys[b.id] ??= {});
    const frm = h('div', { class: 'se-form' }, h('h3', {}, `${b.name} — ${b.kind}${b.parent ? `(${body(b.parent)?.name ?? '?'}의 위성)` : ''}`));
    frm.append(textInput('이름', b.name, (x) => (b.name = x)));
    frm.append(textInput('유형 이름', b.typeLabel, (x) => (b.typeLabel = x), { hint: '화면에 보이는 종류 설명(예: 사막형 행성)' }));
    // 궤도
    if (b.kind === '소행성대') {
      const r = b.orbitRangeAU ?? [2, 3];
      frm.append(numInput('안쪽 궤도(AU)', r[0], (x) => (b.orbitRangeAU = [x, r[1]]), { step: 0.01, min: 0.02 }));
      frm.append(numInput('바깥쪽 궤도(AU)', r[1], (x) => (b.orbitRangeAU = [r[0], x]), { step: 0.01, min: 0.03 }));
    } else if (!b.parent) {
      frm.append(numInput('궤도(AU)', b.orbitAU, (x) => {
        b.orbitAU = x;
        for (const o of spec.bodies) if (o.id === b.id || o.parent === b.id) rederive(spec, o.id);
      }, { step: 0.01, min: 0.02, max: 200, hint: '바꾸면 별빛·폐열이 다시 계산된다' }));
    } else {
      const parents = spec.bodies.filter((p) => !p.parent && p.kind !== '소행성대');
      frm.append(select('모천체', b.parent, parents.map((p) => [p.id, p.name] as const), (x) => {
        b.parent = x;
        rederive(spec, b.id);
      }));
    }
    // 물리
    if (b.kind === '행성' || b.kind === '위성') {
      frm.append(numInput('중력(G)', ph.gravity_g, (x) => {
        ph.gravity_g = x;
        rederive(spec, b.id);
        if (hasAtmoClass(ph.class) && spec.env[b.id]) b.desc = b.desc || describeRocky(spec, b.id);
      }, { step: 0.01, min: 0.01, max: 3, hint: '0.01~3. 바꾸면 궤도까지 Δv가 다시 계산된다' }));
      if (b.kind === '행성') {
        frm.append(select('등급', (ph.class ?? '대기 없음') as PlanetClass, CLASSES.map((c) => [c, c] as const), (x) => {
          ph.class = x;
          if (hasAtmoClass(x)) {
            spec.env[b.id] ??= { pressure_bar: 1, n2_pct: 78, co2_pct: 4, o2_pct: 0, temp_c: 15, ocean_pct: 50, ozone: '없음', life: '없음' };
          } else {
            delete spec.env[b.id];
            delete ph.arable_km2;
            b.habitable = false;
          }
          rederive(spec, b.id);
        }, '마스크=호흡만 불가 · 압력복=압력복 필요 · 공격적=독성·고온 · 대기 없음=진공'));
        if (hasAtmoClass(ph.class)) frm.append(h('div', { class: 'field' }, h('span', { class: 'field-label' }, '거주 가능 표시'), (() => {
          const c = h('input', { type: 'checkbox', checked: !!b.habitable });
          c.addEventListener('change', () => {
            b.habitable = c.checked;
            draw();
          });
          return h('label', { class: 'check' }, c, '거주 가능한 천체로 표시(미리보기·무작위 첫 거주지 후보)');
        })()));
      }
      frm.append(resourcesField(b.id));
      frm.append(numInput('별빛(지구 = 1)', ph.flux_earth, (x) => (ph.flux_earth = x), { step: 0.01, auto: true }));
      frm.append(numInput('궤도까지 Δv(km/s)', ph.dv_surface_orbit_kms, (x) => (ph.dv_surface_orbit_kms = x), { step: 0.1, min: 0.05, auto: true, hint: '올림 비용(수송비)에 쓰인다' }));
      frm.append(numInput('폐열 상한(W)', ph.heat_cap_W, (x) => (ph.heat_cap_W = x), { auto: true }));
      if (b.kind === '행성' && hasAtmoClass(ph.class)) {
        const e = (spec.env[b.id] ??= {});
        const setE = (k: string) => (x: number) => {
          e[k] = x;
          ph.arable_km2 = arableOf(spec, b.id);
        };
        frm.append(h('h4', {}, '대기와 바다'));
        frm.append(numInput('대기압(bar)', Number(e.pressure_bar), setE('pressure_bar'), { step: 0.05, min: 0.01, max: 100 }));
        frm.append(numInput('질소(%)', Number(e.n2_pct), setE('n2_pct'), { step: 1, min: 0, max: 100 }));
        frm.append(numInput('이산화탄소(%)', Number(e.co2_pct), setE('co2_pct'), { step: 0.5, min: 0, max: 100 }));
        frm.append(numInput('산소(%)', Number(e.o2_pct), setE('o2_pct'), { step: 0.1, min: 0, max: 100 }));
        frm.append(numInput('평균 기온(°C)', Number(e.temp_c), setE('temp_c'), { step: 1, min: -200, max: 500 }));
        frm.append(numInput('바다(%)', Number(e.ocean_pct), setE('ocean_pct'), { step: 1, min: 0, max: 100, hint: '바다가 80% 이상이면 바다 행성, 40% 미만이면 사막형 지표로 계산된다' }));
        frm.append(select('오존층', String(e.ozone ?? '없음'), [['없음', '없음'], ['얇음', '얇음'], ['두꺼움', '두꺼움']] as const, (x) => (e.ozone = x)));
        frm.append(select('생명', String(e.life ?? '없음'), [['없음', '없음'], ['미생물 매트', '미생물 매트']] as const, (x) => (e.life = x), '미생물이 있으면 전염병 위험이 따른다'));
        frm.append(numInput('농경 가능 면적(km²)', ph.arable_km2, (x) => (ph.arable_km2 = x), { auto: true }));
        frm.append(h('div', { class: 'field' }, btn('설명 문장 다시 만들기', () => {
          b.desc = describeRocky(spec, b.id);
          draw();
        })));
      }
    } else if (isGiant(b)) {
      frm.append(resourcesField(b.id));
    } else {
      // 소행성대
      frm.append(resourcesField(b.id));
      frm.append(h('h4', {}, '큰 소행성(기지가 들어설 수 있는 이름 있는 작은 천체)'));
      for (const f of b.features ?? []) {
        const info = asteroidInfo(f.desc);
        const row = h('div', { class: 'field se-feature' });
        const nameIn = h('input', { type: 'text', value: f.name, maxlength: '12', class: 'text-input narrow' });
        nameIn.addEventListener('change', () => {
          f.name = nameIn.value.trim();
          draw();
        });
        const kindSel = h('select', {});
        for (const k of ASTEROID_KINDS) kindSel.append(h('option', { value: k, selected: k === info.kind }, k));
        kindSel.addEventListener('change', () => {
          f.desc = asteroidDesc(kindSel.value as AsteroidKind, info.size);
          draw();
        });
        const sizeIn = h('input', { type: 'number', value: String(info.size), min: '3', max: '500', step: '1', class: 'text-input narrow' });
        sizeIn.addEventListener('change', () => {
          f.desc = asteroidDesc(info.kind, Math.max(3, Math.min(500, Number(sizeIn.value) || info.size)));
          draw();
        });
        row.append(nameIn, kindSel, sizeIn, h('span', { class: 'muted small' }, 'km'), btn('지우기', () => {
          b.features = (b.features ?? []).filter((x) => x.id !== f.id);
          draw();
        }));
        frm.append(row);
      }
      frm.append(h('div', { class: 'field' }, btn('큰 소행성 더하기', () => {
        const r = addBody(spec, 'asteroid', b.id);
        if ('error' in r) addMsg = r.error;
        draw();
      })));
    }
    frm.append(area('설명', b.desc, (x) => (b.desc = x)));
    frm.append(textInput('메모(세부사항)', ph.note ?? '', (x) => {
      if (x) ph.note = x;
      else delete ph.note;
    }, { wide: true, max: 80, hint: '화면에 보이는 짧은 특징(예: 햇빛이 새터의 7배)' }));
    // 첫 거주지·지우기
    const canHome = (b.kind === '행성' || b.kind === '위성');
    const tail = h('div', { class: 'field' });
    if (canHome) tail.append(btn(spec.home === b.id ? '★ 첫 거주지' : '첫 거주지로 정하기', () => {
      spec.home = b.id;
      draw();
    }, { disabled: spec.home === b.id, cls: spec.home === b.id ? '' : 'primary' }));
    tail.append(btn('이 천체 지우기', () => {
      const kids = spec.bodies.filter((x) => x.parent === b.id).length;
      if (kids && !window.confirm(`${b.name}와 딸린 위성 ${kids}개를 함께 지운다. 계속할까?`)) return;
      removeBody(spec, b.id);
      sel = { kind: 'star' };
      draw();
    }, { cls: 'danger' }));
    frm.append(tail);
    return frm;
  }

  // ---- 목록
  function listBox(): HTMLElement {
    const box = h('div', { class: 'se-list' });
    const row = (label: string, s: Sel, depth = 0, mark = '') => {
      const on = sel.kind === s.kind && (s.kind === 'star' || (sel.kind === 'body' && sel.id === s.id));
      const r = h('button', { class: `se-row${on ? ' on' : ''}`, type: 'button', style: `padding-left:${8 + depth * 16}px` }, `${depth ? '└ ' : ''}${label}${mark}`);
      r.addEventListener('click', () => {
        sel = s;
        draw();
      });
      box.append(r);
    };
    row(`${spec.star.name} (별 ${spec.star.type})`, { kind: 'star' });
    const top = spec.bodies.filter((b) => !b.parent).sort((a, b) => (a.orbitAU ?? a.orbitRangeAU?.[0] ?? 0) - (b.orbitAU ?? b.orbitRangeAU?.[0] ?? 0));
    for (const b of top) {
      row(`${b.name} · ${b.typeLabel}`, { kind: 'body', id: b.id }, 0, b.id === spec.home ? ' ★' : '');
      for (const mn of spec.bodies.filter((x) => x.parent === b.id)) row(`${mn.name} · ${mn.typeLabel}`, { kind: 'body', id: mn.id }, 1, mn.id === spec.home ? ' ★' : '');
    }
    // 더하기
    const parents = spec.bodies.filter((b) => !b.parent && b.kind !== '소행성대');
    const belts = spec.bodies.filter((b) => b.kind === '소행성대');
    const kindSel = h('select', {});
    for (const k of NEW_KINDS) kindSel.append(h('option', { value: k.kind, selected: k.kind === addKind }, k.label));
    kindSel.addEventListener('change', () => {
      addKind = kindSel.value as NewKind;
      addMsg = '';
      draw();
    });
    const need = NEW_KINDS.find((k) => k.kind === addKind)?.needs;
    let parentSel: HTMLSelectElement | null = null;
    if (need) {
      parentSel = h('select', {});
      const cands = need === 'belt' ? belts : parents;
      const cur = sel.kind === 'body' ? sel.id : '';
      for (const p of cands) parentSel.append(h('option', { value: p.id, selected: p.id === cur || (sel.kind === 'body' && body(sel.id)?.parent === p.id) }, p.name));
      if (!cands.length) parentSel.disabled = true;
    }
    box.append(h('div', { class: 'se-add' },
      h('div', { class: 'muted small' }, '천체 더하기'),
      h('div', { class: 'field' }, kindSel, parentSel ? h('span', { class: 'muted small' }, need === 'belt' ? '소행성대' : '모천체') : null, parentSel),
      btn('더하기', () => {
        const r = addBody(spec, addKind, parentSel?.value || undefined);
        if ('error' in r) {
          addMsg = r.error;
        } else {
          addMsg = '';
          if (addKind !== 'asteroid') sel = { kind: 'body', id: r.id };
        }
        draw();
      }, { cls: 'primary', disabled: !!need && !parentSel?.value }),
      addMsg ? h('div', { class: 'warn-note small' }, addMsg) : null,
    ));
    return box;
  }

  // ---- 전체
  function draw(): void {
    const sc = root.querySelector('.se-form')?.parentElement?.scrollTop ?? 0;
    const lsc = root.querySelector('.se-list')?.scrollTop ?? 0;
    if (sel.kind === 'body' && !body(sel.id)) sel = { kind: 'star' };
    clear(root);
    const check = validateSpec(spec);
    const main = h('div', { class: 'se-main' }, listBox(), h('div', { class: 'se-pane' }, sel.kind === 'star' ? starForm() : bodyForm(body(sel.id)!)));
    const msgs = h('div', { class: 'se-checks' },
      ...check.errors.map((e) => h('div', { class: 'se-err' }, `✕ ${e}`)),
      ...check.warnings.map((e) => h('div', { class: 'muted small' }, `△ ${e}`)),
      !check.errors.length && !check.warnings.length ? h('div', { class: 'muted small' }, '✓ 시작할 수 있는 항성계다.') : null);
    const applyB = h('button', { class: 'btn primary', type: 'button', ...(check.errors.length ? { disabled: true, title: '오류를 먼저 고쳐야 한다' } : {}) }, '적용');
    applyB.addEventListener('click', () => {
      onApply(finalizeSpec(spec));
      m.close();
    });
    const cancelB = btn('취소', () => m.close());
    const resetB = btn('원래대로', () => {
      if (!window.confirm('이 창에서 고친 것을 모두 버리고 처음 상태로 돌린다. 계속할까?')) return;
      spec = cloneSpec(original);
      sel = { kind: 'star' };
      draw();
    }, { title: '창을 열 때의 항성계로 되돌린다' });
    root.append(
      h('p', { class: 'muted small' }, '지금 항성계에서 시작해 천체를 고치고, 지우고, 더한다. 궤도·중력·별을 바꾸면 별빛·폐열·Δv가 다시 계산되고, 그 뒤에 직접 고친 값은 다음 재계산 전까지 유지된다. 적용하면 이 판은 직접 설정한 항성계로 시작한다.'),
      main,
      msgs,
      h('div', { class: 'row center' }, resetB, cancelB, applyB),
      h('details', { class: 'se-preview', open: true }, h('summary', {}, '미리보기'), systemView(spec)),
    );
    const f = root.querySelector('.se-pane');
    if (f) (f as HTMLElement).scrollTop = sc;
    const l = root.querySelector('.se-list');
    if (l) (l as HTMLElement).scrollTop = lsc;
  }
  draw();
}
