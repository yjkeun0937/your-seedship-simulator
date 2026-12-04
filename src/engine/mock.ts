// 모의 AI: 키 없이 게임 흐름(생성 → 검산 → 재생 → 선택 → 다음 구간)을 시험하는 글쓴이.
// 규칙을 지키는 JSON Lines를 코드로 만든다. 이야기는 단조롭지만 수치는 상태 규칙을 따른다.
// 'flaky'면 처음 시도의 약 40%에서 일부러 규칙을 어겨 다시 요청 흐름을 시험한다.
// 0.3: 장부 숫자만의 위반은 코드가 고치므로, flaky는 다시 요청이 필요한 위반(없는 거점 id, choice 줄 빠뜨림)을 낸다.
//      식량 시설(foodProdTpy)을 수요에 맞춰 늘리고, 실패한 판정에 effect를 적는다.

import type { Ledger, PlayRecord, Site, State } from '../core/types';
import { adDate, DAYS_PER_YEAR } from '../core/time';
import { seeded, thresholds } from './dice';
import { heatCaps } from './growth';
import { awakeOf, foodParams, hasFood } from '../core/food';
import type { SegmentPlan } from './prompt';

interface MockCtx {
  rec: PlayRecord;
  base: State;
  ledger: Ledger;
  plan: SegmentPlan;
}

const QUESTIONS: { q: string; w: string; opts: [string, string][] }[] = [
  { q: '남은 동면인을 언제 깨울 것인가?', w: '중대', opts: [['생명유지 설비가 늘어나는 대로 깨운다', '일손이 빨리 늘지만 설비 고장 하나가 모두를 위협한다'], ['한 해에 정해진 수만 나눠 깨운다', '안전하지만 첫 몇 해의 일손이 모자란다'], ['모두 깨울 때까지 거주지 확장에만 매달린다', '해동은 늦어지지만 그 뒤의 삶이 넉넉하다']] },
  { q: '인공자궁 출산 속도를 어떻게 둘 것인가?', w: '중대', opts: [['양육 비율 상한까지 늘린다', '인구 기반이 빨리 생기지만 양육 부담이 커진다'], ['한 해 몇십 명으로 천천히 늘린다', '사회는 안정되지만 인구 정체가 길어진다'], ['당분간 출산을 멈추고 산업에 집중한다', '설비는 빨리 늘지만 다음 세대가 늦어진다']] },
  { q: '새 거점을 어디에 열 것인가?', w: '중요', opts: [['위성에 발사 기지를 연다', '궤도 진출이 쉬워지지만 초기 비용이 크다'], ['행성 표면에 두 번째 마을을 연다', '삶터가 넓어지지만 우주 진출은 늦어진다'], ['소행성대에 무인 광산을 연다', '금속이 넉넉해지지만 사람의 손이 닿지 않는다']] },
  { q: '관리 AI에게 얼마나 많은 결정을 맡길 것인가?', w: '중요', opts: [['일상 운영은 AI에게 맡긴다', '사람은 큰 결정에 집중하지만 AI 의존이 커진다'], ['모든 결정을 사람이 승인한다', '느리지만 공동체의 합의가 단단해진다']] },
  { q: '산업 설비 복제 속도를 어떻게 둘 것인가?', w: '사소', opts: [['최대 속도로 복제한다', '성장이 빠르지만 정비가 밀린다'], ['정비 주기를 지키며 복제한다', '느리지만 고장이 적다'], ['복제를 잠시 멈추고 연구 설비를 짓는다', '당장은 정체되지만 기술이 앞선다']] },
];

/** 0.3.1: 항성계에 맞춰 새 거점 후보를 고른다(케이론이면 0.2와 같은 순서) */
function newSiteCandidates(rec: PlayRecord, home: string): { body: string; name: string; kind: Site['kind']; feature?: string; orbital?: boolean; note: string }[] {
  const bodies = rec.system.bodies;
  const moon = bodies.find((b) => b.parent === home) ?? bodies.find((b) => b.kind === '위성');
  const belt = bodies.find((b) => b.kind === '소행성대');
  const inner = bodies.filter((b) => b.kind === '행성' && b.id !== home).sort((a, b) => (a.orbitAU ?? 9) - (b.orbitAU ?? 9))[0];
  const out: ReturnType<typeof newSiteCandidates> = [];
  if (moon) out.push({ body: moon.id, name: `${moon.name} 기지`, kind: '기지', note: '저중력 위성의 발사 기지' });
  out.push({ body: home, name: '물마루', kind: '거주지', note: '두 번째 마을' });
  if (belt) out.push({ body: belt.id, name: '첫돌', kind: '광산', ...(belt.features?.[0] ? { feature: belt.features[0].id } : {}), note: '소행성 무인 광산' });
  if (inner) out.push({ body: inner.id, name: `${inner.name} 집광 기지`, kind: '발전소', note: '햇빛이 강한 안쪽 행성의 집광 발전소' });
  out.push({ body: home, name: '궤도 정거장', kind: '정거장', orbital: true, note: '궤도의 조립 정거장' });
  return out;
}

export function mockSegmentText(ctx: MockCtx, attempt: number, flaky: boolean, choiceOnly = false): string {
  const { rec, base, plan } = ctx;
  const rnd = seeded(plan.dice[0] * 0.7 + plan.dice[1] * 0.3 + plan.index * 0.013);
  const years = (plan.endDay - plan.startDay) / DAYS_PER_YEAR;
  const date = (d: number) => adDate(rec.start.arrivalDate, d);
  const st: State = structuredClone(base);
  const p = st.population;
  const lines: string[] = [];
  const events: Record<string, unknown>[] = [];

  // ------------------------------------------------ 인구
  const thaw = Math.min(p.dormant, Math.round(140 * years));
  p.dormant -= thaw;
  p.adults += thaw;
  st.vital.thawed += thaw;
  const yearsIn = plan.startDay / DAYS_PER_YEAR;
  // 0.2.1: 성인·아동·노년 나눔과 노화 사망은 코드가 계산한다. 모의 AI는 출생·해동·사고 사망만 정한다.
  const demo = plan.demo;
  const grow = demo?.toAdult ?? 0;
  p.children = Math.max(0, p.children - grow);
  p.adults += grow;
  const cap = 2 * (p.adults + p.elderly);
  const wombs = rec.world?.ship.wombs ?? 40;
  const womb = Math.max(0, Math.min(Math.floor((wombs * years) / 0.75), Math.floor(cap - p.children)));
  const natural = Math.max(0, Math.min(demo ? demo.naturalBirths : yearsIn > 12 ? Math.round(p.adults * 0.012 * years) : 0, Math.floor(cap - p.children - womb)));
  p.children += womb + natural;
  st.vital.birthsWomb += womb;
  st.vital.birthsNatural += natural;
  const deathsAdults = Math.min(p.adults, Math.round(p.adults * 0.002 * years + rnd() * 2));
  p.adults -= deathsAdults;
  st.vital.deaths += deathsAdults;
  const agingDeaths = demo?.agingDeaths ?? 0;

  // ------------------------------------------------ 산업 성장(배가 시간이 점점 길어진다)
  // 배가 시간이 구간마다 길어지고, 한 구간의 성장은 2.5배를 넘지 않는다(모의 AI라 단순화)
  // 0.2.2: 코드가 준 산업 성장 기준이 있으면 그 범위의 가운데 배가 시간을 쓴다
  const dbl = plan.growth ? Math.round((plan.growth.doubling[0] + plan.growth.doubling[1]) / 2) : Math.min(400, 160 + plan.index * 25);
  const g = plan.growth ? Math.pow(2, (plan.endDay - plan.startDay) / dbl) : Math.min(2.5, Math.pow(2, (plan.endDay - plan.startDay) / dbl));
  for (const s of st.sites) {
    for (const k of ['drones', 'energyProdW', 'energyUseW', 'resProdTpy', 'resUseTpy', 'indOutTpy', 'indUseTpy', 'industryT'] as const) s[k] *= g;
    s.drones = Math.round(s.drones);
  }
  for (const m of [st.energyUse, st.resourceUse, st.industryUse]) for (const k of Object.keys(m)) m[k] *= g * 0.98;
  // 폐열 상한: 지표 거점 전력이 상한의 80%를 넘으면 넘는 몫을 궤도 거점으로 옮긴다
  for (const [body, cap] of heatCaps(rec)) {
    const surf = st.sites.filter((x) => x.body === body && !x.orbital);
    const e = surf.reduce((a, x) => a + x.energyProdW, 0);
    const orb = st.sites.find((x) => x.orbital);
    if (e > cap * 0.8 && orb) {
      const f = (cap * 0.8) / e;
      for (const x of surf) {
        for (const k of ['drones', 'energyProdW', 'energyUseW', 'resProdTpy', 'resUseTpy', 'indOutTpy', 'indUseTpy', 'industryT'] as const) {
          orb[k] += x[k] * (1 - f);
          x[k] *= f;
        }
        x.drones = Math.round(x.drones);
      }
      orb.drones = Math.round(orb.drones);
    }
  }

  // ------------------------------------------------ 새 거점(네 구간마다 하나)
  let newSite: Site | null = null;
  const used = new Set(st.sites.map((s) => s.name));
  if (plan.index % 4 === 2) {
    const homeBody = (st.sites.find((s) => s.kind === '거주지') ?? st.sites[0]).body;
    const pick = newSiteCandidates(rec, homeBody).find((x) => !used.has(x.name));
    if (pick) {
      const home = st.sites.find((s) => s.kind === '거주지') ?? st.sites[0];
      const share = 0.12;
      newSite = {
        id: `site-${plan.index}`,
        name: pick.name,
        body: pick.body,
        kind: pick.kind,
        ...(pick.orbital ? { orbital: true } : {}),
        ...(pick.feature ? { feature: pick.feature } : {}),
        population: pick.kind === '광산' || pick.kind === '발전소' ? 0 : 20,
        drones: Math.round(home.drones * share),
        energyProdW: home.energyProdW * share,
        energyUseW: home.energyUseW * share,
        resProdTpy: home.resProdTpy * share,
        resUseTpy: home.resUseTpy * share,
        indOutTpy: home.indOutTpy * share,
        indUseTpy: home.indUseTpy * share,
        industryT: home.industryT * share,
        note: pick.note,
      };
      for (const k of ['drones', 'energyProdW', 'energyUseW', 'resProdTpy', 'resUseTpy', 'indOutTpy', 'indUseTpy', 'industryT'] as const) home[k] *= 1 - share;
      home.drones = Math.round(home.drones);
      st.sites.push(newSite);
      st.flows.push({ from: newSite.id, to: home.id, kind: '자원', scale: 1 });
    }
  }
  // 거점 인구 = 깨어 있는 인구
  const awake = p.adults + p.children + p.elderly;
  const fixed = st.sites.filter((s) => s.kind !== '거주지' && s !== st.sites[0]).reduce((a, s) => a + s.population, 0);
  st.sites[0].population = Math.max(0, awake - fixed);

  // ------------------------------------------------ 식량(0.3): 수요의 1.05~1.25배를 목표로 해마다 최대 3배까지 늘린다
  if (hasFood(base)) {
    const need = (awakeOf(st) + womb + natural) * foodParams(rec).perCapitaTpy;
    const farm = st.sites.find((s) => s.kind === '거주지') ?? st.sites[0];
    const now = st.sites.reduce((a, s) => a + (s.foodProdTpy ?? 0), 0);
    const want = need * (1.05 + rnd() * 0.2);
    const next = Math.max(now, Math.min(now * Math.pow(3, years), want));
    farm.foodProdTpy = (farm.foodProdTpy ?? 0) + (next - now);
  }

  // ------------------------------------------------ 사건
  const th = thresholds(rec.world?.conditions.D ?? 0);
  if (plan.index === 0) {
    events.push({ type: 'event', date: date(plan.startDay), kind: '이정표', title: '도착', text: `${rec.start.shipName}가 ${rec.start.voyageYears}년의 항해를 마치고 궤도에 들어섰다. 관리 AI 등대가 동면 포드를 점검하기 시작했다.`, roll: null, facts: [] });
  }
  const r1 = plan.dice[0];
  const ok = r1 < th.유력;
  events.push({
    type: 'event',
    date: date(plan.startDay + (plan.endDay - plan.startDay) * 0.3),
    kind: '사건',
    title: ok ? '정비 점검 통과' : '생명유지 설비 고장',
    text: ok ? '연례 정비 점검에서 큰 결함이 나오지 않았다. 설비 복제는 예정대로 이어졌다.' : '생명유지 설비의 펌프 하나가 멈췄다. 예비 부품으로 사흘 만에 고쳤지만 정비 일정이 밀려 설비 복제가 한동안 늦어졌다.',
    sites: [st.sites[0].id],
    roll: { category: '유력', die: 'R1', value: r1, result: ok ? '성공' : '실패', ...(ok ? {} : { effect: { target: '산업', size: '경미' } }) },
    facts: [],
  });
  if (newSite) {
    events.push({ type: 'event', date: date(plan.startDay + (plan.endDay - plan.startDay) * 0.6), kind: '이정표', title: `${newSite.name} 개설`, text: `${newSite.note}인 ${newSite.name}를 열었다.`, sites: [newSite.id], roll: null, facts: [] });
  }
  if (womb + natural > 0) {
    events.push({ type: 'event', date: date(plan.startDay + (plan.endDay - plan.startDay) * 0.75), kind: '탄생·사망', title: '새 아이들', text: `이번 시기에 ${womb + natural}명이 태어나고 ${deathsAdults + agingDeaths}명이 세상을 떠났다.`, roll: null, facts: [] });
  }
  events.push({
    type: 'event',
    date: date(plan.endDay - 1),
    kind: '추세',
    title: '설비의 복제',
    text: `산업 설비가 약 ${dbl}일마다 두 배가 되었다. 깨어 있는 사람은 ${Math.max(0, awake - agingDeaths)}명이 되었다.`,
    roll: null,
    facts: [],
  });
  if (demo?.firstNativeAdults) {
    events.push({ type: 'event', date: date(plan.startDay + (plan.endDay - plan.startDay) * 0.5), kind: '이정표', title: '첫 세대의 성인식', text: '개척지에서 태어난 첫 아이들이 열여덟 살이 되었다. 정착지가 처음으로 자기 세대의 어른을 맞았다.', roll: null, facts: [] });
  }
  // 0.3.2: 씨앗선 착공·출항
  const sp = plan.seed;
  if (sp?.begin) events.push({ type: 'event', date: date(plan.startDay + 20), kind: '결정', title: `씨앗 ${sp.begin.n}호 착공`, text: `궤도 조선소에서 씨앗 ${sp.begin.n}호의 용골을 놓았다. ${sp.begin.crew}명이 탈 배다.`, roll: null, facts: [] });
  if (sp?.launch) events.push({ type: 'event', date: date(sp.launch.day), kind: '이정표', title: `씨앗 ${sp.launch.n}호 출항`, text: `${sp.launch.crew}명과 배아 은행을 실은 씨앗 ${sp.launch.n}호가 이웃 별을 향해 떠났다.`, roll: null, facts: [] });
  events.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  for (const e of events) lines.push(JSON.stringify(e));

  // ------------------------------------------------ 일부러 어기기(재요청 시험)
  // 0.3: 장부 숫자(인공자궁 상한, 소비 합)는 코드가 고치므로, 글과 이어지는 위반을 낸다
  const broken = flaky && attempt === 0 && rnd() < 0.4;
  const dropChoice = broken && rnd() < 0.5;
  const out = structuredClone(st);
  if (broken) {
    out.vital.birthsWomb += Math.ceil(((rec.world?.ship.wombs ?? 40) * years) / 0.75) * 3 + 10; // 코드가 고친다
    if (!dropChoice) lines.unshift(JSON.stringify({ type: 'event', date: date(plan.startDay + 5), kind: '사건', title: '유령 기지 소식', text: '아무도 모르는 기지에서 연락이 왔다.', sites: ['ghost-site'], roll: null, facts: [] }));
  }
  const { energyW: _e, productionTpy: _p, industryOutTpy: _i, industryT: _t, drones: _d, ...rest } = out;
  void _e; void _p; void _i; void _t; void _d;
  lines.push(JSON.stringify({ type: 'state', ...rest, sites: out.sites.map((s) => (s === newSite || s.id === newSite?.id ? { ...s, new: true } : s)) }));

  const add = plan.index === 0 ? [{ kind: 'people', id: 'p-deungdae', name: '등대', role: '관리 AI', status: '가동' }] : [];
  lines.push(JSON.stringify({ type: 'ledger', add, update: [], remove: [] }));

  // ------------------------------------------------ 선택지 또는 결말
  if (dropChoice && !plan.lastSegment) {
    // 끊긴 출력처럼 choice 줄을 빠뜨린다(choice 줄만 다시 요청하는 흐름 시험)
  } else if (plan.lastSegment) {
    lines.push(JSON.stringify({ type: 'ending', ending: '기록 상한', title: `${Math.round(plan.endDay / DAYS_PER_YEAR)}년의 기록`, text: '기록이 상한에 닿았다. 개척민의 이야기는 이어지지만 이 연대기는 여기서 덮는다.' }));
  } else if (sp?.offer) {
    const options = [
      { id: 'A', label: `씨앗 ${sp.offer.n}호를 지어 ${sp.offer.crew}명을 보낸다`, hint: '다른 별에 두 번째 씨앗을 심지만 일손이 준다', p: 0.5 },
      { id: 'B', label: '지금은 이 항성계를 다지는 데 힘쓴다', hint: '성장은 이어지지만 기회는 뒤로 밀린다', p: 0.5 },
    ];
    lines.push(JSON.stringify({ type: 'choice', weight: '비가역', question: `씨앗 ${sp.offer.n}호를 지을 것인가?`, options, recommended: sp.offer.motive === '찬반이 갈림' ? 'B' : 'A' }));
  } else {
    const q = QUESTIONS[(plan.index + Math.floor(rnd() * 3)) % QUESTIONS.length];
    const n = plan.optionN ? Math.min(q.opts.length, plan.optionN) : plan.optionCount === '2' ? 2 : Math.min(q.opts.length, rnd() < 0.5 ? 2 : 3);
    const ps = n === 2 ? [0.6, 0.4] : [0.5, 0.3, 0.2];
    const options = q.opts.slice(0, n).map((o, i) => ({ id: 'ABC'[i], label: o[0], hint: o[1], p: ps[i], axes: { 보존_확장: i === 0 ? 1 : -1, 신중_모험: 0, 합의_위임: 0, 인간_AI: 0 } }));
    lines.push(JSON.stringify({ type: 'choice', weight: q.w, question: q.q, options }));
  }
  // 0.3: choice 줄만 다시 요청받았으면 choice(또는 ending) 줄만 낸다
  if (choiceOnly) return lines.filter((l) => /"type":"(choice|ending)"/.test(l)).join('\n');
  return lines.join('\n');
}
