import { STAR_NAMES } from '../engine/catalog';
import { DOUBLE_STARS } from '../engine/doubles';
import { BODY_INFO, BODIES, type BodyId } from '../engine/ephemeris';
import { PLEIADES_HIP } from '../engine/observation';
import { BARLOWS, DESIGNS, EYEPIECE_KIT, OBJECTIVES, TELESCOPE_PRESETS, type Objective, type Telescope } from '../engine/optics';
import { notify, type AppState } from '../state';

export const rows = (items: [string, string][]) =>
  `<dl class="readouts">${items.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;

export const metrics = (items: [string, string][]) =>
  items.map(([k, v]) => `<div><span>${k}</span><strong>${v}</strong></div>`).join('');

export const section = (heading: string, contents: string) =>
  `<section><h3>${heading}</h3>${contents}</section>`;

export function select(key: string, label: string, value: string, options: Record<string, string>) {
  return `<label class="row">${label}<select data-key="${key}">${Object.entries(options)
    .map(([id, name]) => `<option value="${id}" ${id === value ? 'selected' : ''}>${name}</option>`).join('')}</select></label>`;
}

export function range(key: string, label: string, value: number, min: number, max: number, step: number, unit: string) {
  return `<label class="row col">${label}<output>${value}${unit}</output>
    <input type="range" data-key="${key}" data-unit="${unit}" min="${min}" max="${max}" step="${step}" value="${value}" /></label>`;
}

export const button = (action: string, label: string, style = '') =>
  `<button data-action="${action}" class="${style}">${label}</button>`;

export const buttons = (...children: string[]) => `<div class="lab-buttons">${children.join('')}</div>`;

// 구경은 1 mm 간격(뉴턴식 114 mm, 카세그레인식 203 mm 같은 대표 구성도 슬라이더로 맞출 수 있게).
function scopeSliders(s: Telescope, visual: boolean) {
  return range('aperture', '구경 D', s.aperture, 40, 300, 1, ' mm')
    + range('focal', '유효 초점거리 F', s.focal, 300, 2400, 10, ' mm')
    + (visual ? range('eyepiece', '접안 초점거리 |f|', s.eyepiece, 3, 40, 1, ' mm')
      + range('apparent', '겉보기 시야', s.apparent, 30, 90, 5, '°') : '');
}

export const seeingControl = (s: Telescope) => range('seeing', '시상 · 대기 흐림', s.seeing, 0, 5, 0.1, '″');

/** 슬라이더로 모든 값을 고르는 장비 설정. 모듈 C 장비 탭은 visual=false(접안렌즈 없음)로 쓴다 */
export function scopeControls(s: Telescope, visual: boolean) {
  return select('design', '광학계', s.design, DESIGNS) + scopeSliders(s, visual) + seeingControl(s);
}

/** 망원경 대표 구성을 적용한다. 접안렌즈·바로 렌즈·시상은 그대로 둔다 */
export function applyScopePreset(s: Telescope, id: string): boolean {
  const p = TELESCOPE_PRESETS.find((x) => x.id === id);
  if (!p) return false;
  Object.assign(s, p.scope);
  return true;
}

/** 접안렌즈 상자에서 고른다. id('e10') 또는 초점거리('10') */
export function applyEyepiece(s: Telescope, id: string): boolean {
  const e = EYEPIECE_KIT.find((x) => x.id === id || String(x.focal) === id);
  if (!e) return false;
  s.eyepiece = e.focal;
  s.apparent = e.apparent;
  return true;
}

/** 장비 버튼(data-action) 처리: preset-<id>, ep-<id>, barlow-<배율>, obj-<대물렌즈>. 처리했으면 true */
export function equipmentAction(s: Telescope, action: string): boolean {
  const cut = action.indexOf('-');
  const kind = action.slice(0, cut), value = action.slice(cut + 1);
  if (kind === 'preset') return applyScopePreset(s, value);
  if (kind === 'ep') return applyEyepiece(s, value);
  if (kind === 'barlow' && (BARLOWS as readonly number[]).includes(+value)) {
    s.barlow = +value;
    return true;
  }
  if (kind === 'obj' && value in OBJECTIVES) {
    s.objective = value as Objective;
    return true;
  }
  return false;
}

/** 장비 버튼이 지금 장비와 같은지(켜짐 표시). 프리셋은 광학계·구경·초점거리로 비교한다 */
export function equipmentOn(s: Telescope, action: string): boolean {
  const cut = action.indexOf('-');
  const kind = action.slice(0, cut), value = action.slice(cut + 1);
  if (kind === 'preset') {
    const p = TELESCOPE_PRESETS.find((x) => x.id === value)?.scope;
    return !!p && p.design === s.design && p.aperture === s.aperture && p.focal === s.focal;
  }
  if (kind === 'ep') {
    const e = EYEPIECE_KIT.find((x) => x.id === value);
    return !!e && e.focal === s.eyepiece && e.apparent === s.apparent;
  }
  if (kind === 'barlow') return (s.barlow ?? 1) === +value;
  if (kind === 'obj') return (s.objective ?? 'achromat') === value;
  return false;
}

/** 접안렌즈 상자 버튼에 쓰는 배율(바로 렌즈 포함) */
export const kitMagnification = (s: Telescope, focal: number) => Math.round(s.focal * (s.barlow ?? 1) / focal) + '×';

/** 접안렌즈 상자에 없는 렌즈를 쓰고 있으면 지금 값을 알린다. 상자의 렌즈면 빈 글 */
export const eyepieceNote = (s: Telescope) => (EYEPIECE_KIT.some((e) => equipmentOn(s, 'ep-' + e.id)) ? ''
  : `지금 접안렌즈: ${s.eyepiece} mm, 겉보기 시야 ${s.apparent}° (직접 조절)`);

const chip = (s: Telescope, action: string, label: string, extra = '') => {
  const on = equipmentOn(s, action);
  return `<button data-action="${action}" class="chip${on ? ' on' : ''}" aria-pressed="${on}">${label}${extra}</button>`;
};

/**
 * 모듈 B의 장비 고르기: 대표 구성(칩), 광학계, 굴절식 대물렌즈, 접안렌즈 상자, 바로 렌즈.
 * 기존 슬라이더는 "직접 조절"에 접어 둔다. 시상은 장비가 아니라 하늘 상태라서 seeingControl로 따로 둔다.
 */
export function equipmentControls(s: Telescope, manualOpen: boolean, quick = '') {
  const refractor = s.design === 'kepler' || s.design === 'galileo';
  const label = (text: string) => `<p class="field-label">${text}</p>`;
  return label('망원경 대표 구성') + `<div class="chips">${TELESCOPE_PRESETS.map((p) => chip(s, 'preset-' + p.id, p.label)).join('')}</div>`
    + select('design', '광학계', s.design, DESIGNS)
    + (refractor ? label('대물렌즈') + `<div class="seg">${Object.entries(OBJECTIVES).map(([id, name]) => chip(s, 'obj-' + id, name)).join('')}</div>` : '')
    + label('접안렌즈 · 배율') + `<div class="kit">${EYEPIECE_KIT.map((e) =>
      chip(s, 'ep-' + e.id, e.focal + ' mm', `<small data-mag="${e.focal}">${kitMagnification(s, e.focal)}</small>`)).join('')}</div><p class="hint kit-note">${eyepieceNote(s)}</p>`
    + label('바로 렌즈') + `<div class="seg">${BARLOWS.map((b) => chip(s, 'barlow-' + b, b === 1 ? '없음' : b + '×')).join('')}</div>`
    + quick
    + `<details class="manual"${manualOpen ? ' open' : ''}><summary>직접 조절</summary>${scopeSliders(s, true)}</details>`;
}

/** 묶음(optgroup)이 있는 선택 상자. 빈 묶음은 그리지 않는다 */
export function groupedSelect(key: string, label: string, value: string, groups: [string, [string, string][]][]) {
  return `<label class="row">${label}<select data-key="${key}">${groups.filter(([, items]) => items.length)
    .map(([group, items]) => `<optgroup label="${group}">${items
      .map(([id, name]) => `<option value="${id}" ${id === value ? 'selected' : ''}>${name}</option>`).join('')}</optgroup>`)
    .join('')}</select></label>`;
}

// 대상 목록. 값은 'pair'·'field'(연습용), 'hip<번호>'(별), 천체 id. 같은 값은 한 묶음에만 둔다.
export function targetControl(state: AppState) {
  const sel = state.selection;
  const current = state.instrument.practice ?? (sel?.kind === 'star' ? 'hip' + sel.hip : sel?.id ?? 'pair');
  const listed = new Set<string>();
  const group = (name: string, items: [string, string][]): [string, [string, string][]] => {
    const fresh = items.filter(([id]) => !listed.has(id));
    for (const [id] of fresh) listed.add(id);
    return [name, fresh];
  };
  const groups = [
    group('연습용', [['pair', '모의 이중성'], ['field', '측광용 모의 별']]),
    group('이중성', DOUBLE_STARS.map((d) => ['hip' + d.hip, `${d.ko} (${d.constellation})`])),
    group('성단', [['hip' + PLEIADES_HIP, '플레이아데스 성단']]),
    group('태양계', BODIES.map((id) => [id, BODY_INFO[id].ko])),
    group('밝은 별', Object.entries(STAR_NAMES).map(([hip, name]) => ['hip' + hip, name])),
  ];
  if (sel?.kind === 'star' && !listed.has(current)) groups.push(group('고른 별', [[current, 'HIP ' + sel.hip]]));
  return groupedSelect('target', '대상', current, groups)
    + (current === 'pair' ? range('separation', '두 별의 각거리', state.instrument.separation, 0.5, 15, 0.1, '″') : '')
    + (current === 'field' ? range('magnitude', '별의 등급', state.instrument.magnitude, 8, 18, 0.1, ' 등급') : '');
}

// 두 모듈의 장비·대상 입력은 한 곳에서 갱신한다. 연습용 별은 A의 실제 천체 선택을 덮지 않는다.
export function updateInstrument(state: AppState, key: string, value: string) {
  const i = state.instrument;
  if (key === 'target') {
    if (value === 'pair' || value === 'field') i.practice = value;
    else {
      i.practice = null;
      state.selection = value.startsWith('hip') ? { kind: 'star', hip: +value.slice(3) } : { kind: 'body', id: value as BodyId };
      notify('selection');
    }
  } else if (key === 'separation' || key === 'magnitude') i[key] = +value;
  else if (key === 'design') i.scope.design = value as Telescope['design'];
  else if (key === 'objective' && value in OBJECTIVES) i.scope.objective = value as Objective;
  else if (key === 'barlow' && (BARLOWS as readonly number[]).includes(+value)) i.scope.barlow = +value;
  else if (key === 'aperture' || key === 'focal' || key === 'eyepiece' || key === 'apparent' || key === 'seeing') i.scope[key] = +value;
}

export function labLayout(root: HTMLElement, change: (key: string, value: string) => void, click: (action: string) => void) {
  root.classList.add('lab');
  root.innerHTML = `<section class="lab-main">
    <div class="lab-head"><div><h2></h2><p></p></div><div class="lab-actions"></div></div>
    <div class="lab-stage"></div><div class="lab-metrics"></div></section>
    <aside class="panel lab-controls" id="${root.id}-controls" aria-label="실습 조작"></aside>`;
  const find = (s: string) => root.querySelector<HTMLElement>(s)!;
  const panel = find('.lab-controls');
  // 조작 중 실습 화면을 다시 그려도 키보드 초점과 설정 위치를 잃지 않는다.
  function keepControl(el: HTMLElement, update: () => void) {
    const top = panel.scrollTop;
    const focused = document.activeElement === el;
    const selector = el.dataset.key ? `[data-key="${el.dataset.key}"]` : `[data-action="${el.dataset.action}"]`;
    update();
    if (!el.isConnected && !root.hidden) {
      const replacement = root.querySelector<HTMLElement>(selector);
      if (!replacement) return;
      panel.scrollTop = top;
      if (focused) replacement.focus({ preventScroll: true });
    }
  }
  root.addEventListener('click', (e) => {
    const el = (e.target as Element).closest<HTMLElement>('[data-action]');
    if (el) keepControl(el, () => click(el.dataset.action!));
  });
  root.addEventListener('input', (e) => {
    const el = e.target as HTMLInputElement;
    const key = el.dataset.key;
    if (!key) return;
    const out = el.closest('label')?.querySelector('output');
    if (out) out.textContent = el.value + el.dataset.unit;
    keepControl(el, () => change(key, el.value));
  });
  return {
    find, panel, stage: find('.lab-stage'), stats: find('.lab-metrics'),
    heading(title: string, note: string, actions: string) {
      if (find('.lab-head h2').textContent !== title) {
        root.scrollTop = 0;
        panel.scrollTop = 0;
      }
      find('.lab-head h2').textContent = title;
      find('.lab-head p').textContent = note;
      find('.lab-actions').innerHTML = actions;
    },
  };
}
