// 앱 화면(index.html, BHNB-simulator.html)에 '수업용'이라는 표시를 넣는다. class-ui.ts의 readConfig가 읽는다.
// 교실 수업 서버(server/http.ts)와, 인터넷 수업의 관리자 페이지(admin/api.ts)가 함께 쓴다.
import { isActivity } from './activities';

const escapeAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

export function markClass(html: string, config: object): string {
  const meta = `<meta name="bhnb-class" content="${escapeAttr(JSON.stringify(config))}" />`;
  const out = html.replace(/<meta charset="UTF-8" \/>/i, (m) => `${m}\n    ${meta}`);
  if (out === html) throw new Error('index.html에서 수업 표시를 넣을 자리를 찾지 못했습니다.');
  return out;
}

/** 서버 없이 쓰는 학생용 파일에 적어 넣을 활동과 잠금 */
export function studentFileConfig(body: Record<string, unknown>): object {
  const activity = isActivity(body.activity) ? body.activity : null;
  return { mode: 'file', title: String(body.title ?? '').slice(0, 40), activity, locked: activity !== null && body.locked === true };
}
