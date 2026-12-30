// 미션 패널: 컨트롤러를 읽어 단계 화면을 그리고, 학생 조작을 컨트롤러에 넘긴다.
// 지금 단계만 그린다 (다음 단계의 피드백·해설을 미리 그려 두고 숨기지 않는다).
import { fmtAz, fmtSigned } from '../engine/coord-arcs';
import { horVecToAltAz } from '../engine/coords';
import { blankAnswer, filledSentence, fmtClock, regradeTry, sentenceParts, taskRetryText, tryText } from '../education/evaluator';
import { activityLabel } from '../classroom/activities';
import { SIDE_KO, compassKo, meridianReading, missionTarget } from '../education/geometry';
import type { MissionController } from '../education/mission-controller';
import type { Choice, ConcludeStage, ExperimentStage, PredictStage, Stage, TaskStage, TransferStage, VerifyStage } from '../education/mission-types';
import { copyText, downloadFile, exportFileName, runsFile, runsToCsv } from '../education/record';
import { snapToMeridian } from '../views/mission-overlay';
import { hueWords, onPalette } from '../views/palette';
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
  let shownPlace = '';
  let shownText = '';
  let status = '';

  // 천구 그림 아래: 선의 범례와, 돌려 본 모형을 되돌리는 단추
  const legend = h('div', { class: 'legend', id: 'mission-legend', role: 'group', 'aria-label': '범례' });
  const reset = h('button', { type: 'button', class: 'plain m-reset', title: '천구 모형을 처음 방향과 크기로' }, '처음 방향으로');
  reset.addEventListener('click', () => ctl.resetView());
  const foot = document.querySelector('#sky-pane .pane-foot')!;
  foot.before(legend);
  foot.querySelector('.zoom')!.before(reset);

  // ---------- 미션 막대 ----------
  $('mission-exit').addEventListener('click', async () => {
    const r = ctl.run;
    if (r && r.status === 'in-progress') {
      const ok = await askConfirm(ctl.persistent
        ? '미션에서 나갈까요? 지금까지 한 내용은 이 컴퓨터에 저장돼서 나중에 이어서 할 수 있어요.'
        : '미션에서 나갈까요? 이 컴퓨터에는 기록을 저장할 수 없어서, 이 창을 닫으면 지금까지 한 내용이 사라져요.', '나가기', '계속하기');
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
    if (ctl.sphereView()?.pointer === 'sphere') {
      const v = skyView.unprojectSphere(x, y);
      if (!v) {
        status = '천구(둥근 그림) 안을 눌러 주세요.';
        update();
        return;
      }
      status = '';
      const { az, alt } = horVecToAltAz(v);
      ctl.setTaskDraft({ point: [az, alt] });
      return;
    }
    const snapPx = st?.kind === 'predict' ? st.input.snapPx : 28;
    const s = snapToMeridian(skyView.projectSphere, x, y, snapPx);
    if (!s) {
      status = hueWords('눈금이 있는 검은 선(자오선) 가까이를 눌러 주세요.');
      update();
      return;
    }
    status = '';
    ctl.placeMarker(s.m);
  };
  skyView.canvas.addEventListener('keydown', (e) => {
    const v = ctl.sphereView();
    if (v?.pointer === 'sphere') {
      // 화살표: ←·→ 방위각, ↑·↓ 고도 (Shift를 누르면 크게)
      const p = ctl.taskRecord()?.draft.point ?? [180, 45];
      const d = e.shiftKey ? 10 : 2;
      const next: [number, number] | null =
        e.key === 'ArrowRight' ? [(p[0] + d) % 360, p[1]] : e.key === 'ArrowLeft' ? [(p[0] - d + 360) % 360, p[1]]
        : e.key === 'ArrowUp' ? [p[0], Math.min(90, p[1] + d)] : e.key === 'ArrowDown' ? [p[0], Math.max(-90, p[1] - d)] : null;
      if (!next) return;
      e.preventDefault();
      ctl.setTaskDraft({ point: next });
      return;
    }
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
  const t = (s: string) => hueWords(ctl.t(s));
  const para = (text: string, cls = '') => h('p', { class: cls }, hueWords(text));
  const facts = (items: { label: string; value: string }[]) =>
    h('dl', { class: 'm-facts' }, ...items.flatMap((f) => [h('dt', {}, t(f.label)), h('dd', {}, t(f.value))]));
  const definitions = () => {
    const m = ctl.mission!;
    return h('div', { class: 'm-defs' }, ...m.definitions.map((d) => h('p', {}, h('b', {}, d.term), ` ${hueWords(d.text)}`)));
  };
  /** 하나 고르기. right를 주면 채점 결과를 글로 붙인다 (답을 다 낸 뒤) */
  const chips = (options: Choice[], selected: string | null, onPick: (id: string) => void, label: string, disabled = false, right?: string) => {
    const group = h('div', { class: `m-chips chips${options.every((o) => t(o.text).length < 9) ? ' short' : ''}`, role: 'radiogroup', 'aria-label': label });
    for (const o of options) {
      const mine = o.id === selected;
      const mark = right === undefined ? '' : o.id === right ? (mine ? '맞음' : '정답') : mine ? '내 답' : '';
      const b = h('button', { type: 'button', role: 'radio', 'aria-checked': String(mine), class: `chip${mine ? ' on' : ''}${mark === '정답' ? ' right' : ''}`, disabled }, t(o.text), mark && h('span', { class: 'm-tag' }, mark));
      b.addEventListener('click', () => onPick(o.id));
      group.append(b);
    }
    return group;
  };
  const button = (cls: string) => (label: string, onClick: () => void) => {
    const b = h('button', { type: 'button', class: cls }, label);
    b.addEventListener('click', onClick);
    return b;
  };
  /** 이 화면에서 할 일 하나 */
  const primary = button('primary');
  /** 다음 화면으로 넘어가기만 하는 단추 */
  const next = button('next');
  const MISS = '맞지 않았어요.';
  const RETRY = '아직 맞지 않아요.';
  /** 낸 답에 대한 말. 맞고 틀림은 색이 아니라 앞머리 글(lead)로 알린다 */
  const feedback = (text: string, lead = '') => h('p', { class: 'm-feedback', role: 'status' }, lead && h('b', {}, `${lead} `), text);
  const meridianScale = () => h('div', { class: 'm-scale', 'aria-hidden': 'true' }, h('span', {}, '남점'), h('span', {}, '천정'), h('span', {}, '북점'));
  const explain = (lines: string[]) => [h('h3', {}, '설명'), h('ol', { class: 'm-explain' }, ...lines.map((x) => h('li', {}, t(x))))];
  const key = (color: string, shape: string, text: string) => h('span', {}, h('i', { class: `key ${shape}`, style: `--key:${color}` }), text);
  const keyIdea = (text: string, ...keys: Node[]) => h('div', { class: 'm-key' }, h('p', {}, h('b', {}, '핵심 '), t(text)), keys.length > 0 && h('div', { class: 'legend' }, ...keys));
  const [HORIZONTAL, EQUATORIAL, INK] = ['var(--horizontal)', 'var(--equatorial)', 'var(--text)'];
  const EQUATOR = () => key(EQUATORIAL, '', '천구 적도');
  const PRIME_VERTICAL = () => key(INK, 'thick', '동–천정–서 선');
  /** 지금 그려진 선만 적는다 */
  let legendArcs = '';
  function syncLegend(): void {
    const arcs = ctl.currentView()?.arcs ?? 'none';
    if (arcs === legendArcs) return;
    legendArcs = arcs;
    const has = (k: string) => arcs === k || arcs === 'both';
    legend.replaceChildren(
      h('span', {}, h('b', {}, '지평좌표'), key(HORIZONTAL, '', '지평선'), key(INK, '', '자오선'), PRIME_VERTICAL(),
        ...(has('altaz') ? [key(HORIZONTAL, 'thick', '방위각'), key(HORIZONTAL, 'double', '고도')] : [])),
      h('span', {}, h('b', {}, '적도좌표'), EQUATOR(), ...(has('radec') ? [key(EQUATORIAL, 'thick', '적경'), key(EQUATORIAL, 'double', '적위')] : [])),
    );
    requestAnimationFrame(deps.resize);
  }

  // ---------- 단계별 화면 ----------
  function buildIntro(body: HTMLElement, actions: HTMLElement): () => void {
    const st = ctl.stage as Extract<Stage, { kind: 'intro' }>;
    const name = h('input', { type: 'text', maxlength: 20, autocomplete: 'off', id: 'm-learner' }) as HTMLInputElement;
    body.append(
      para(t(st.lead)),
      facts(st.facts),
      definitions(),
      h('ul', { class: 'm-howto' }, ...st.howTo.map((x) => h('li', {}, t(x)))),
    );
    // 이름 칸은 아래 고정 영역에 둔다: 설명이 길어 스크롤이 생겨도 '시작하기'가 왜 꺼져 있는지 보이게
    const note = h('p', { class: 'hint', 'aria-live': 'polite' });
    const btns = h('div', { class: 'm-row' });
    if (ctl.learner) {
      name.value = ctl.learner;
      actions.append(h('p', { class: 'm-note' }, h('b', {}, ctl.learner), ' 이름으로 기록해요.'), btns, note);
    } else actions.append(h('label', { for: 'm-learner' }, '이름 또는 번호 (기록에만 쓰여요)'), name, btns, note);
    const refresh = () => {
      btns.replaceChildren();
      note.textContent = '';
      const learner = name.value.trim();
      const prev = learner ? ctl.inProgressFor(learner) : null;
      if (prev) {
        note.textContent = ctl.learner ? '하던 기록이 있어요. 이어서 하세요.' : `${learner} 이름으로 하던 기록이 있어요. 내 기록이 맞으면 이어서 하세요.`;
        btns.append(primary('이어서 하기', () => ctl.resume(prev.runId)));
        btns.append(button('')('처음부터 다시', async () => {
          if (await askConfirm('처음부터 다시 하면 하던 기록은 ‘중단’으로 남아요. 다시 시작할까요?', '다시 시작', '취소')) ctl.begin(learner);
        }));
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
    const line = h('p', { class: 'm-status', 'aria-live': 'polite' });
    const slider = h('input', { type: 'range', min: 0, max: 180, step: 1, 'aria-label': '자오선 위 위치' }) as HTMLInputElement;
    slider.addEventListener('input', () => ctl.placeMarker(+slider.value));
    const after = h('div');
    const basisBox = h('div');
    const confBox = h('div');
    after.append(h('h3', {}, st.basis.prompt), basisBox, h('h3', {}, st.confidence.prompt), confBox);
    body.append(h('p', { class: 'm-prompt' }, t(st.prompt)), facts(st.facts), definitions(), para(st.hint, 'hint'), line, slider, meridianScale(), after);
    const missing = h('ul', { class: 'm-missing' });
    const submit = primary('예측 제출하기', async () => {
      if (ctl.predictionMissing().length) return;
      if (await askConfirm(st.confirm, '제출', '취소')) {
        if (ctl.submitPrediction()) live.textContent = '예측을 제출했어요. 실험 단계예요.';
      }
    });
    actions.append(h('div', { class: 'm-note' }, para(st.submitNote, 'hint'), missing), submit);
    let renderedBasis = '';
    return () => {
      const p = ctl.run!.prediction;
      const m = p.m;
      if (status) line.textContent = status;
      else if (m === null) line.textContent = '아직 표시하지 않았어요.';
      else if (Math.abs(m - 90) < st.input.zenithGapDeg) line.textContent = '천정에 너무 가까워요.';
      else {
        const rd = meridianReading(m);
        line.textContent = `내 표시: ${SIDE_KO[rd.side]}쪽 하늘 · 지평선에서 약 ${Math.round(rd.altDeg)}° 위`;
      }
      slider.value = String(m ?? 90);
      slider.classList.toggle('unset', m === null);
      line.classList.toggle('set', !status && m !== null);
      slider.setAttribute('aria-valuetext', line.textContent ?? '');
      after.hidden = m === null;
      const key = `${p.basis}|${p.confidence}`;
      if (key !== renderedBasis) {
        renderedBasis = key;
        basisBox.replaceChildren(chips(st.basis.options, p.basis, (id) => ctl.setPrediction({ basis: id }), st.basis.prompt));
        confBox.replaceChildren(chips(st.confidence.options, p.confidence, (id) => ctl.setPrediction({ confidence: p.confidence === id ? null : id }), st.confidence.prompt));
      }
      const miss = ctl.predictionMissing();
      missing.replaceChildren(...miss.map((x) => h('li', {}, hueWords(x))));
      submit.disabled = miss.length > 0;
    };
  }

  function buildExperiment(body: HTMLElement, actions: HTMLElement): () => void {
    const st = ctl.stage as ExperimentStage;
    const r = ctl.run!;
    const idx = r.experiment.step;
    const step = st.steps[idx];
    const rec = ctl.stepRecord()!;
    const now = h('div', { class: 'm-step' });
    body.append(
      para(st.intro, 'hint'),
      h('ol', { class: 'm-steps' }, ...st.steps.map((s, i) =>
        h('li', i === idx ? { class: 'now', 'aria-current': 'step' } : { class: i < idx ? 'done' : '' }, s.title, i < idx && h('span', { class: 'm-tag' }, '마침'), i === idx && now))),
    );
    const task = step.task;
    let refreshTask: () => void = () => {};
    if (task.kind === 'tap') {
      now.append(h('p', { class: 'm-prompt' }, t(task.prompt)));
      if (!rec.done) {
        const slider = h('input', { type: 'range', min: 0, max: 180, step: 1, 'aria-label': '자오선 위 위치' }) as HTMLInputElement;
        slider.addEventListener('input', () => ctl.placeMarker(+slider.value));
        const check = primary('이 위치로 확인하기', () => ctl.checkTap());
        now.append(para('천구를 누르거나 아래 막대로 진분홍 고리를 옮긴 뒤 확인하세요.', 'hint'), slider, meridianScale());
        actions.append(check);
        refreshTask = () => {
          const { tapM } = ctl.run!.experiment;
          slider.value = String(tapM ?? 90);
          slider.classList.toggle('unset', tapM === null);
          check.disabled = tapM === null;
        };
      }
    } else if (task.kind === 'probe') {
      const signed = (d: number) => `${d < 0 ? '−' : d > 0 ? '+' : ''}${Math.abs(d)}°`;
      const out = h('output', {});
      const tried = h('p', { class: 'hint' });
      now.append(h('p', { class: 'm-prompt' }, t(task.prompt)));
      const label = h('label', { class: 'row col' }, h('span', {}, task.label), out);
      now.append(label);
      const slider = h('input', { type: 'range', min: task.decMin, max: task.decMax, step: 1, 'aria-label': task.label }) as HTMLInputElement;
      if (!rec.done) {
        slider.addEventListener('input', () => ctl.setProbe(+slider.value));
        label.append(slider);
        now.append(h('div', { class: 'm-scale', 'aria-hidden': 'true' }, ...[task.decMin, (task.decMin + task.decMax) / 2, task.decMax].map((d) => h('span', {}, signed(d)))));
        actions.append(primary(task.submit, () => ctl.submitProbe()));
      }
      now.append(tried);
      refreshTask = () => {
        const dec = ctl.run!.experiment.probeDec;
        slider.value = String(dec);
        out.textContent = signed(dec);
        slider.setAttribute('aria-valuetext', `${task.label} ${signed(dec)}`);
        const answers = ctl.stepRecord()!.answers.map((a) => signed(+a));
        tried.textContent = answers.length ? `내가 기록한 적위: ${answers.join(', ')}` : '';
      };
    } else if (step.button && !r.experiment.revealed) actions.append(primary(step.button, () => ctl.reveal()));
    else now.append(h('p', { class: 'm-prompt' }, t(task.prompt)), chips(task.options, (rec.answers[0] as string) ?? null, (id) => ctl.chooseStep(id), '고르기', rec.done));
    const fb = h('div');
    now.append(fb);
    if (rec.done) actions.append(next(idx < st.steps.length - 1 ? '다음 실험' : st.next, () => ctl.nextStep()));
    return () => {
      refreshTask();
      const rr = ctl.stepRecord()!;
      fb.replaceChildren();
      if (rr.done) fb.append(rr.ok ? feedback(t(step.onSuccess)) : feedback(t(step.onGiveUp), MISS));
      else if (rr.tries > 0 && step.onMiss) fb.append(feedback(`${t(step.onMiss)} (남은 기회 ${step.maxTries - rr.tries}번)`, RETRY));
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
      h('p', { class: 'm-headline' }, st.headline[res.verdict]),
      para(t(st.identity), 'm-prompt'),
      h(
        'table',
        { class: 'm-table' },
        h('thead', {}, h('tr', {}, h('th', {}, ''), h('th', {}, '내 예측'), h('th', {}, '실제 (계산값)'))),
        h('tbody', {}, ...st.table.map((row) => h('tr', {}, h('th', {}, row.label), h('td', {}, t(row.predicted)), h('td', {}, t(row.actual))))),
      ),
      para(t(st.separationLine), 'hint'),
      match && res.separationDeg <= st.closeTolDeg ? para(st.closeLine, 'hint') : '',
      para(fbText),
      ...explain(st.explain),
      keyIdea(st.keyIdea, EQUATOR(), PRIME_VERTICAL()),
    );
    actions.append(next(st.next, () => ctl.next()));
    return () => {};
  }

  function buildTask(body: HTMLElement, actions: HTMLElement): () => void {
    const st = ctl.stage as TaskStage;
    const rec = ctl.taskRecord()!;
    const done = rec.done;
    const a = st.answer;
    if (st.title) body.append(h('h3', {}, t(st.title)));
    body.append(h('p', { class: 'm-prompt' }, t(st.prompt)));
    if (st.facts?.length) body.append(facts(st.facts));
    if (st.hint && !done) body.append(para(t(st.hint), 'hint'));

    // 시각 막대와 읽은 값
    let refreshTime = () => {};
    if (st.time) {
      const tm = st.time;
      const out = h('output', {});
      const slider = h('input', { type: 'range', min: tm.from, max: tm.to, step: tm.step, 'aria-label': tm.label }) as HTMLInputElement;
      slider.addEventListener('input', () => ctl.setTaskTime(+slider.value));
      const reads = h('ul', { class: 'm-readouts', 'aria-live': 'polite' });
      body.append(
        h('label', { class: 'row col' }, h('span', {}, tm.label), out, slider),
        h('div', { class: 'm-scale', 'aria-hidden': 'true' }, ...tm.scale.map((x) => h('span', {}, x))),
        reads,
      );
      refreshTime = () => {
        slider.value = String(ctl.timeOffset());
        out.textContent = fmtClock(ctl.viewCondition()!, ctl.condition!);
        slider.setAttribute('aria-valuetext', out.textContent);
        reads.replaceChildren(
          ...ctl.readouts().map((rd) =>
            h('li', {}, `${rd.alias} 고도 `, h('b', {}, fmtSigned(rd.altDeg, 1), rd.altDeg < 0 && ' (지평선 아래)'), ` · ${compassKo(rd.azDeg)}쪽, 방위각 ${fmtAz(rd.azDeg, 0)}`),
          ),
        );
      };
    }

    // 답 고르기
    const answerBox = h('div', { class: 'm-answer' });
    body.append(answerBox);
    let refreshAnswer = () => {};
    const lastTry = rec.tries[rec.tries.length - 1];
    if (a.kind === 'choice') {
      refreshAnswer = () => {
        const d = ctl.taskRecord()!.draft;
        answerBox.replaceChildren(chips(a.options, done ? lastTry?.value ?? null : d.choice, (id) => ctl.setTaskDraft({ choice: id }), '답 고르기', done, done && !st.prediction ? a.correct : undefined));
      };
    } else if (a.kind === 'blanks') {
      // 문장 안에 고르기 칸을 넣는다. 틀린 칸은 고칠 때까지 표시해 둔다
      const wrongAt = new Set(!done && lastTry && !lastTry.ok ? regradeTry(ctl.mission!, ctl.condition!, st, lastTry.value)?.wrongBlanks ?? [] : []);
      const selects: Record<string, HTMLSelectElement> = {};
      const tags: Record<string, HTMLElement> = {};
      const sentence = h('p', { class: 'm-sentence' });
      for (const part of sentenceParts(a.sentence)) {
        if ('text' in part) {
          sentence.append(t(part.text));
          continue;
        }
        const id = part.blank;
        const b = a.blanks[id];
        const sel = h('select', { 'aria-label': `빈칸 ${Object.keys(a.blanks).indexOf(id) + 1}`, disabled: done }) as HTMLSelectElement;
        sel.add(new Option('고르세요', ''));
        for (const o of b.options) sel.add(new Option(t(o.text), o.id));
        sel.addEventListener('change', () => {
          wrongAt.delete(id);
          ctl.setTaskDraft({ blank: [id, sel.value] });
        });
        selects[id] = sel;
        tags[id] = h('span', { class: 'm-tag' }, done ? '틀림' : '다시');
        sentence.append(sel, tags[id]);
      }
      answerBox.append(sentence);
      if (done && !rec.ok) answerBox.append(para(`바른 문장: ${filledSentence(a, Object.fromEntries(Object.entries(a.blanks).map(([id, b]) => [id, b.correct])), t)}`));
      refreshAnswer = () => {
        const d = ctl.taskRecord()!.draft;
        for (const [id, sel] of Object.entries(selects)) {
          sel.value = d.blanks[id] ?? '';
          const wrong = done ? d.blanks[id] !== a.blanks[id].correct : wrongAt.has(id);
          tags[id].hidden = !wrong;
          sel.setAttribute('aria-invalid', String(wrong));
          sel.title = done && wrong ? `바른 말: ${t(blankAnswer(a.blanks[id]))}` : '';
        }
      };
    } else {
      const where = h('p', { class: 'm-status', 'aria-live': 'polite' });
      answerBox.append(where);
      if (!done) answerBox.append(para('천구를 누르면 그 자리에 진분홍 표시가 놓이고, 다시 누르면 옮겨져요. 끌면 천구가 돌아가요. 키보드로는 천구를 고른 뒤 ←·→(방위각), ↑·↓(고도) 키로 옮겨요.', 'hint'));
      refreshAnswer = () => {
        const p = ctl.taskRecord()!.draft.point;
        where.classList.toggle('set', !status && !!p);
        if (status) where.textContent = status;
        else if (!p) where.textContent = '아직 놓지 않았어요.';
        // 놓은 자리의 수치는 보여 주지 않는다 (숫자를 맞추는 문제가 되지 않게). 대강의 방향과 높이만
        else where.textContent = `놓은 곳: ${compassKo(p[0])}쪽 하늘, ${p[1] < 0 ? '지평선 아래' : p[1] < 25 ? '낮은 곳' : p[1] < 60 ? '중간 높이' : '높은 곳(천정 가까이)'}`;
      };
    }

    // 근거·자신감
    const basisBox = h('div');
    const confBox = h('div');
    if (st.basis && !done) body.append(h('h3', {}, t(st.basis.prompt)), basisBox);
    if (st.confidence && !done) body.append(h('h3', {}, t(st.confidence.prompt)), confBox);

    // 안내
    const fb = h('div');
    body.append(fb);
    if (done) {
      const basis = lastTry?.basis;
      const extra = basis ? st.feedback.basis?.[`${rec.ok ? 'ok' : 'miss'}:${basis}`] : undefined;
      if (a.kind === 'place' && lastTry?.sepDeg !== undefined) fb.append(para(`내가 놓은 곳과 실제 자리는 약 ${Math.round(lastTry.sepDeg)}° 떨어져 있어요.`, 'hint'));
      if (st.prediction) fb.append(feedback(t(st.feedback.final)));
      else {
        fb.append(rec.ok ? feedback(t(st.feedback.correct)) : feedback(t(st.feedback.final), MISS));
        if (extra) body.append(para(t(extra)));
      }
      if (st.explain?.length) body.append(...explain(st.explain));
      if (st.keyIdea) body.append(keyIdea(st.keyIdea));
      const last = ctl.isLastBeforeRecord() && !ctl.mission!.stages.some((s) => s.kind === 'conclude');
      actions.append(last ? primary('미션 완료', () => ctl.finishTasks()) : next(t(st.next), () => ctl.next()));
    } else {
      if (lastTry && !lastTry.ok) {
        const g = regradeTry(ctl.mission!, ctl.condition!, st, lastTry.value);
        const left = st.maxTries - rec.tries.length;
        fb.append(feedback(`${t(g ? taskRetryText(st, g) : st.feedback.retry)} (남은 기회 ${left}번)`, RETRY));
      }
      const missing = h('ul', { class: 'm-missing' });
      const submit = primary(st.maxTries === 1 ? '제출하기' : '답 확인하기', async () => {
        if (ctl.taskMissing().length) return;
        if (st.maxTries === 1 && !(await askConfirm('제출할까요? 제출한 뒤에는 바꿀 수 없어요.', '제출', '취소'))) return;
        const g = ctl.submitTask();
        if (g) live.textContent = st.prediction ? '제출했어요.' : g.ok ? '맞았어요.' : ctl.taskRecord()!.done ? '정답을 확인하세요.' : '다시 골라 보세요.';
      });
      const note = para(st.maxTries === 1 ? '제출하면 답을 바꿀 수 없어요.' : `기회는 ${st.maxTries}번이에요.`, 'hint');
      actions.append(h('div', { class: 'm-note' }, note, missing), submit);
      return () => {
        refreshTime();
        refreshAnswer();
        const d = ctl.taskRecord()!;
        if (st.basis) basisBox.replaceChildren(chips(st.basis.options, d.draft.basis, (id) => ctl.setTaskDraft({ basis: id }), t(st.basis.prompt)));
        if (st.confidence) confBox.replaceChildren(chips(st.confidence.options, d.confidence, (id) => ctl.setTaskDraft({ confidence: d.confidence === id ? null : id }), t(st.confidence.prompt)));
        const miss = ctl.taskMissing();
        missing.replaceChildren(...miss.map((x) => h('li', {}, hueWords(x))));
        submit.disabled = miss.length > 0;
      };
    }
    return () => {
      refreshTime();
      refreshAnswer();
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
      h('p', { class: 'm-headline' }, match ? '맞았어요.' : '예측과 달랐어요.'),
      para(t(st.feedback[r.transfer.verdict!])),
    );
    actions.append(next(st.next, () => ctl.next()));
    return () => {};
  }

  function buildConclude(body: HTMLElement, actions: HTMLElement): () => void {
    const st = ctl.stage as ConcludeStage;
    const c = ctl.run!.conclusion;
    body.append(h('p', { class: 'm-prompt' }, t(st.prompt)));
    const last = c.attempts[c.attempts.length - 1];
    const optText = (id?: string | null) => t(st.options.find((o) => o.id === id)?.text ?? '');
    const evText = (id?: string | null) => t(st.evidence.options.find((o) => o.id === id)?.text ?? '');
    if (c.done) {
      body.append(
        para(`내 답: ${optText(last.option)}`, 'hint'),
        last.evidence ? para(`근거: ${evText(last.evidence)}`, 'hint') : '',
        last.correct ? feedback(t(st.feedback.correct)) : feedback(t(st.feedback.final), last.option === 'unsure' ? '' : MISS),
      );
      actions.append(primary(st.finish, () => ctl.finish()));
      return () => {};
    }
    if (last) {
      const why = last.option !== st.correct ? st.feedback.retry[last.option] ?? st.feedback.final : (last.evidence && st.feedback.evidence[last.evidence]) || st.feedback.evidenceDefault;
      const lead = last.option === st.correct ? '근거를 다시 골라 보세요.' : last.option === 'unsure' ? '' : RETRY;
      body.append(feedback(`${t(why)} (남은 기회 ${st.maxAttempts - c.attempts.length}번)`, lead));
    }
    const box = h('div');
    const evBox = h('div');
    body.append(box, h('h3', {}, t(st.evidence.prompt)), evBox);
    const submit = primary('제출하기', () => ctl.submitConclusion());
    actions.append(submit);
    return () => {
      const cc = ctl.run!.conclusion;
      box.replaceChildren(chips(st.options, cc.option, (id) => ctl.setConclusion({ option: id }), '답 고르기'));
      evBox.replaceChildren(chips(st.evidence.options, cc.evidence ?? null, (id) => ctl.setConclusion({ evidence: id }), t(st.evidence.prompt)));
      submit.disabled = !ctl.conclusionReady();
    };
  }

  function buildRecord(body: HTMLElement, actions: HTMLElement): () => void {
    const st = ctl.stage as Extract<Stage, { kind: 'record' }>;
    const m = ctl.mission!;
    const r = ctl.run!;
    const res = r.result;
    const concl = m.stages.find((s) => s.kind === 'conclude') as ConcludeStage | undefined;
    const lastC = r.conclusion.attempts[r.conclusion.attempts.length - 1];
    const tasks = m.stages.filter((s): s is TaskStage => s.kind === 'task');
    const taskLine = (s: TaskStage) => {
      const tr = r.tasks?.[s.id];
      if (!tr?.tries.length) return '하지 않음';
      const n = tr.tries.length;
      if (s.prediction) return `${tryText(s, tr.tries[0].value, t)} → ${tr.ok ? '맞음' : '다름'}`;
      return tr.ok ? (n === 1 ? '한 번에 맞힘' : `${n}번째에 맞힘`) : '정답을 확인함';
    };
    const card: Node[] = [];
    if (res) {
      const predictStage = m.stages.find((s) => s.kind === 'predict') as PredictStage;
      const a = missionTarget(m, ctl.condition!, predictStage.target);
      card.push(
        h('dt', {}, '내 예측'),
        h('dd', {}, `${SIDE_KO[res.predicted.side]}쪽 하늘 · 고도 약 ${Math.round(res.predicted.altDeg)}°`),
        h('dt', {}, '실제'),
        h('dd', {}, `${SIDE_KO[res.actual.side]}쪽 하늘 · 고도 ${res.actual.altDeg.toFixed(1)}° · 방위각 ${fmtAz(a.azDeg, 1)}`),
      );
    }
    for (const s of tasks) card.push(h('dt', {}, s.label), h('dd', {}, taskLine(s)));
    if (concl) card.push(h('dt', {}, '결론'), h('dd', {}, lastC ? t(concl.options.find((o) => o.id === lastC.option)?.text ?? '') : ''));
    body.append(
      h('div', { class: 'm-card' }, h('h3', {}, st.title), h('p', { class: 'm-headline' }, r.learner), h('dl', { class: 'm-facts' }, ...card)),
      h('p', {}, h('b', {}, '이 미션의 목표 '), m.goal),
      para(deps.sentNote() === null ? st.note : st.classNote ?? '', 'hint'),
    );
    const msg = h('p', { class: 'hint', 'aria-live': 'polite' });
    const learnerRuns = () => ctl.learnerRuns();
    const save = primary('선생님께 낼 파일 저장 (.json)', () => {
      const name = exportFileName(m.id, r.learner, 'json');
      const ok = downloadFile(name, JSON.stringify(runsFile(m.id, r.learner, learnerRuns()), null, 2), 'application/json');
      msg.textContent = ok ? `저장했어요: ${name}` : `파일을 저장하지 못했어요. ${copy.hidden ? '선생님께 알려 주세요.' : '[기록 복사하기]를 눌러 주세요.'}`;
    });
    const copy = h('button', { type: 'button' }, '기록 복사하기');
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
    const experiment = m.stages.find((s) => s.kind === 'experiment') as ExperimentStage | undefined;
    const rows: Node[] = [];
    const row = (k: string, v: string) => rows.push(h('dt', {}, k), h('dd', {}, v));
    if (r.prediction.firstM !== null) row('첫 예측', `${SIDE_KO[meridianReading(r.prediction.firstM).side]}쪽 하늘`);
    if (experiment) row('실험', `${experiment.steps.length}가지 가운데 ${experiment.steps.filter((s) => r.experiment.steps[s.id]?.ok).length}가지 맞힘`);
    for (const s of tasks) {
      const tr = r.tasks?.[s.id];
      const lastTry = tr?.tries[tr.tries.length - 1];
      row(s.label, lastTry ? `${tryText(s, lastTry.value, t)} (${tr!.ok ? '맞음' : '다름'})` : '');
    }
    if (r.transfer.choice) row('도전', `${SIDE_KO[r.transfer.choice]}쪽 → ${r.transfer.verdict === 'match' ? '맞음' : '다름'}`);
    if (concl && lastC) row('결론의 근거', lastC.text);
    row('걸린 시간', `${Math.floor(secs / 60)}분 ${secs % 60}초`);
    body.append(h('details', { class: 'm-details' }, h('summary', {}, '표로 보기'), h('dl', { class: 'm-facts' }, ...rows), csvBtn));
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
      // 맨 위의 [내 기록 파일로 저장]은 모든 활동의 기록을 담는다. 이 단추는 이 미션만 담는다
      save.textContent = '이 미션 기록만 저장 (.json)';
      copy.hidden = true;
      actions.append(msg, h('div', { class: 'm-row' }, save, again, leave));
      return () => {
        sent.textContent = deps.sentNote() ?? '';
      };
    }
    actions.append(save, msg, h('div', { class: 'm-row' }, copy, again, leave));
    return () => {};
  }

  const BUILDERS: Record<Stage['kind'], (b: HTMLElement, a: HTMLElement) => () => void> = {
    intro: buildIntro,
    predict: buildPredict,
    experiment: buildExperiment,
    verify: buildVerify,
    task: buildTask,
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
    if (st.kind === 'task' && r) {
      const rec = ctl.taskRecord()!;
      parts.push(String(rec.tries.length), String(rec.done));
    }
    if (st.kind === 'conclude' && r) parts.push(String(r.conclusion.attempts.length), String(r.conclusion.done));
    return parts.join('|');
  }

  function build(): void {
    const st = ctl.stage!;
    const r = ctl.run;
    const stepper = h('ol', { class: 'm-stepper', 'aria-label': '미션 단계' });
    const items = ctl.stepper();
    const cur = items.findIndex((it) => it.ids.includes(st.id));
    items.forEach((it, i) => {
      const part = i === cur && it.ids.length > 1 ? ` ${it.ids.indexOf(st.id) + 1}/${it.ids.length}` : '';
      const done = i < cur;
      stepper.append(h('li', { class: i === cur ? 'now' : done ? 'done' : '', 'aria-current': i === cur ? 'step' : undefined }, it.label + part, done && h('span', { class: 'sr-only' }, ' 마침')));
    });
    const nodes: Node[] = [h('div', { class: 'm-head' }, h('h2', {}, ctl.mission!.title), stepper)];
    if (r?.prediction.submittedAt && r.prediction.m !== null) {
      const rd = meridianReading(r.prediction.m);
      nodes.push(h('p', { class: 'm-mine' }, `내 예측: ${SIDE_KO[rd.side]}쪽 하늘 · 고도 약 ${Math.round(rd.altDeg)}°`));
    }
    if (!ctl.persistent) nodes.push(para('이 컴퓨터에는 기록을 저장할 수 없어요. 끝나면 꼭 파일로 저장하세요.', 'm-warn'));
    const body = h('div', { class: 'm-body' });
    const actions = h('div', { class: 'm-actions' });
    nodes.push(body, actions);
    panel.replaceChildren(...nodes);
    update = BUILDERS[st.kind](body, actions);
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
    // 질문은 패널의 제목이다. 막대에는 활동 고르기에 적은 짧은 이름을 쓴다
    $('mission-bar-title').textContent = activityLabel(`mission/${id}`).split(' · ').pop()!;
    syncLegend();
    const view = ctl.sphereView();
    skyView.setMission(view, onPoint);
    const key = structureKey();
    if (key !== builtKey) {
      builtKey = key;
      status = '';
      build();
    }
    update();
    // 단계가 바뀌면 처음부터 읽고, 답을 낸 뒤에는 그 답에 대한 말이 보이게 한다
    const said = panel.querySelector('.m-feedback, .m-body > .m-headline');
    const text = said?.textContent ?? '';
    const place = `${id}|${ctl.stage!.id}|${ctl.stage!.kind === 'experiment' ? ctl.run!.experiment.step : ''}`;
    if (place !== shownPlace) $('panel').scrollTop = 0;
    else if (text && text !== shownText) said!.scrollIntoView({ block: 'nearest' });
    shownPlace = place;
    shownText = text;
  }

  ctl.onChange(sync);
  // 글에 적힌 선의 색 이름이 바뀐다. 고른 답은 ctl이 갖고 있고, 여기에만 있는 것은 쓰다 만 이름뿐이다
  onPalette(() => {
    if (!ctl.activeId) return;
    const learner = () => panel.querySelector<HTMLInputElement>('#m-learner');
    const typed = learner()?.value;
    builtKey = '';
    sync();
    if (!typed || !learner()) return;
    learner()!.value = typed;
    learner()!.dispatchEvent(new Event('input'));
  });
  return { sync };
}
