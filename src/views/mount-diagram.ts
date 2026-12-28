// MOUNT-01 가대 원리 그림 (2차원 모식도). 카메라 영상과 같은 순간의 시선·회전축·센서 위쪽을 같은 시점에서 그린다.
// 크기 비율은 없고, 방향만 맞다. 관찰자 지평 벡터: x = 동, y = 북, z = 천정.
// 색의 뜻: 파랑 = 하늘의 회전축에 맞춘 축(적도의), 주황 = 지평선에 맞춘 축(경위대), 진분홍 = 센서 위쪽.
// 하늘 그림과 같이 방위·적경을 재는 축은 한 줄, 고도·적위를 재는 축은 겹줄이다.
import type { Vec3 } from '../engine/coords';
import { mountAxes, type MountInstant, type MountKind } from '../engine/mount';
import { ACCENT, BORDER, EQUATORIAL, HORIZONTAL, INK, MAP_FONT, MUTED, PAPER_BG, SURFACE, haloText } from './palette';

export interface DiagramInput {
  kind: MountKind;
  latDeg: number;
  m: MountInstant;
  /** 센서 위쪽·오른쪽 (지평 벡터). 정할 수 없으면 null */
  up: Vec3 | null;
  right: Vec3 | null;
}

// 동남동 위쪽에서 서북서를 내려다보는 고정 시점 (북쪽이 오른쪽, 위쪽이 천정)
const VIEW_AZ = 290, VIEW_TILT = 16;
const DEG = Math.PI / 180;
const R: Vec3 = [Math.cos(VIEW_AZ * DEG), -Math.sin(VIEW_AZ * DEG), 0];
const F: Vec3 = [Math.sin(VIEW_AZ * DEG) * Math.cos(VIEW_TILT * DEG), Math.cos(VIEW_AZ * DEG) * Math.cos(VIEW_TILT * DEG), -Math.sin(VIEW_TILT * DEG)];
const U: Vec3 = [R[1] * F[2] - R[2] * F[1], R[2] * F[0] - R[0] * F[2], R[0] * F[1] - R[1] * F[0]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [a[0] + k * b[0], a[1] + k * b[1], a[2] + k * b[2]];

/** 한 가대의 모식도 */
export function drawMountDiagram(ctx: CanvasRenderingContext2D, w: number, h: number, d: DiagramInput) {
  // 경통 끝 이름표가 위로 약 1.9단위까지 올라가므로 아래쪽(지평면)에 0.5단위, 위쪽에 2단위를 둔다
  const k = Math.min(w / 3.0, h / 2.5);
  const cx = w * 0.5, cy = h * 0.8;
  const P = (v: Vec3): [number, number] => [cx + k * dot(v, R), cy - k * dot(v, U)];
  const depth = (v: Vec3) => dot(v, F);
  // 이름표는 테두리 안에 두고, 먼저 쓴 이름과 겹치면 위아래로 비킨다
  const taken: [number, number, number][] = []; // 가운데 x, y, 반폭
  const label = (s: string, v: Vec3, color: string, align: CanvasTextAlign = 'center', dx = 0, dy = 0, bold = false) => {
    ctx.font = `${bold ? 700 : 400} 13px ${MAP_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    const [px, py] = P(v), hw = ctx.measureText(s).width / 2;
    const x = Math.max(hw + 6, Math.min(w - hw - 6, px + dx + (align === 'left' ? hw : align === 'right' ? -hw : 0)));
    const at = (off: number) => Math.max(12, Math.min(h - 12, py + dy + off));
    const free = (y: number) => taken.every(([tx, ty, thw]) => Math.abs(tx - x) >= thw + hw + 4 || Math.abs(ty - y) >= 16);
    const y = [0, -17, 17, -34, 34].map(at).find(free) ?? at(0);
    taken.push([x, y, hw]);
    haloText(ctx, s, x, y, PAPER_BG, 4);
  };
  const line = (a: Vec3, b: Vec3, color: string, width: number, cap: CanvasLineCap = 'round') => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = cap;
    ctx.beginPath();
    ctx.moveTo(...P(a));
    ctx.lineTo(...P(b));
    ctx.stroke();
  };
  /** 겹줄 */
  const double = (a: Vec3, b: Vec3, color: string) => {
    line(a, b, color, 6, 'butt');
    line(a, b, PAPER_BG, 2.4, 'butt');
  };
  const arrowHead = (from: Vec3, to: Vec3, color: string, size = 8) => {
    const [x0, y0] = P(from), [x1, y1] = P(to);
    const a = Math.atan2(y1 - y0, x1 - x0);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x1 - size * Math.cos(a - 0.4), y1 - size * Math.sin(a - 0.4));
    ctx.lineTo(x1 - size * Math.cos(a + 0.4), y1 - size * Math.sin(a + 0.4));
    ctx.closePath();
    ctx.fill();
  };

  // 지평면
  ctx.beginPath();
  for (let i = 0; i <= 72; i++) {
    const a = (i / 72) * 2 * Math.PI;
    const [x, y] = P([Math.sin(a), Math.cos(a), 0]);
    if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
  }
  ctx.fillStyle = SURFACE;
  ctx.fill();
  ctx.strokeStyle = BORDER;
  ctx.lineWidth = 1;
  ctx.stroke();

  const { m, kind } = d;
  const s = m.s;
  const ax = mountAxes(kind, d.latDeg, m);
  // 시선의 지면 그림자 (방위)
  const hl = Math.hypot(s[0], s[1]);
  if (hl > 0.05) line([0, 0, 0], [(s[0] / hl) * 0.95, (s[1] / hl) * 0.95, 0], BORDER, 1);

  // 가대 몸체: 축 교차점(hub)과 경통 중심
  let hub: Vec3, tubeC: Vec3;
  if (kind === 'altaz') {
    hub = [0, 0, 0.62];
    tubeC = hub;
    line([0, 0, 0], hub, BORDER, 6);
  } else {
    const base: Vec3 = [0, 0, 0.42];
    line([0, 0, 0], base, BORDER, 6);
    hub = add(base, ax.primary, 0.3);
    tubeC = add(hub, ax.secondary, 0.26);
  }

  // 그릴 것들을 멀리 있는 것부터 (깊이 순)
  type Item = { z: number; draw: () => void };
  const items: Item[] = [];
  const push = (a: Vec3, b: Vec3, draw: () => void) => items.push({ z: depth(add(a, b)) / 2, draw });

  // 주축
  if (kind === 'altaz') {
    const top = add(hub, ax.primary, 0.5);
    push([0, 0, 0], top, () => {
      line([0, 0, 0.05], top, HORIZONTAL, 3);
      arrowHead(hub, top, HORIZONTAL);
    });
  } else {
    const from = add(hub, ax.primary, -0.42), to = add(hub, ax.primary, 0.32), pole = add(hub, ax.primary, 0.78);
    push(from, to, () => {
      line(from, to, EQUATORIAL, 3);
      line(to, pole, EQUATORIAL, 1.2);
      arrowHead(to, pole, EQUATORIAL);
    });
  }
  // 보조축
  if (kind === 'altaz') {
    const a = add(hub, ax.secondary, -0.3), b = add(hub, ax.secondary, 0.3);
    push(a, b, () => double(a, b, HORIZONTAL));
  } else {
    const cw = add(hub, ax.secondary, -0.36);
    push(cw, tubeC, () => {
      double(cw, tubeC, EQUATORIAL);
      const [x, y] = P(cw);
      ctx.fillStyle = MUTED;
      ctx.beginPath();
      ctx.arc(x, y, 6, 0, 2 * Math.PI);
      ctx.fill();
    });
  }
  // 경통 (광축)
  const back = add(tubeC, s, -0.42), front = add(tubeC, s, 0.8);
  push(back, front, () => {
    line(back, front, INK, 11, 'butt');
    line(add(back, s, 0.02), add(front, s, -0.02), PAPER_BG, 8.4, 'butt');
    line(front, add(tubeC, s, 1.12), INK, 1);
    arrowHead(front, add(tubeC, s, 1.12), INK);
  });
  // 센서와 센서 위쪽
  const sc = add(tubeC, s, -0.47);
  if (d.up && d.right) {
    const up = d.up, rt = d.right;
    push(sc, add(sc, up, 0.36), () => {
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => P(add(add(sc, rt, 0.18 * a), up, 0.12 * b)));
      ctx.beginPath();
      corners.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.fillStyle = PAPER_BG;
      ctx.fill();
      ctx.strokeStyle = ACCENT;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      const tip = add(sc, up, 0.36);
      line(add(sc, up, 0.12), tip, ACCENT, 2);
      arrowHead(add(sc, up, 0.12), tip, ACCENT);
    });
  }
  items.sort((a, b) => b.z - a.z).forEach((it) => it.draw());

  // 이름표 (맨 위에)
  const COMPASS: [string, Vec3][] = [['북', [0, 1.14, 0]], ['동', [1.14, 0, 0]], ['남', [0, -1.14, 0]], ['서', [-1.14, 0, 0]]];
  for (const [name, v] of COMPASS) label(name, v, INK);
  if (kind === 'altaz') {
    label('방위축 (수직)', add(hub, ax.primary, 0.46), HORIZONTAL, 'left', 10);
    // 센서 위쪽 이름표와 반대쪽 끝에 둔다
    const upSide = d.up && dot(d.up, R) < 0 ? -1 : 1;
    const k2 = dot(ax.secondary, R) * upSide >= 0 ? -0.34 : 0.34;
    const right = dot(ax.secondary, R) * k2 >= 0;
    label('고도축 (수평)', add(hub, ax.secondary, k2), HORIZONTAL, right ? 'left' : 'right', right ? 6 : -6);
  } else {
    const pole = d.latDeg < 0 ? '천구 남극' : '천구 북극', right = dot(ax.primary, R) >= 0;
    label(`극축 → ${pole}`, add(hub, ax.primary, 0.84), EQUATORIAL, right ? 'left' : 'right', right ? 4 : -4, -6);
    label('적위축', add(hub, ax.secondary, -0.36), EQUATORIAL, 'center', 0, 17);
  }
  label('대상 쪽', add(tubeC, s, 1.16), INK, 'center', 0, -8);
  const right = !!d.up && dot(d.up, R) >= 0;
  if (d.up) label('센서 위쪽', add(sc, d.up, 0.4), ACCENT, right ? 'left' : 'right', right ? 6 : -6, -4, true);
  else label('센서 방향을 정할 수 없음 (천정)', add(sc, [0, 0, 1], 0.2), ACCENT, 'center', 0, 0, true);
  if (m.altDeg < 0) label('대상이 지평선 아래', [0, 0, 1.55], INK, 'center', 0, 0, true);
}
