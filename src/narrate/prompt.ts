// 프롬프트 v4(v0.12): A 고정 지침 · B 세계 설정(캐시) / C 상태 · D 열린 실 · E 지난 이야기 · F 이번 구간.
// 기획: `claude/v0.12-기획.md` 3·4장. AI는 코드가 정한 일을 이야기로 쓰고 선택지 문장을 쓴다(결정 2).

import type { AiRequest } from '../ai/providers';
import type { Narration, Packet } from './types';

/** 4.1(v0.12.1): 장면 2~4문장·사람이 보이는 장면·작은 배경 묘사 허용·상투어 금지·지난 제목 반복 금지·★ 큰 사건 */
export const PROMPT_VERSION = 4.1;

/** 첫 테스트 플레이에서 지나치게 반복된 표현 */
export const STOCK_PHRASES = ['새로운 생명', '안타까운', '활기', '숨통', '차분', '웃음소리', '논의하기 시작', '방침을 두고', '새로운 방향', '새로운 선택', '새로운 방침'];

export function blockA(): string {
  return `너는 관전형 우주 개척 연대기의 서술자다. 동면에서 깨어난 개척민이 새 항성계에 정착해 가는 이야기를 쓴다.
세계는 코드가 이미 계산했다. 너는 이미 정해진 일을 이야기로 옮기고, 다음 선택지의 문장을 쓴다.

[반드시 지킬 것]
1. 사건(F 블록의 E1, E2 …)의 결과·날짜·숫자를 바꾸지 않는다. E에 없는 사고·사망·발견·건설·출생을 지어내지 않는다.
2. 숫자는 C·F 블록에 있는 숫자만 쓴다. 새 숫자를 만들지 않는다. 숫자는 꼭 필요할 때만 쓴다.
3. 인물:
   - 집단은 역할 이름으로만 부른다(지도부, 광부들, 농부들, 정비 담당들, 보육 교사들, 관리 AI 등). 집단 구성원에게 이름을 붙이지 않는다.
   - 개인에게는 이름을 붙여도 된다. 그 이름은 이번 응답 안에서만 쓰이고 저장되지 않는다.
   - 열린 실(D 블록)의 [개인]은 이름이 기록되지 않았다. 다시 등장하면 역할로만 부른다(예: '지난 재해 때 희생한 그 정비 담당').
4. 선택지:
   - options에는 F 블록의 선택안 id를 모두, 같은 순서로 넣는다.
   - label은 그 선택안의 뜻(방침 이름이 말하는 것)을 바꾸지 말고, 이 상황에 맞는 말로 20자 안에 쓴다.
   - hint는 그 선택안이 무엇을 앞세우는지 한 문장으로 쓴다. 효과를 부풀리거나 줄이지 않는다. 추천 여부·확률은 쓰지 않는다(화면이 보여 준다).
   - question은 의제와 질문 원문의 뜻을 지키며, 이번 구간 이야기에서 자연스럽게 이어지는 한 문장으로 쓴다.

[장면 쓰는 법]
5. 보고서가 아니라 사람이 보이는 기록으로 쓴다. 사건을 한 문장으로 바꿔 말하지 말고, 그 사건이 누구에게 어떻게 닥쳤는지 보여 준다.
   - 장면마다 2~4문장으로 쓴다.
   - 이번 응답의 장면 중 적어도 하나는 누가(역할 또는 이름 붙인 개인) 어디서(거점, 그 안의 구역이나 장소) 무엇을 하는지가 보이는 장면이다.
   - 작은 배경 묘사는 지어내도 된다: 시간대, 거점 안의 구역·장소, 하늘·날씨·빛, 물건, 몸짓, 짧은 말. 결과·숫자·사건은 지어내지 않는다.
   - 대사는 짧게, 한 장면에 한두 마디까지 쓸 수 있다.
6. 사건의 무게에 맞춘다. F에서 ★ 표시가 붙은 큰 사건(많은 사망, 중대·치명 재해, 처음 있는 일)은 가장 길고 구체적인 장면으로 쓴다. 완공·출생 묶음 같은 평범한 일은 짧게 지나가거나 다른 장면의 배경으로 쓴다.
7. 이런 상투어를 쓰지 않는다: ${STOCK_PHRASES.map((x) => `'${x}'`).join(', ')}.
8. 하드 SF의 담담한 문체(~했다)를 쓴다. 과장된 수사, 영웅담식 결말, 교훈은 피한다.

[출력] JSON 하나만 출력한다. 코드 블록 표시(\`\`\`)나 설명을 붙이지 않는다.
{
  "title": "이번 구간의 제목(20자 안)",
  "summary": "다음 구간에 넘길 요약 2~3문장",
  "scenes": [ { "ref": "E3", "text": "그 사건의 장면 2~4문장" } ],
  "question": "선택 질문 한 문장(F에 [선택]이 있을 때만)",
  "options": [ { "id": "A", "label": "선택안 이름", "hint": "한 문장" } ],
  "ending": "결말 문장 3~5문장(F에 [결말]이 있을 때만)"
}
- scenes는 4~7개. ★ 사건을 먼저 고른다. 같은 E에 장면이 둘이어도 된다. ref는 반드시 F 블록의 E 번호다.
- title은 E 블록의 [지난 제목]과 겹치지 않게 쓴다. '○○와 새로운 ○○' 꼴은 쓰지 않는다. 이번 구간에서 가장 무거운 일이나 장면에서 제목을 뽑는다.
- summary에는 있었던 일과 사회 분위기만 쓴다. '다음 방침을 논의하기 시작했다' 같은 끝맺음은 쓰지 않는다. 지난 방침의 성패는 F의 [지난 방침 평가]에 적힌 방침 이름으로만 말한다.
- F에 [선택]이 없으면 question·options를 넣지 않는다.`;
}

export type HistoryItem = { seg: number; date: string; summary: string; title?: string };

/** C·D·E·F를 한 사용자 메시지로 */
export function userBlock(p: Packet, history: HistoryItem[], titles: string[] = []): string {
  const L: string[] = [];
  L.push('## C 상태 요약');
  L.push(p.brief);
  L.push('');
  L.push('## D 열린 실(진행 중인 이야기)');
  if (p.threads.length) for (const t of p.threads) L.push(`${t.id} [${t.who}] ${t.text}`);
  else L.push('없음');
  L.push('');
  L.push('## E 지난 이야기');
  if (history.length) for (const h of history) L.push(`- 구간 ${h.seg}(${h.date}): ${h.summary}`);
  else L.push('없음(첫 구간)');
  if (titles.length) L.push(`[지난 제목] ${titles.map((t) => `'${t}'`).join(', ')}`);
  L.push('');
  L.push(`## F 이번 구간: ${p.dateFrom} ~ ${p.dateTo}`);
  L.push('[이번 구간에 일어난 일] 결과·날짜 고정');
  for (const e of p.events) L.push(`${e.id}${e.big ? ' ★' : ''} ${e.date} · ${e.text}`);
  if (!p.events.length) L.push('(눈에 띄는 일이 없었다)');
  if (p.evaluation) L.push(`[지난 방침 평가] ${p.evaluation}`);
  if (p.choice) {
    const c = p.choice;
    L.push('');
    L.push(`[선택] 의제: ${c.agenda} · 무게: ${c.weight} · 방침 기간 ${c.months}개월`);
    L.push(`질문 원문: ${c.question}`);
    for (const s of c.situation) L.push(`상황: ${s}`);
    for (const o of c.options) {
      const tags = [o.kind === 'action' ? '바로 실행' : '방침', `개척민이 고를 가능성 ${Math.round(o.p * 100)}%`, o.recommended ? '코드 추천' : '', o.judge ? `판정 ${o.judge}` : '', o.room ?? ''].filter(Boolean);
      L.push(`${o.id}. ${o.label} — ${o.hint} (${tags.join(' · ')})`);
    }
  }
  if (p.ending) {
    L.push('');
    L.push(`[결말] ${p.ending.kind}. 이 판의 기록이 여기서 끝난다. 마지막 장면은 끝나는 순간을 그리고, ending에는 도착부터 지금까지를 돌아보는 에필로그 3~5문장을 쓴다.`);
    if (p.ending.tags?.length) L.push(`결말 태그: ${p.ending.tags.join(' · ')}`);
    if (p.ending.stats?.length) L.push(`결말 통계: ${p.ending.stats.join(' · ')}`);
  }
  return L.join('\n');
}

export const MAX_OUTPUT_TOKENS = 2400;

export function buildRequest(world: string, p: Packet, history: HistoryItem[], note?: string, titles: string[] = []): AiRequest {
  const messages: AiRequest['messages'] = [{ role: 'user', content: userBlock(p, history, titles) }];
  if (note) messages[0].content += `\n\n[다시 요청] 앞 응답이 형식에 맞지 않았다: ${note}. 위 형식의 JSON 하나만 다시 출력한다.`;
  return { system: [blockA(), `## B 세계 설정\n${world}`], messages, maxTokens: MAX_OUTPUT_TOKENS };
}

// ---------------------------------------------------------------- 검산(형식·참조·id만, 4장)

export interface ParseResult {
  ok: boolean;
  narration?: Omit<Narration, 'source' | 'attempts'>;
  problem?: string;
  dropped: number;
}

/** JSON 본문만 꺼낸다(코드 블록·앞뒤 글 허용) */
export function extractJson(text: string): unknown {
  const t = text.replace(/```(?:json)?/gi, '').trim();
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('JSON을 찾지 못했다');
  return JSON.parse(t.slice(a, b + 1));
}

/** 장면 참조 읽기(v0.12.2): 'E3', 'e3', 'E03', 3, 'E3, E4', 'E3·E5' → 맞는 첫 번호. 없으면 '' */
export function readRef(v: unknown, refs: Map<string, number>): string {
  const raw = typeof v === 'number' ? `E${v}` : typeof v === 'string' ? v : Array.isArray(v) ? v.join(',') : '';
  for (const m of raw.toUpperCase().matchAll(/E?\s*0*(\d{1,2})/g)) {
    const id = `E${Number(m[1])}`;
    if (refs.has(id)) return id;
  }
  return '';
}

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export function parseNarration(text: string, p: Packet, fallback: Narration): ParseResult {
  let j: any;
  try {
    j = extractJson(text);
  } catch (e) {
    return { ok: false, problem: `JSON이 아니다(${(e as Error).message})`, dropped: 0 };
  }
  if (!j || typeof j !== 'object') return { ok: false, problem: 'JSON 객체가 아니다', dropped: 0 };
  const refs = new Map(p.events.map((e) => [e.id, e.m]));
  const scenes: Narration['scenes'] = [];
  let dropped = 0;
  for (const sc of Array.isArray(j.scenes) ? j.scenes : []) {
    const ref = readRef(sc?.ref, refs);
    const t = str(sc?.text, 900);
    if (!refs.has(ref) || !t) {
      dropped++;
      continue;
    }
    scenes.push({ ref, m: refs.get(ref)!, text: t });
  }
  scenes.sort((a, b) => a.m - b.m);
  let options: Narration['options'];
  if (p.choice) {
    const want = p.choice.options.map((o) => o.id);
    const got: any[] = Array.isArray(j.options) ? j.options : [];
    const ids = got.map((o) => str(o?.id, 4).toUpperCase());
    if (ids.length !== want.length || want.some((id, i) => ids[i] !== id)) {
      return { ok: false, problem: `options의 id가 ${want.join(', ')}(같은 순서)여야 하는데 ${ids.join(', ') || '없음'}이다`, dropped };
    }
    options = got.map((o, i) => ({
      id: want[i],
      label: str(o?.label, 40) || fallback.options![i].label,
      hint: str(o?.hint, 200) || fallback.options![i].hint,
    }));
  }
  if (!scenes.length && p.events.length) return { ok: false, problem: 'scenes가 비었거나 ref가 F의 E 번호가 아니다', dropped };
  return {
    ok: true,
    dropped,
    narration: {
      seg: p.seg,
      title: str(j.title, 40) || fallback.title,
      summary: str(j.summary, 500) || fallback.summary,
      scenes,
      question: p.choice ? str(j.question, 300) || fallback.question : undefined,
      options,
      ending: p.ending ? str(j.ending, 1500) || fallback.ending : undefined,
    },
  };
}

// ---------------------------------------------------------------- 코드 문장(AI 실패 때)

export function codeNarration(p: Packet, attempts = 0, error?: string): Narration {
  const firstChoice = p.events.find((e) => e.kind === 'choice' && e.text.startsWith('선택:'));
  const title = firstChoice ? firstChoice.text.replace(/^선택:\s*/, '').split(' — ')[0] : p.ending ? '기록의 끝' : p.seg === 0 ? '도착' : `구간 ${p.seg}`;
  const lines = p.events.filter((e) => e.kind !== 'choice').slice(0, 3).map((e) => e.text.replace(/\(.*$/, '').trim());
  return {
    seg: p.seg,
    source: 'code',
    title,
    summary: lines.length ? `${lines.join('. ')}.` : '큰일 없이 시간이 흘렀다.',
    scenes: [],
    question: p.choice?.question,
    options: p.choice?.options.map((o) => ({ id: o.id, label: o.label, hint: o.hint })),
    ending: p.ending ? `${p.ending.kind}: 기록이 여기서 끝난다.${p.ending.tags?.length ? ` ${p.ending.tags.join(' · ')}.` : ''}` : undefined,
    attempts,
    error,
  };
}

// ---------------------------------------------------------------- 모의 AI

/** 키 없이 시험하는 모의 AI의 응답(형식은 실제 AI와 같다) */
export function mockText(p: Packet): string {
  const pick = [...p.events].sort((a, b) => (b.kind === 'choice' ? 0 : 1) - (a.kind === 'choice' ? 0 : 1)).slice(0, 6);
  const scenes = pick
    .sort((a, b) => a.m - b.m)
    .map((e) => ({ ref: e.id, text: `(모의 AI) ${e.text.replace(/\s*\(.*$/, '')}. 사람들은 그 소식을 저마다의 자리에서 들었다.` }));
  const out: Record<string, unknown> = {
    title: p.choice ? `${p.choice.agenda}` : p.ending ? '기록의 끝' : `구간 ${p.seg}`,
    summary: `(모의 AI) ${p.dateFrom}부터 ${p.dateTo}까지 ${p.events.length}가지 일이 있었다.`,
    scenes,
  };
  if (p.choice) {
    out.question = `(모의 AI) ${p.choice.question}`;
    out.options = p.choice.options.map((o) => ({ id: o.id, label: o.label, hint: o.hint }));
  }
  if (p.ending) out.ending = `(모의 AI) ${p.ending.kind}. 기록이 여기서 끝난다.`;
  return JSON.stringify(out);
}
