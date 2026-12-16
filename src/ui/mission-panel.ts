// 미션 패널: 컨트롤러를 읽어 단계 화면을 그리고, 학생 조작을 컨트롤러에 넘긴다.
// 지금 단계만 그린다 (다음 단계의 피드백·해설을 미리 그려 두고 숨기지 않는다).
import { fmtAz } from '../engine/coord-arcs';
import { ownCharCount } from '../education/evaluator';
import { SIDE_KO, meridianReading, missionTarget } from '../education/geometry';
import type { MissionController } from '../education/mission-controller';
import type { Choice, ConcludeStage, ExperimentStage, PredictStage, ReflectStage, Stage, TransferStage, VerifyStage } from '../education/mission-types';
import { copyText, downloadFile, exportFileName, runsFile, runsToCsv } from '../education/record';
import { snapToMeridian } from '../views/mission-overlay';
import type { SkyView } from '../views/sky-view';
import { h } from './dom';

const $ = (id: string) => document.getElementById(id)!;

/** 확인 대화상자 (브라우저 기본 confirm 대신, 글자 크기와 단추 이름을 정할 수 있게) */
function askConfirm(text: string, ok: string, cancel: string): Promise<boolean> {
  return new Promise((resolve) => {
    const okBtn = h('button', { class: 'primary', type: 'button' }, ok);
    const cancelBtn = h('button', { type: 'button' }, cancel);
    const dlg = h('dialog', { class: 'mission-confirm', 'aria-label': '확인' }, h('p', {}, text), h('div', { class: 'm-row' }, okBtn, cancelBtn));
    document.body.append(dlg);
    const done = (v: boolean) => {
      resolve(v);
      dlg.close();
      dlg.remove();
    };
    // [수업 모드] 선생님이 다른 활동을 열면 열려 있던 대화상자를 닫는다: 취소로 본다
    dlg.addEventListener('close', () => done(false), { once: true });
    okBtn.addEventListener('click', () => done(true));
    cancelBtn.addEventListener('click', () => done(false));
    dlg.addEventListener('cancel', (e) => {
      e.preventDefault();
      done(false);
    });
    dlg.showModal();
    cancelBtn.focus();
  });
}

const STEPPER = [
  { key: 'predict', label: '예측' },
  { key: 'experiment', label: '실험' },
  { key: 'verify', label: '검증' },
  { key: 'reflect', label: '수정' },
  { key: 'record', label: '기록' },
];
const stepperKey = (k: Stage['kind']) => (k === 'transfer' || k === 'conclude' ? 'reflect' : k);

export interface MissionPanelDeps {
  /** main.ts의 화면 크기 맞추기 (패널이 열리고 닫힐 때) */
  resize(): void;
  /** [학생 모드] 마지막 화면에 보일 전송 상태. null이면 평소처럼 파일 저장을 안내한다 */
  sentNote(): string | null;
  /** 활동 고르기 화면으로 */
  home(): void;
}

export function setupMissionPanel(ctl: MissionController, skyView: SkyView, deps: MissionPanelDeps): { sync(): void } {
  const panel = $('mission-panel');
  const bar = $('mission-bar');
  const live = h('p', { class: 'sr-only', 'aria-live': 'polite' });
  document.body.append(live);
  let builtKey = '';
  let update: () => void = () => {};
  let lastActive: string | null = null;
  let status = '';

  // ---------- 미션 막대 ----------
  $('mission-exit').addEventListener('click', async () => {
    const r = ctl.run;
    if (r && r.status === 'in-progress') {
      const ok = await askConfirm('지금까지 한 내용은 이 컴퓨터에 저장돼요. 미션에서 나갈까요? 나중에 이어서 할 수 있어요.', '나가기', '계속하기');
      if (!ok) return;
    }
    ctl.exit('button');
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') ctl.noteHidden();
  });

  // ---------- 천구 누르기·키보드 ----------
  const onPoint = (x: number, y: number) => {
    const st = ctl.stage;
    const snapPx = st?.kind === 'predict' ? st.input.snapPx : 28;
    const s = snapToMeridian(skyView.projectSphere, x, y, snapPx);
    if (!s) {
      status = '분홍 선(자오선) 가까이를 눌러 주세요.';
      update();
      return;
    }
    status = '';
    ctl.placeMarker(s.m);
  };
  skyView.canvas.addEventListener('keydown', (e) => {
    const v = ctl.sphereView();
    if (v?.pointer !== 'meridian') return;
    const r = ctl.run!;
    const cur = ctl.stage?.kind === 'predict' ? r.prediction.m : r.experiment.tapM;
    const base = cur ?? 90;
    let next: number | null = null;
    const step = e.shiftKey ? 5 : 1;
    if (e.key === 'ArrowRight') next = cur === null ? 90 : base + step;
    else if (e.key === 'ArrowLeft') next = cur === null ? 90 : base - step;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = 180;
    if (next === null) return;
    e.preventDefault();
    ctl.placeMarker(next);
  });

  // ---------- 공통 조각 ----------
  const t = (s: string) => ctl.t(s);
  const para = (text: string, cls = '') => h('p', { class: cls }, text);
  const facts = (items: { label: string; value: string }[]) =>
    h('dl', { class: 'm-facts' }, ...items.flatMap((f) => [h('dt', {}, t(f.label)), h('dd', {}, t(f.value))]));
  const definitions = () => {
    const m = ctl.mission!;
    return h('div', { class: 'm-defs' }, ...m.definitions.map((d) => h('p', {}, h('b', {}, d.term), ` ${d.text}`)));
  };
  const chips = (options: Choice[], selected: string | null, onPick: (id: string) => void, label: string, disabled = false) => {
    const group = h('div', { class: 'm-chips', role: 'radiogroup', 'aria-label': label });
    for (const o of options) {
      const b = h('button', { type: 'button', role: 'radio', 'aria-checked': String(o.id === selected), class: o.id === selected ? 'on' : '', disabled }, t(o.text));
      b.addEventListener('click', () => onPick(o.id));
      group.append(b);
    }
    return group;
  };
  const textArea = (value: string, placeholder: string, onInput: (v: string) => void, label: string) => {
    const ta = h('textarea', { rows: 3, maxlength: 500, placeholder, 'aria-label': label }) as HTMLTextAreaElement;
    ta.value = value;
    let timer = 0;
    ta.addEventListener('input', () => {
      clearTimeout(timer);
      timer = window.setTimeout(() => onInput(ta.value), 250);
    });
    ta.addEventListener('change', () => {
      clearTimeout(timer);
      onInput(ta.value);
    });
    return ta;
  };
  const starterChips = (starters: string[], ta: HTMLTextAreaElement, onUse: (text: string) => void) =>
    h(
      'div',
      { class: 'm-starters' },
      h('span', { class: 'hint' }, '시작 문장 (누르면 붙어요):'),
      ...starters.map((s) => {
        const b = h('button', { type: 'button', class: 'plain' }, t(s));
        b.addEventListener('click', () => {
          ta.value = (ta.value.trim() ? ta.value.trimEnd() + ' ' : '') + t(s);
          ta.focus();
          onUse(ta.value);
        });
        return b;
      }),
    );
  const primary = (label: string, onClick: () => void) => {
    const b = h('button', { type: 'button', class: 'primary wide' }, label);
    b.addEventListener('click', onClick);
    return b;
  };
  const feedback = (text: string, tone: 'ok' | 'warn' | 'info') =>
    h('p', { class: `m-feedback ${tone}`, role: 'status' }, h('span', { 'aria-hidden': 'true' }, tone === 'ok' ? '✓ ' : tone === 'warn' ? '! ' : '· '), text);

  // ---------- 단계별 화면 ----------
  function buildIntro(body: HTMLElement, actions: HTMLElement): () => void {
    const st = ctl.stage as Extract<Stage, { kind: 'intro' }>;
    const name = h('input', { type: 'text', maxlength: 20, autocomplete: 'off', id: 'm-learner' }) as HTMLInputElement;
    body.append(
      h('h2', {}, t(st.title)),
      para(t(st.lead)),
      facts(st.facts),
      definitions(),
      h('ul', { class: 'm-howto' }, ...st.howTo.map((x) => h('li', {}, t(x)))),
    );
    // 이름 칸은 아래 고정 영역에 둔다: 설명이 길어 스크롤이 생겨도 '시작하기'가 왜 꺼져 있는지 보이게
    if (ctl.learner) {
      name.value = ctl.learner;
      actions.append(h('p', { class: 'm-name' }, h('b', {}, ctl.learner), ' 이름으로 기록해요.'));
    } else actions.append(h('label', { class: 'm-name', for: 'm-learner' }, '이름 또는 번호 (기록에만 쓰여요)'), name);
    const note = h('p', { class: 'hint', 'aria-live': 'polite' });
    actions.append(note);
    const btns = h('div', { class: 'm-col' });
    actions.append(btns);
    const refresh = () => {
      btns.replaceChildren();
      note.textContent = '';
      const learner = name.value.trim();
      const prev = learner ? ctl.inProgressFor(learner) : null;
      if (prev) {
        note.textContent = ctl.learner ? '하던 기록이 있어요. 이어서 하세요.' : `${learner} 이름으로 하던 기록이 있어요. 내 기록이 맞으면 이어서 하세요.`;
        btns.append(primary('이어서 하기', () => ctl.resume(prev.runId)));
        const again = h('button', { type: 'button', class: 'wide' }, '처음부터 다시');
        again.addEventListener('click', async () => {
          if (await askConfirm('처음부터 다시 하면 하던 기록은 ‘중단’으로 남아요. 다시 시작할까요?', '다시 시작', '취소')) ctl.begin(learner);
        });
        btns.append(again);
        return;
      }
      if (learner && ctl.completedFor(learner)) note.textContent = '이미 완료한 기록이 있어요. 다시 하면 새 기록이 만들어져요.';
      const b = primary(learner && ctl.completedFor(learner) ? '다시 하기' : '시작하기', () => ctl.begin(learner));
      b.disabled = !learner;
      btns.append(b);
    };
    name.addEventListener('input', refresh);
    name.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && name.value.trim()) btns.querySelector<HTMLButtonElement>('button.primary')?.click();
    });
    refresh();
    return () => {};
  }

  function buildPredict(body: HTMLElement, actions: HTMLElement): () => void {
    const st = ctl.stage as PredictStage;
    const r = ctl.run!;
    const line = h('p', { class: 'm-status', 'aria-live': 'polite' });
    const slider = h('input', { type: 'range', min: 0, max: 180, step: 1, 'aria-label': '자오선 위 위치' }) as HTMLInputElement;
    slider.addEventListener('input', () => ctl.placeMarker(+slider.value));
    const scale = h('div', { class: 'm-scale', 'aria-hidden': 'true' }, h('span', {}, '남점'), h('span', {}, '천정'), h('span', {}, '북점'));
    const after = h('div', { class: 'm-after' });
    const ta = textArea(r.prediction.text, st.explain.placeholder, (v) => ctl.setPrediction({ text: v }), st.explain.prompt);
    const basisBox = h('div');
    const confBox = h('div');
    after.append(
      h('h3', {}, st.basis.prompt),
      basisBox,
      h('h3', {}, st.explain.prompt),
      ta,
      h('h3', {}, st.confidence.prompt),
      confBox,
    );
    body.append(h('p', { class: 'm-prompt' }, t(st.prompt)), facts(st.facts), definitions(), para(st.hint, 'hint'), line, slider, scale, after);
    const missing = h('ul', { class: 'm-missing' });
    const submit = primary('예측 제출하기', async () => {
      if (ctl.predictionMissing().length) return;
      if (await askConfirm(st.confirm, '제출', '취소')) {
        if (ctl.submitPrediction()) live.textContent = '예측을 제출했어요. 실험 단계예요.';
      }
    });
    actions.append(para(st.submitNote, 'hint'), missing, submit);
    let renderedBasis = '';
    return () => {
      const p = ctl.run!.prediction;
      const m = p.m;
      if (status) line.textContent = status;
      else if (m === null) line.textContent = '아직 표시하지 않았어요.';
      else if (Math.abs(m - 90) < st.input.zenithGapDeg) line.textContent = '천정에 너무 가까워요. 북쪽이나 남쪽으로 조금 더 옮겨 주세요.';
      else {
        const rd = meridianReading(m);
        line.textContent = `내 표시: ${SIDE_KO[rd.side]}쪽 하늘 · 지평선에서 약 ${Math.round(rd.altDeg)}° 위`;
      }
      slider.value = String(m ?? 90);
      slider.classList.toggle('unset', m === null);
      slider.setAttribute('aria-valuetext', line.textContent ?? '');
      after.hidden = m === null;
      const key = `${p.basis}|${p.confidence}`;
      if (key !== renderedBasis) {
        renderedBasis = key;
        basisBox.replaceChildren(chips(st.basis.options, p.basis, (id) => ctl.setPrediction({ basis: id }), st.basis.prompt));
        confBox.replaceChildren(chips(st.confidence.options, p.confidence, (id) => ctl.setPrediction({ confidence: p.confidence === id ? null : id }), st.confidence.prompt));
      }
      const miss = ctl.predictionMissing();
      missing.replaceChildren(...miss.map((x) => h('li', {}, x)));
      submit.disabled = miss.length > 0;
    };
  }

  function buildExperiment(body: HTMLElement, actions: HTMLElement): () => void {
    const st = ctl.stage as ExperimentStage;
    const r = ctl.run!;
    const idx = r.experiment.step;
    const step = st.steps[idx];
    const rec = ctl.stepRecord()!;
    body.append(
      para(st.intro),
      h(
        'ol',
        { class: 'm-checklist' },
        ...st.steps.map((s, i) => h('li', { class: i < idx ? 'done' : i === idx ? 'now' : '' }, i < idx ? `✓ ${s.title}` : s.title)),
      ),
      h('h3', {}, step.title),
    );
    const fb = h('div');
    const task = step.task;
    let refreshTask: () => void = () => {};
    if (task.kind === 'tap') {
      body.append(h('p', { class: 'm-prompt' }, t(task.prompt)), para('천구를 누르거나 아래 막대로 흰 고리를 옮긴 뒤 확인하세요.', 'hint'));
      const slider = h('input', { type: 'range', min: 0, max: 180, step: 1, 'aria-label': '자오선 위 위치' }) as HTMLInputElement;
      slider.addEventListener('input', () => ctl.placeMarker(+slider.value));
      const check = h('button', { type: 'button', class: 'wide' }, '이 위치로 확인하기');
      check.addEventListener('click', () => ctl.checkTap());
      body.append(slider, h('div', { class: 'm-scale', 'aria-hidden': 'true' }, h('span', {}, '남점'), h('span', {}, '천정'), h('span', {}, '북점')), check);
      refreshTask = () => {
        const run = ctl.run!;
        slider.value = String(run.experiment.tapM ?? 90);
        slider.disabled = rec.done;
        check.disabled = rec.done || run.experiment.tapM === null;
      };
    } else if (task.kind === 'probe') {
      body.append(h('p', { class: 'm-prompt' }, t(task.prompt)));
      const out = h('output', {});
      const slider = h('input', { type: 'range', min: task.decMin, max: task.decMax, step: 1, 'aria-label': task.label }) as HTMLInputElement;
      slider.addEventListener('input', () => ctl.setProbe(+slider.value));
      const submit = h('button', { type: 'button', class: 'wide' }, task.submit);
      submit.addEventListener('click', () => ctl.submitProbe());
      body.append(
        h('label', { class: 'row col' }, h('span', {}, task.label, ' ', out), slider),
        h('div', { class: 'm-scale', 'aria-hidden': 'true' }, h('span', {}, `${task.decMin}°`), h('span', {}, `+${(task.decMin + task.decMax) / 2}°`), h('span', {}, `+${task.decMax}°`)),
        submit,
      );
      refreshTask = () => {
        const dec = ctl.run!.experiment.probeDec;
        slider.value = String(dec);
        const text = `${dec >= 0 ? '+' : '−'}${Math.abs(dec)}°`;
        out.textContent = text;
        slider.setAttribute('aria-valuetext', `${task.label} ${text}`);
        slider.disabled = rec.done;
        submit.disabled = rec.done;
        if (rec.answers.length) out.textContent += ` · 기록: ${rec.answers.map((a) => `${+a >= 0 ? '+' : ''}${a}°`).join(', ')}`;
      };
    } else {
      if (step.button && !r.experiment.revealed) {
        const b = h('button', { type: 'button', class: 'wide' }, step.button);
        b.addEventListener('click', () => ctl.reveal());
        body.append(b);
      } else {
        body.append(h('p', { class: 'm-prompt' }, t(task.prompt)), chips(task.options, (rec.answers[0] as string) ?? null, (id) => ctl.chooseStep(id), '고르기', rec.done));
      }
    }
    body.append(fb);
    if (rec.done) actions.append(primary(idx < st.steps.length - 1 ? '다음 실험' : st.next, () => ctl.nextStep()));
    return () => {
      refreshTask();
      const rr = ctl.stepRecord()!;
      fb.replaceChildren();
      if (rr.done) fb.append(feedback(t(rr.ok ? step.onSuccess : step.onGiveUp), rr.ok ? 'ok' : 'info'));
      else if (rr.tries > 0 && step.onMiss) fb.append(feedback(`${t(step.onMiss)} (남은 기회 ${step.maxTries - rr.tries}번)`, 'warn'));
      if (status) fb.append(para(status, 'hint'));
    };
  }

  function buildVerify(body: HTMLElement, actions: HTMLElement): () => void {
    const st = ctl.stage as VerifyStage;
    const r = ctl.run!;
    const res = r.result!;
    const match = res.verdict === 'match';
    const fbText = ctl.t((r.prediction.basis && st.feedback[res.verdict].byBasis[r.prediction.basis]) || st.feedback[res.verdict].default);
    body.append(
      h('p', { class: `m-headline ${match ? 'ok' : 'warn'}` }, h('span', { 'aria-hidden': 'true' }, match ? '✓ ' : '↻ '), st.headline[res.verdict]),
      para(t(st.identity), 'm-identity'),
      h(
        'table',
        { class: 'm-table' },
        h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', {}, '내 예측'), h('th', {}, '실제 (계산값)'))),
        h('tbody', {}, ...st.table.map((row) => h('tr', {}, h('th', {}, row.label), h('td', {}, t(row.predicted)), h('td', {}, t(row.actual))))),
      ),
      para(t(st.separationLine), 'hint'),
      match && res.separationDeg <= st.closeTolDeg ? para(st.closeLine, 'hint') : '',
      para(fbText, 'm-feedback-text'),
      h('h3', {}, '설명'),
      h('ol', { class: 'm-explain' }, ...st.explain.map((x) => h('li', {}, t(x)))),
      h('div', { class: 'm-key' }, h('i', { class: 'sw eq', 'aria-hidden': 'true' }), h('i', { class: 'sw pv', 'aria-hidden': 'true' }), h('b', {}, '핵심 '), t(st.keyIdea)),
    );
    actions.append(primary(st.next, () => ctl.next()));
    return () => {};
  }

  function buildReflect(body: HTMLElement, actions: HTMLElement): () => void {
    const st = ctl.stage as ReflectStage;
    const r = ctl.run!;
    const prompt = r.result?.verdict === 'mismatch' ? st.prompt.mismatch : r.reflection.required ? st.prompt.matchRequired : st.prompt.matchOptional;
    const ta = textArea(r.reflection.text, '', (v) => ctl.setReflection(v), prompt);
    body.append(h('p', { class: 'm-prompt' }, prompt), starterChips(st.starters, ta, (v) => ctl.setReflection(v, true)), ta);
    const count = h('p', { class: 'hint' });
    const next = primary(st.next, () => ctl.next());
    actions.append(count, next);
    return () => {
      const n = ownCharCount(ctl.run!.reflection.text, st.starters.map(t));
      count.textContent = ctl.run!.reflection.required ? (n >= st.minChars ? '좋아요. [다음]을 누르세요.' : `내가 쓴 글자 ${n}자 · ${st.minChars}자 이상 써 주세요.`) : '';
      next.disabled = !ctl.reflectionOk();
    };
  }

  function buildTransfer(body: HTMLElement, actions: HTMLElement): () => void {
    const st = ctl.stage as TransferStage;
    const r = ctl.run!;
    body.append(h('p', { class: 'm-prompt' }, t(st.prompt)));
    if (!r.transfer.submitted) {
      const box = h('div');
      body.append(box);
      const submit = primary('제출하기', () => ctl.submitTransfer());
      actions.append(submit);
      return () => {
        const tr = ctl.run!.transfer;
        box.replaceChildren(
          chips(st.options, tr.choice, (id) => ctl.setTransfer({ choice: id as 'north' | 'south' }), '하늘 고르기'),
          h('h3', {}, st.basis.prompt),
          chips(st.basis.options, tr.basis, (id) => ctl.setTransfer({ basis: id }), st.basis.prompt),
        );
        submit.disabled = !tr.choice || !tr.basis;
      };
    }
    const match = r.transfer.verdict === 'match';
    body.append(
      para(`내 답: ${SIDE_KO[r.transfer.choice!]}쪽 하늘`, 'hint'),
      h('p', { class: `m-headline ${match ? 'ok' : 'warn'}` }, h('span', { 'aria-hidden': 'true' }, match ? '✓ ' : '↻ '), match ? '맞았어요!' : '예측과 달랐어요.'),
      para(t(st.feedback[r.transfer.verdict!])),
    );
    actions.append(primary(st.next, () => ctl.next()));
    return () => {};
  }

  function buildConclude(body: HTMLElement, actions: HTMLElement): () => void {
    const st = ctl.stage as ConcludeStage;
    const c = ctl.run!.conclusion;
    body.append(h('p', { class: 'm-prompt' }, t(st.prompt)));
    const last = c.attempts[c.attempts.length - 1];
    if (c.done) {
      body.append(
        para(`내 답: ${st.options.find((o) => o.id === last.option)?.text ?? ''}`, 'hint'),
        feedback(t(last.correct ? st.feedback.correct : st.feedback.final), last.correct ? 'ok' : 'info'),
      );
      actions.append(primary(st.finish, () => ctl.finish()));
      return () => {};
    }
    if (last) body.append(feedback(t(st.feedback.retry[last.option] ?? st.feedback.final), 'warn'));
    const box = h('div');
    const ta = textArea(c.text, '', (v) => ctl.setConclusion({ text: v }), st.explain.prompt);
    body.append(box, h('h3', {}, st.explain.prompt), starterChips(st.starters, ta, (v) => ctl.setConclusion({ text: v, usedStarter: true })), ta);
    const count = h('p', { class: 'hint' });
    const submit = primary('제출하기', () => ctl.submitConclusion());
    actions.append(count, submit);
    return () => {
      const cc = ctl.run!.conclusion;
      box.replaceChildren(chips(st.options, cc.option, (id) => ctl.setConclusion({ option: id }), '답 고르기'));
      const n = ownCharCount(cc.text, st.starters.map(t));
      count.textContent = n >= st.explain.minChars ? '' : `내가 쓴 글자 ${n}자 · ${st.explain.minChars}자 이상 써 주세요.`;
      submit.disabled = !ctl.conclusionReady();
    };
  }

  function buildRecord(body: HTMLElement, actions: HTMLElement): () => void {
    const st = ctl.stage as Extract<Stage, { kind: 'record' }>;
    const m = ctl.mission!;
    const r = ctl.run!;
    const res = r.result!;
    const concl = m.stages.find((s) => s.kind === 'conclude') as ConcludeStage;
    const lastC = r.conclusion.attempts[r.conclusion.attempts.length - 1];
    const a = missionTarget(m, ctl.condition!, 'A');
    body.append(
      h('h2', {}, st.title),
      h(
        'div',
        { class: 'm-card' },
        h('p', { class: 'm-card-name' }, r.learner),
        h(
          'dl',
          {},
          h('dt', {}, '내 예측'),
          h('dd', {}, `${SIDE_KO[res.predicted.side]}쪽 하늘 · 고도 약 ${Math.round(res.predicted.altDeg)}°`),
          h('dt', {}, '실제'),
          h('dd', {}, `${SIDE_KO[res.actual.side]}쪽 하늘 · 고도 ${res.actual.altDeg.toFixed(1)}° · 방위각 ${fmtAz(a.azDeg, 1)}`),
          h('dt', {}, '결론'),
          h('dd', {}, lastC ? concl.options.find((o) => o.id === lastC.option)?.text ?? '' : ''),
        ),
      ),
      h('div', { class: 'm-goal' }, h('b', {}, '이 미션의 목표 '), m.goal),
      para(deps.sentNote() === null ? st.note : st.classNote ?? '', 'hint'),
    );
    const msg = h('p', { class: 'hint', 'aria-live': 'polite' });
    const learnerRuns = () => ctl.learnerRuns();
    const save = primary('선생님께 낼 파일 저장 (.json)', () => {
      const name = exportFileName(m.id, r.learner, 'json');
      const ok = downloadFile(name, JSON.stringify(runsFile(m.id, r.learner, learnerRuns()), null, 2), 'application/json');
      msg.textContent = ok ? `저장했어요: ${name}` : '파일을 저장하지 못했어요. [기록 복사하기]를 눌러 주세요.';
    });
    const copy = h('button', { type: 'button', class: 'wide' }, '기록 복사하기');
    copy.addEventListener('click', async () => {
      const ok = await copyText(JSON.stringify(runsFile(m.id, r.learner, learnerRuns())));
      msg.textContent = ok ? '복사했어요. 선생님이 알려 준 곳에 붙여 넣으세요.' : '복사하지 못했어요. 선생님께 화면을 보여 주세요.';
    });
    const csvBtn = h('button', { type: 'button' }, '표로 저장 (CSV)');
    csvBtn.addEventListener('click', () => {
      const name = exportFileName(m.id, r.learner, 'csv');
      const ok = downloadFile(name, runsToCsv(m, learnerRuns()), 'text/csv;charset=utf-8');
      msg.textContent = ok ? `저장했어요: ${name}` : '파일을 저장하지 못했어요.';
    });
    const secs = r.finishedAt ? Math.round((Date.parse(r.finishedAt) - Date.parse(r.startedAt)) / 1000) : 0;
    const table = h(
      'details',
      { class: 'm-details' },
      h('summary', {}, '표로 보기'),
      h(
        'dl',
        { class: 'm-facts' },
        h('dt', {}, '첫 예측'),
        h('dd', {}, r.prediction.firstM === null ? '' : `${SIDE_KO[meridianReading(r.prediction.firstM).side]}쪽 하늘`),
        h('dt', {}, '실험'),
        h('dd', {}, ['find-equator', 'zenith-probe', 'dec-arc'].map((id) => (r.experiment.steps[id]?.ok ? '✓' : '·')).join(' ')),
        h('dt', {}, '고친 생각'),
        h('dd', {}, r.reflection.text || '(쓰지 않음)'),
        h('dt', {}, '도전'),
        h('dd', {}, r.transfer.choice ? `${SIDE_KO[r.transfer.choice]}쪽 → ${r.transfer.verdict === 'match' ? '맞음' : '다름'}` : ''),
        h('dt', {}, '결론 설명'),
        h('dd', {}, lastC?.text ?? ''),
        h('dt', {}, '걸린 시간'),
        h('dd', {}, `${Math.floor(secs / 60)}분 ${secs % 60}초`),
      ),
      csvBtn,
    );
    const again = h('button', { type: 'button' }, '다시 하기');
    again.addEventListener('click', () => ctl.restart());
    const leave = h('button', { type: 'button', class: 'm-leave' }, '다른 활동 고르기');
    leave.addEventListener('click', () => {
      ctl.exit('button');
      deps.home();
    });
    if (deps.sentNote() !== null) {
      // [수업 모드] 기록은 선생님 컴퓨터로 이미 갔다. 파일은 연결이 끊겼을 때 쓰도록 남겨 둔다
      const sent = h('p', { class: 'm-sent', role: 'status' });
      actions.append(sent);
      save.classList.remove('primary');
      save.textContent = '내 기록 파일로 저장 (.json)';
      copy.hidden = true;
      actions.append(save, msg, table, h('div', { class: 'm-row' }, again, leave));
      return () => {
        sent.textContent = deps.sentNote() ?? '';
      };
    }
    actions.append(save, copy, msg, table, h('div', { class: 'm-row' }, again, leave));
    return () => {};
  }

  const BUILDERS: Record<Stage['kind'], (b: HTMLElement, a: HTMLElement) => () => void> = {
    intro: buildIntro,
    predict: buildPredict,
    experiment: buildExperiment,
    verify: buildVerify,
    reflect: buildReflect,
    transfer: buildTransfer,
    conclude: buildConclude,
    record: buildRecord,
  };

  /** 화면 구조가 바뀌는 전환만 다시 만든다 (글을 쓰는 중에 글칸이 다시 만들어지지 않게) */
  function structureKey(): string {
    const st = ctl.stage!;
    const r = ctl.run;
    const parts = [ctl.activeId, st.id, r?.runId ?? '', ctl.learner ?? ''];
    if (st.kind === 'experiment' && r) {
      const rec = ctl.stepRecord()!;
      parts.push(String(r.experiment.step), String(r.experiment.revealed), String(rec.done));
    }
    if (st.kind === 'transfer' && r) parts.push(String(r.transfer.submitted));
    if (st.kind === 'conclude' && r) parts.push(String(r.conclusion.attempts.length), String(r.conclusion.done));
    return parts.join('|');
  }

  function build(): void {
    const st = ctl.stage!;
    const r = ctl.run;
    const head = h('div', { class: 'm-head' });
    const stepper = h('ol', { class: 'm-stepper', 'aria-label': '미션 단계' });
    const cur = STEPPER.findIndex((s) => s.key === stepperKey(st.kind));
    STEPPER.forEach((s, i) => {
      let label = s.label;
      if (s.key === 'reflect' && i === cur) label += ` ${['reflect', 'transfer', 'conclude'].indexOf(st.kind) + 1}/3`;
      stepper.append(h('li', { class: i === cur ? 'now' : cur >= 0 && i < cur ? 'done' : '', 'aria-current': i === cur ? 'step' : undefined }, i < cur && cur >= 0 ? `✓ ${label}` : label));
    });
    const reset = h('button', { type: 'button', class: 'plain', title: '천구 모형을 처음 방향으로' }, '처음 방향으로');
    reset.addEventListener('click', () => ctl.resetView());
    head.append(stepper, reset);
    const nodes: Node[] = [head];
    if (r?.prediction.submittedAt && r.prediction.m !== null) {
      const rd = meridianReading(r.prediction.m);
      nodes.push(h('p', { class: 'm-chip' }, `내 예측: ${SIDE_KO[rd.side]}쪽 하늘 · 고도 약 ${Math.round(rd.altDeg)}°`));
    }
    if (!ctl.persistent) nodes.push(feedback('이 기기에는 기록을 저장할 수 없어요. 끝나면 꼭 파일로 저장하세요.', 'warn'));
    const body = h('div', { class: 'm-body' });
    const actions = h('div', { class: 'm-actions' });
    nodes.push(body, actions);
    panel.replaceChildren(...nodes);
    update = BUILDERS[st.kind](body, actions);
    panel.scrollTop = 0;
  }

  function sync(): void {
    const id = ctl.activeId;
    const on = !!id;
    document.body.toggleAttribute('data-mission', on);
    if (on) document.body.dataset.mission = id!;
    bar.hidden = !on;
    panel.hidden = !on;
    document.querySelectorAll<HTMLButtonElement>('[data-module]').forEach((b) => (b.disabled = on));
    ($('site-button') as HTMLButtonElement).disabled = on;
    if (id !== lastActive) {
      lastActive = id;
      builtKey = '';
      status = '';
      requestAnimationFrame(deps.resize);
    }
    if (!on) {
      skyView.setMission(null, null);
      panel.replaceChildren();
      return;
    }
    $('mission-bar-title').textContent = ctl.mission!.title;
    const view = ctl.sphereView();
    skyView.setMission(view, onPoint);
    const key = structureKey();
    if (key !== builtKey) {
      builtKey = key;
      status = '';
      build();
    }
    update();
  }

  ctl.onChange(sync);
  return { sync };
}
