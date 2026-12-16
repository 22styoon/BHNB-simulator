// 수업 모드 시험용 모의 기록. 미션 컨트롤러로 실제로 만들어서 형식이 늘 맞는다.
import type { HostUi } from '../src/education/app-snapshot';
import { MissionController, type MissionHost } from '../src/education/mission-controller';
import type { MissionRun } from '../src/education/mission-types';
import { memoryStorage } from '../src/education/record';
import { createState } from '../src/state';

/** 별 A를 m°에 예측하고 stageId까지 간 기록 */
export function sampleRun(learner: string, stageId = 'record', m = 130, patch: Partial<MissionRun> = {}): MissionRun {
  const state = createState();
  let ui: HostUi = { panelOpen: true, settingsOpen: false };
  const host: MissionHost = {
    state, setModule: (id) => void (state.module = id), moduleTab: () => null, getUi: () => ui, setUi: (v) => void (ui = v), sessionId: 's-test', appVersion: 'test',
  };
  const c = new MissionController(host, memoryStorage(), memoryStorage());
  c.enter('coord-01');
  c.begin(learner);
  c.debugJump(stageId, m);
  return { ...structuredClone(c.run!), learner, ...patch };
}
