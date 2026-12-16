// 3D 위치에 붙는 글자와 표식을 2D 캔버스에 그린다.
// 우선순위가 높은 글자부터 놓고, 겹치는 글자는 건너뛴다.

import * as THREE from 'three';
import { FONT } from './common.js';

const tmp = new THREE.Vector3();

export class LabelLayer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.items = [];
    this.w = 1;
    this.h = 1;
    this.dpr = 1;
    this.scale = 1; // 발표 모드 글자 배율
  }

  resize(w, h, dpr) {
    this.w = w;
    this.h = h;
    this.dpr = dpr;
    this.canvas.width = Math.max(1, Math.round(w * dpr));
    this.canvas.height = Math.max(1, Math.round(h * dpr));
  }

  clear() {
    this.items.length = 0;
  }

  /**
   * pos: three 월드 좌표. opts:
   *   color, size(px), weight, priority(클수록 먼저), dx, dy(px), align('left'|'center'|'right'),
   *   force(겹쳐도 그림), marker('ring'|'dot'|'cross'), markerSize, markerColor, box(배경 상자)
   */
  add(pos, text, opts = {}) {
    this.items.push({ x: pos.x, y: pos.y, z: pos.z, text, screen: false, ...opts });
  }

  addScreen(x, y, text, opts = {}) {
    this.items.push({ sx: x, sy: y, text, screen: true, ...opts });
  }

  /** 월드 좌표 → 화면 px. 카메라 뒤면 null */
  project(camera, x, y, z) {
    tmp.set(x, y, z).applyMatrix4(camera.matrixWorldInverse);
    if (tmp.z > -camera.near) return null;
    tmp.applyMatrix4(camera.projectionMatrix);
    return { x: (tmp.x + 1) * 0.5 * this.w, y: (1 - tmp.y) * 0.5 * this.h };
  }

  flush(camera) {
    const g = this.ctx;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.clearRect(0, 0, this.w, this.h);
    const placed = [];
    const list = this.items.slice().sort((a, b) => (b.priority || 0) - (a.priority || 0));
    const margin = 40;
    for (const it of list) {
      let p;
      if (it.screen) p = { x: it.sx, y: it.sy };
      else p = this.project(camera, it.x, it.y, it.z);
      if (!p || p.x < -margin || p.y < -margin || p.x > this.w + margin || p.y > this.h + margin) continue;

      const size = (it.size || 12) * this.scale;
      g.font = `${it.weight || 500} ${size}px ${FONT}`;
      const text = it.text || '';
      const tw = text ? g.measureText(text).width : 0;
      const align = it.align || 'left';
      const ms = (it.markerSize || 0) * this.scale;
      let tx = p.x + (it.dx ?? (align === 'left' ? ms + 6 : 0)) * (it.dx !== undefined ? this.scale : 1);
      let ty = p.y + (it.dy ?? 0) * this.scale;
      if (align === 'center') tx -= tw / 2;
      else if (align === 'right') tx -= tw;
      const rect = { x0: tx - 3, y0: ty - size * 0.75, x1: tx + tw + 3, y1: ty + size * 0.4 };

      if (text && !it.force) {
        let hit = false;
        for (const r of placed) {
          if (rect.x0 < r.x1 && rect.x1 > r.x0 && rect.y0 < r.y1 && rect.y1 > r.y0) {
            hit = true;
            break;
          }
        }
        if (hit) {
          if (it.marker) this.drawMarker(g, p, it, ms);
          continue;
        }
      }
      if (it.marker) this.drawMarker(g, p, it, ms);
      if (!text) continue;
      placed.push(rect);
      if (it.box) {
        g.fillStyle = it.box;
        g.fillRect(rect.x0 - 2, rect.y0 - 2, rect.x1 - rect.x0 + 4, rect.y1 - rect.y0 + 4);
      }
      g.lineJoin = 'round';
      g.lineWidth = 3;
      g.strokeStyle = 'rgba(3,6,14,0.85)';
      g.strokeText(text, tx, ty);
      g.fillStyle = it.color || '#dfe6f5';
      g.fillText(text, tx, ty);
    }
  }

  drawMarker(g, p, it, ms) {
    const r = ms || 8;
    g.lineWidth = (it.markerWidth || 2) * this.scale;
    g.strokeStyle = it.markerColor || it.color || '#fff';
    g.fillStyle = it.markerColor || it.color || '#fff';
    if (it.marker === 'ring') {
      g.beginPath();
      g.arc(p.x, p.y, r, 0, Math.PI * 2);
      g.stroke();
    } else if (it.marker === 'dot') {
      g.beginPath();
      g.arc(p.x, p.y, r, 0, Math.PI * 2);
      g.fill();
    } else if (it.marker === 'cross') {
      g.beginPath();
      g.moveTo(p.x - r, p.y);
      g.lineTo(p.x - r / 3, p.y);
      g.moveTo(p.x + r / 3, p.y);
      g.lineTo(p.x + r, p.y);
      g.moveTo(p.x, p.y - r);
      g.lineTo(p.x, p.y - r / 3);
      g.moveTo(p.x, p.y + r / 3);
      g.lineTo(p.x, p.y + r);
      g.stroke();
    }
  }
}
