// 각 실습 모듈은 자기 작업 영역 안의 화면과 오른쪽 창을 스스로 만든다.
// A~C는 시계·관측지·고른 천체를 공유하고, D(모형 실험)의 각 실습은 자기만의 이상화 조건을 쓴다.

export type Navigate = (module: 'B' | 'C' | 'D', tab: string) => void;

export interface ModuleTab {
  id: string;
  label: string;
}

export interface ModuleController {
  /** 위쪽 탭 줄에 보일 이 모듈의 탭 (차례대로) */
  tabs: ModuleTab[];
  setTab(id: string): void;
  currentTab(): string;
  /** 모듈 화면이 보이게 될 때 / 가려질 때 */
  show(): void;
  hide(): void;
  /** 화면 크기가 바뀌었을 때 (보일 때만 불림) */
  resize(): void;
  /** 매 프레임 불림 (이 모듈이 보일 때만). dtSeconds = 지난 프레임부터 흐른 실제 시간(초) */
  render(dtSeconds: number): void;
  /** 지금 탭이 아래 관측 시계를 쓰는지. 없으면 쓴다 */
  usesClock?(): boolean;
  /** 지금 탭이 좁은 화면에서도 스크롤하지 않고 한 화면에 들어가는지 (끌기로 조작하는 화면) */
  fitsScreen?(): boolean;
  /** 이 학생이 남긴 상태를 지운다 (다음 학생이 쓸 때) */
  forget?(): void;
}

/** 모듈 D의 탭 하나 (자기 화면과 아래 시간 막대를 가진 독립 실습) */
export interface LabPage {
  show(): void;
  hide(): void;
  resize(): void;
  render(dtSeconds: number): void;
}
