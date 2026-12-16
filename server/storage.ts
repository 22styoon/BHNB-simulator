// 수업 기록을 교사 컴퓨터의 폴더에 저장한다. 파일 하나가 수업 하나이고, 지우려면 파일을 지우면 된다.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomInt } from 'node:crypto';
import { join } from 'node:path';
import { isClassFile, type ClassFile } from './room';

const CURRENT = '지금 수업.json';
const SETTINGS = '설정.json';
const WAIT_MS = 1000;

const pad = (n: number) => String(n).padStart(2, '0');
export const stamp = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}${pad(d.getMinutes())}`;
const fileSafe = (s: string) => s.replace(/[\\/:*?"<>|\p{C}]+/gu, ' ').replace(/\s+/g, ' ').trim().replace(/\.+$/, '').slice(0, 40);

export class Storage {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private pending: (() => ClassFile) | null = null;
  /** 마지막 저장이 실패했으면 그 까닭 */
  problem = '';

  constructor(readonly dir: string) {
    mkdirSync(dir, { recursive: true });
  }

  private path(name: string): string {
    return join(this.dir, name);
  }
  /** 쓰다가 꺼져도 앞의 기록이 남도록 새 파일에 다 쓴 뒤 이름을 바꾼다 */
  private write(name: string, text: string): void {
    const tmp = this.path(`${name}.tmp`);
    writeFileSync(tmp, text);
    try {
      renameSync(tmp, this.path(name));
    } catch {
      // 백신 프로그램이 잠깐 잡고 있을 때
      writeFileSync(this.path(name), text);
      rmSync(tmp, { force: true });
    }
  }
  private free(base: string): string {
    for (let i = 1; ; i++) {
      const name = i === 1 ? `${base}.json` : `${base} (${i}).json`;
      if (!existsSync(this.path(name))) return name;
    }
  }

  /** 끝내지 않은 수업이 있으면 이어서 쓴다 */
  load(): ClassFile | undefined {
    if (!existsSync(this.path(CURRENT))) return undefined;
    try {
      const file = JSON.parse(readFileSync(this.path(CURRENT), 'utf8')) as unknown;
      if (isClassFile(file)) return file;
    } catch {
      /* 아래에서 따로 남긴다 */
    }
    renameSync(this.path(CURRENT), this.path(this.free(`읽지 못한 기록 ${stamp(new Date())}`)));
    return undefined;
  }

  schedule(get: () => ClassFile): void {
    this.pending = get;
    this.timer ??= setTimeout(() => this.flush(), WAIT_MS);
  }
  flush(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    const get = this.pending;
    if (!get) return;
    this.pending = null;
    try {
      this.write(CURRENT, JSON.stringify(get()));
      this.problem = '';
    } catch (err) {
      this.problem = (err as Error).message;
      this.pending = get;
    }
  }

  /** 수업을 마친다. keep이면 날짜와 이름을 붙여 남기고 파일 이름을 돌려준다 */
  finish(file: ClassFile, keep: boolean): string | null {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.pending = null;
    let name: string | null = null;
    if (keep) {
      name = this.free(fileSafe(`${stamp(new Date(file.cls.startedAt))} ${file.cls.title || '수업'}`));
      this.write(name, JSON.stringify(file));
    }
    rmSync(this.path(CURRENT), { force: true });
    return name;
  }

  /** 관리자 번호. 처음 켤 때 정하고 다음에도 같은 번호를 쓴다 */
  pin(): string {
    try {
      const saved = (JSON.parse(readFileSync(this.path(SETTINGS), 'utf8')) as { pin?: unknown }).pin;
      if (typeof saved === 'string' && /^\d{6}$/.test(saved)) return saved;
    } catch {
      /* 아직 없음 */
    }
    const pin = String(randomInt(0, 1_000_000)).padStart(6, '0');
    this.write(SETTINGS, JSON.stringify({ pin }, null, 2));
    return pin;
  }
}
