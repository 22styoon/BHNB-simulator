import { el, text } from '../charts/svg';
import { RAD, wrap360 } from '../engine/coords';
import type { AppState } from '../state';

/** 북쪽을 0°로 두고 시야의 방위각을 읽고 조절한다. */
export function setupCompass(sky: AppState['sky']) {
  const rose = document.querySelector<SVGSVGElement>('#compass')!;
  const azimuth = document.getElementById('bearing-az')!;
  const altitude = document.getElementById('bearing-alt')!;
  const heading = document.getElementById('sky-heading')!;
  const ticks = Array.from({ length: 72 }, (_, i) => el('path', {
    d: 'M0 -54V-' + (i % 3 ? 50 : 46),
    transform: 'rotate(' + 5 * i + ')',
    'stroke-width': i % 9 ? 1 : 2,
  }));
  rose.innerHTML = [
    el('circle', { r: 56, fill: 'none', stroke: 'currentColor', 'stroke-width': 0.8 }),
    el('g', { stroke: 'currentColor' }, ticks),
    el('path', { d: 'M-44 0H44M0 -44V44', stroke: 'currentColor', 'stroke-opacity': 0.35 }),
    el('g', { fill: 'currentColor', 'text-anchor': 'middle' }, [
      text(0, -61, '북'), text(67, 5, '동'), text(0, 72, '남'), text(-67, 5, '서'),
    ]),
    el('g', { class: 'needle' }, [
      el('path', { d: 'M0 -48L8 0H-8Z', fill: 'var(--copper)' }),
      el('path', { d: 'M0 41L8 0H-8Z', fill: 'currentColor' }),
      el('circle', { r: 4, fill: 'var(--panel)' }),
    ]),
  ].join('');
  const needle = rose.querySelector('.needle')!;
  function point(event: PointerEvent) {
    const { x, y, width, height } = rose.getBoundingClientRect();
    const dx = event.clientX - x - width / 2;
    const dy = y + height / 2 - event.clientY;
    if (Math.hypot(dx, dy) > 5) {
      sky.center[0] = wrap360(Math.atan2(dx, dy) * RAD);
      render();
    }
  }
  rose.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    rose.setPointerCapture(e.pointerId);
    point(e);
  });
  rose.addEventListener('pointermove', e => {
    if (rose.hasPointerCapture(e.pointerId)) point(e);
  });
  rose.addEventListener('keydown', e => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const angle = sky.center[0];
    const step = e.shiftKey ? 15 : 1;
    const actions: Record<string, number> = {
      ArrowLeft: angle - step, ArrowDown: angle - step,
      ArrowRight: angle + step, ArrowUp: angle + step, Home: 0, End: 359,
    };
    if (!Object.hasOwn(actions, e.key)) return;
    e.preventDefault();
    sky.center[0] = wrap360(Math.round(actions[e.key]));
    render();
  });

  let lastAz = NaN;
  let lastAlt = NaN;
  function render() {
    const [az, alt] = sky.center;
    if (sky.frame !== 'horizon' || (az === lastAz && alt === lastAlt)) return;
    lastAz = az;
    lastAlt = alt;
    const a = (Math.round(az * 10) / 10 % 360).toFixed(1);
    const h = (alt > 0 ? '+' : '') + alt.toFixed(1);
    needle.setAttribute('transform', 'rotate(' + az + ')');
    rose.setAttribute('aria-valuenow', a);
    rose.setAttribute('aria-valuetext', a + '도');
    azimuth.textContent = a + '°';
    altitude.textContent = h + '°';
    heading.textContent = '방위각 ' + a + '°  ·  고도 ' + h + '°';
  }
  return render;
}
