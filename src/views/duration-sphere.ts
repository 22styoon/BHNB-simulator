import { TRACK } from '../charts/duration';
import { FONT_STACK } from '../charts/svg';
import { DEG, altAzToHorVec, scale, type Vec3 } from '../engine/coords';
import { diurnalPoint, type DiurnalPoint, type DiurnalProfile } from '../engine/duration';
import type { DurationState } from '../state';
import { SphereCanvas } from './sphere-renderer';

const circle = (at: (degrees: number) => Vec3) => Array.from({ length: 181 }, (_, i) => at(i * 2));
const horizon = circle(az => altAzToHorVec(az, 0));
const meridian = circle(a => [0, Math.cos(a * DEG), Math.sin(a * DEG)]);
const zenith: Vec3 = [0, 0, 1];
const origin: Vec3 = [0, 0, 0];
const sky = '#0d1a2c';

export class DurationSphere extends SphereCanvas {
  private width = 0;
  private height = 0;

  constructor(canvas: HTMLCanvasElement) {
    super(canvas.getContext('2d')!);
  }

  resize() {
    const { canvas } = this.ctx;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    if (this.width === canvas.clientWidth && this.height === canvas.clientHeight &&
        canvas.width === Math.round(this.width * dpr)) return;
    this.width = canvas.clientWidth;
    this.height = canvas.clientHeight;
    canvas.width = Math.round(this.width * dpr);
    canvas.height = Math.round(this.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  draw(state: DurationState, profile: DiurnalProfile, current: DiurnalPoint) {
    const ctx = this.ctx, w = this.width, h = this.height;
    if (!w || !h) return;
    const { latDeg: lat, decDeg: dec, limitDeg: limit } = state;
    const at = (hour: number) => diurnalPoint(lat, dec, hour).enu;
    this.setView(w / 2, h / 2, Math.min(w, h) * 0.43, state.view);
    ctx.clearRect(0, 0, w, h);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.fillStyle = sky;
    ctx.strokeStyle = '#506782';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(this.cx, this.cy, this.R, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // 지평면의 원판과 자오선, 두 좌표계의 축.
    ctx.fillStyle = 'rgba(72,156,132,.16)';
    ctx.beginPath();
    for (const v of horizon) {
      const p = this.project(v);
      ctx.lineTo(p.x, p.y);
    }
    ctx.fill();
    const pole = altAzToHorVec(0, lat);
    this.stroke(meridian, '#42516b', 1, 0.6);
    ctx.setLineDash([3, 5]);
    this.stroke([zenith, origin, scale(zenith, -1)], '#699485', 1.2, 0.6, false);
    this.stroke([pole, origin, scale(pole, -1)], '#71b0df', 1.2, 0.65, false);
    ctx.setLineDash([]);
    this.stroke(circle(a => diurnalPoint(lat, 0, a).enu), TRACK.equator, 1.6, 0.62, false);
    this.stroke(horizon, TRACK.horizon, 1.9, 0.64, false);
    if (limit > 0 && limit < 90) {
      ctx.setLineDash([4, 4]);
      this.stroke(circle(az => altAzToHorVec(az, limit)), TRACK.limit, 1.6, 0.7, false);
      ctx.setLineDash([]);
    }
    // 앞뒤는 밝기로, 고도 기준은 선 종류로 구분한다.
    for (const segment of profile.segments) {
      ctx.setLineDash(segment.above ? [] : [6, 5]);
      this.stroke(segment.points.map(pt => pt.enu), segment.above ? TRACK.above : TRACK.below,
        segment.above ? 3.6 : 2.6, 0.83, false);
    }
    ctx.setLineDash([]);

    // 시선과 그 수평 성분이 이루는 고도각.
    const [east, north] = current.enu;
    if (Math.hypot(east, north) > 1e-8) {
      const az = Math.atan2(east, north) / DEG;
      ctx.setLineDash([3, 4]);
      this.stroke([origin, scale(altAzToHorVec(az, 0), 0.45)], '#bc996c', 1.2, 0.8, false);
      ctx.setLineDash([]);
      this.stroke(Array.from({ length: 31 }, (_, i) =>
        scale(altAzToHorVec(az, current.altDeg * i / 30), 0.24)), TRACK.current, 1.6, 1, false);
    }
    this.stroke([origin, current.enu], TRACK.current, 1.6, 0.85, false);

    // 마커를 먼저 배치한 뒤 빈 곳에 글자를 놓아 접점·천극 등에서 이름이 겹치지 않게 한다.
    const labels: { x: number; y: number; name: string; color: string }[] = [];
    const taken: { x: number; y: number; rx: number; ry: number }[] = [];
    const mark = (v: Vec3, name: string, color: string, r = 3.4, fill = sky) => {
      const { x, y } = this.project(v);
      if (r > 0) {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.lineWidth = 1.8;
        ctx.strokeStyle = color;
        ctx.stroke();
        taken.push({ x, y, rx: r + 2, ry: r + 2 });
      }
      if (name) labels.push({ x, y, name, color });
    };
    const { crossingDeg, touchDeg } = profile.horizon;
    if (crossingDeg !== null) {
      mark(at(-crossingDeg), '출', TRACK.horizon, 4.2);
      mark(at(crossingDeg), '몰', TRACK.horizon, 4.2);
    }
    if (!profile.fixedAltitude) {
      mark(at(0), touchDeg === 0 ? '상중천 · 접점' : '상중천', TRACK.transit);
      mark(at(180), touchDeg === 180 ? '하중천 · 접점' : '하중천', TRACK.transit);
    }
    if (limit > 0) {
      const { crossingDeg: cross, touchDeg: touch } = profile.limit;
      if (cross !== null) {
        mark(at(-cross), '', TRACK.limit);
        mark(at(cross), '', TRACK.limit);
      }
      if (touch !== null) mark(at(touch), '', TRACK.limit, 5);
      if (limit === 90) mark(zenith, '', TRACK.limit, 6);
    }
    mark(pole, lat === 90 ? '북천극 · 천정' : '북천극', TRACK.equator, 3, TRACK.equator);
    mark(scale(pole, -1), lat === 90 ? '남천극 · 천저' : '남천극', TRACK.equator, 3, TRACK.equator);
    if (lat !== 90) {
      mark(zenith, '천정', TRACK.horizon, 2, TRACK.horizon);
      mark(scale(zenith, -1), '천저', TRACK.horizon, 2, TRACK.horizon);
      ['북', '동', '남', '서'].forEach((name, i) => mark(altAzToHorVec(i * 90, 0), name, TRACK.horizon, 1.4));
    }
    mark(origin, '관측자', '#e0e8ef', 3, '#e0e8ef');
    mark(current.enu, '', TRACK.current, 8, sky);
    mark(current.enu, '', TRACK.current, 3.8, TRACK.current);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `600 ${w < 400 || h < 340 ? 12 : 13}px ${FONT_STACK}`;
    for (const label of labels) {
      const { name, color } = label;
      const rx = ctx.measureText(name).width / 2 + 3, ry = 9;
      const sx = label.x < this.cx ? -1 : 1, sy = label.y < this.cy ? -1 : 1;
      for (const [dx, dy] of [[sx, 0], [0, sy], [0, -sy], [-sx, 0], [sx, sy], [-sx, sy], [sx, -sy], [-sx, -sy]]) {
        const x = label.x + dx * (rx + 11), y = label.y + dy * 20;
        if (x < rx || x > w - rx || y < ry || y > h - ry) continue;
        if (taken.some(b => Math.abs(x - b.x) < rx + b.rx && Math.abs(y - b.y) < ry + b.ry)) continue;
        taken.push({ x, y, rx, ry });
        ctx.strokeStyle = sky;
        ctx.lineWidth = 3.5;
        ctx.strokeText(name, x, y);
        ctx.fillStyle = color;
        ctx.fillText(name, x, y);
        break;
      }
    }
  }
}
