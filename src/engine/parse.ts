// AI 출력(JSON Lines)을 객체 목록으로 읽는다.
// 모델이 코드 블록 표시를 붙이거나 객체를 여러 줄로 늘어놓아도 읽을 수 있도록,
// 줄 단위가 아니라 중괄호 짝을 세어 최상위 객체를 하나씩 떼어 낸다.

export interface Parsed {
  objects: Record<string, unknown>[];
  errors: string[];
  /** 0.2.2: 줄 단위로 문법 실수를 고쳐 읽은 경우 그 내용 */
  fixed?: string[];
}

/**
 * 중괄호 짝으로 읽다가 문법 오류가 나면, 한 줄에 객체 하나씩 쓴 출력으로 보고 줄마다 흔한 실수를 고쳐 다시 읽는다.
 * (Gemini 판에서 숫자 뒤 따옴표 `2850"`, 키 뒤 쉼표 `"합의_위",0.3` 때문에 state 줄을 잃은 적이 있다)
 */
export function parseJsonLines(text: string): Parsed {
  const first = parseByBraces(text);
  if (!first.errors.length) return first;
  const byLine = parseByLines(text);
  if (byLine && byLine.objects.length >= first.objects.length && byLine.objects.some((o) => o.type === 'state')) return byLine;
  return first;
}

function parseByLines(text: string): Parsed | null {
  const lines = text.replace(/```[a-zA-Z]*\s*/g, '').replace(/```/g, '').split('\n').map((l) => l.trim()).filter((l) => l.startsWith('{'));
  if (!lines.length) return null;
  const objects: Record<string, unknown>[] = [];
  const fixed: string[] = [];
  for (const line of lines) {
    let obj = tryParse(line);
    if (!obj) {
      const repaired = line
        // 숫자 뒤에 붙은 따옴표: "indOutTpy":2850",
        .replace(/(:\s*-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)"(?=\s*[,}\]])/g, '$1')
        // 0.3.2: 숫자 뒤에 붙은 글자: "adults":503ey,
        .replace(/(:\s*-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)[A-Za-z]+(?=\s*[,}\]])/g, '$1')
        // 키 뒤 쉼표: {"a":1,"합의_위",0.3}
        .replace(/([{,]\s*"[^"]*")\s*,\s*(?=-?\d)/g, '$1:');
      obj = tryParse(repaired);
      // 0.3.3: 사건 줄의 facts만 깨졌으면(로그: "facts":[{"path":"population.adults","population.children",…}]) facts를 빼고 읽는다
      if (!obj && /"type"\s*:\s*"event"/.test(repaired)) {
        const k = repaired.indexOf(',"facts":');
        if (k > 0) obj = tryParse(`${repaired.slice(0, k)}}`);
        if (obj) fixed.push(`사건 줄의 facts가 깨져 facts를 빼고 읽었다: ${line.slice(0, 60)}…`);
      } else if (obj) fixed.push(`줄의 JSON 문법 실수를 고쳐 읽었다: ${line.slice(0, 60)}…`);
    }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    objects.push(obj as Record<string, unknown>);
  }
  return { objects, errors: [], fixed };
}

function parseByBraces(text: string): Parsed {
  const objects: Record<string, unknown>[] = [];
  const errors: string[] = [];
  const src = text.replace(/```[a-zA-Z]*\s*/g, '').replace(/```/g, '');
  let depth = 0;
  let start = -1;
  let inStr = false;
  let esc = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      if (depth > 0) inStr = true;
      continue;
    }
    if (ch === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === '}') {
      if (depth === 0) continue;
      depth--;
      if (depth === 0 && start >= 0) {
        const chunk = src.slice(start, i + 1);
        const obj = tryParse(chunk);
        if (obj && typeof obj === 'object' && !Array.isArray(obj)) objects.push(obj as Record<string, unknown>);
        else errors.push(`JSON 객체를 읽지 못했다: ${chunk.slice(0, 80)}…`);
        start = -1;
      }
    }
  }
  if (depth > 0) errors.push('출력이 객체 중간에서 끝났다(끊긴 출력)');
  return { objects, errors };
}

function tryParse(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    // 흔한 실수: 끝 쉼표
    try {
      return JSON.parse(s.replace(/,\s*([}\]])/g, '$1'));
    } catch {
      return null;
    }
  }
}
