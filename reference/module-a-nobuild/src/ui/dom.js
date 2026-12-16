// 작은 DOM 도우미

/** h('div', {class: 'x', onclick: fn}, '글자', childNode, ...) */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

/** 여러 단추 중 하나를 고르는 묶음. options: [{value, label, title}] */
export function segmented(options, value, onChange, { className = '' } = {}) {
  const wrap = h('div', { class: `seg ${className}`, role: 'group' });
  const buttons = options.map((o) => {
    const b = h('button', { type: 'button', title: o.title || '', onclick: () => onChange(o.value) }, o.label);
    b.dataset.value = o.value;
    wrap.append(b);
    return b;
  });
  wrap.set = (v) => buttons.forEach((b) => b.classList.toggle('on', b.dataset.value === String(v)));
  wrap.set(value);
  return wrap;
}

export function checkbox(label, checked, onChange, title = '') {
  const input = h('input', { type: 'checkbox', checked: !!checked, onchange: () => onChange(input.checked) });
  const el = h('label', { title }, input, h('span', {}, label));
  el.input = input;
  return el;
}

export function select(options, value, onChange, attrs = {}) {
  const el = h('select', { ...attrs, onchange: () => onChange(el.value) },
    options.map((o) => h('option', { value: o.value }, o.label)));
  el.value = value;
  return el;
}

export function slider({ min, max, step, value, onInput, label, format = (v) => v }) {
  const out = h('b', {}, format(value));
  const input = h('input', {
    type: 'range', min, max, step, value,
    oninput: () => {
      out.textContent = format(+input.value);
      onInput(+input.value);
    },
  });
  const el = h('label', { class: 'field' }, h('span', {}, h('span', {}, label), out), input);
  el.set = (v) => {
    input.value = v;
    out.textContent = format(v);
  };
  return el;
}
