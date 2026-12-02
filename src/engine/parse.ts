// AI 출력(JSON Lines)을 객체 목록으로 읽는다.
// 모델이 코드 블록 표시를 붙이거나 객체를 여러 줄로 늘어놓아도 읽을 수 있도록,
// 줄 단위가 아니라 중괄호 짝을 세어 최상위 객체를 하나씩 떼어 낸다.

export interface Parsed {
  objects: Record<string, unknown>[];
  errors: string[];
}

export function parseJsonLines(text: string): Parsed {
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
