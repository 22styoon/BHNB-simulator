// 작은 화면 도우미
type Child = Node | string | null | undefined | false;
type Props = Record<string, unknown>;

/** 요소 만들기: h('button', { class: 'x', onclick: f }, '글자') */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'class') el.className = String(v);
    else if (k in el && typeof v !== 'string') (el as unknown as Props)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  el.append(...children.filter((c): c is Node | string => !!c));
  return el;
}

/** 받침에 맞는 조사: josa('볼트', '을', '를') → '볼트를' */
export function josa(word: string, withFinal: string, without: string): string {
  const last = word.charCodeAt(word.length - 1);
  // '접안렌즈 25 mm'처럼 한글이 아닌 글자로 끝나면 받침이 없는 것으로 읽는다 (밀리미터)
  const has = last >= 0xac00 && last <= 0xd7a3 && (last - 0xac00) % 28 > 0;
  return word + (has ? withFinal : without);
}

/** 브라우저에 저장하거나 읽는다. 저장이 막혀 있으면 조용히 넘어간다 */
export function store<T>(key: string, value?: T): T | null {
  try {
    if (value !== undefined) {
      localStorage.setItem(key, JSON.stringify(value));
      return value;
    }
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
