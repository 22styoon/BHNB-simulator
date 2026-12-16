// 인터넷 수업의 저장소 (Durable Object 안의 SQLite).
// 학생과 기록을 한 줄씩 나눠 두고, 달라진 줄만 쓴다: 무료 한도가 '쓴 줄 수'로 매겨지고 한 줄의 크기에도 한도가 있다.
import type { LabRecord } from '../src/education/lab-report';
import type { MissionRun } from '../src/education/mission-types';
import type { ClassFile } from '../server/room';
import type { HallFile } from './hall';

/** SqlStorage에서 쓰는 것만 (시험에서는 node:sqlite로 대신한다) */
export interface Sql {
  exec(query: string, ...args: (string | number)[]): { toArray(): Record<string, unknown>[] };
}

type StudentRow = ClassFile['students'][number];

/** 다음 소식이 오면 다시 채워지는 칸은 바뀌어도 쓰지 않는다 */
const steady = ({ lastSeen: _a, idleSec: _b, hidden: _c, screen: _d, stageSince: _e, runs: _f, labs: _g, ...s }: StudentRow) => JSON.stringify(s);

export class Store {
  /** 지금 저장되어 있는 것의 표시 */
  private saved = new Map<string, string>();

  constructor(private sql: Sql) {}

  private get ready(): boolean {
    return this.sql.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'hall'").toArray().length > 0;
  }
  /** 수업을 열 때만 표를 만든다. 없는 코드를 두드린 요청이 저장소를 차지하지 않게 */
  create(): void {
    this.sql.exec('CREATE TABLE IF NOT EXISTS hall (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID');
    this.sql.exec('CREATE TABLE IF NOT EXISTS student (id TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID');
    this.sql.exec('CREATE TABLE IF NOT EXISTS record (student TEXT NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL, v TEXT NOT NULL, PRIMARY KEY (student, id)) WITHOUT ROWID');
  }

  load(): HallFile | null {
    this.saved.clear();
    if (!this.ready) return null;
    const head = this.sql.exec("SELECT v FROM hall WHERE k = 'head'").toArray()[0];
    if (!head) return null;
    const file = JSON.parse(String(head.v)) as HallFile;
    this.saved.set('head', String(head.v));
    const students = new Map<string, StudentRow>();
    for (const row of this.sql.exec('SELECT id, v FROM student').toArray()) {
      const s = { ...(JSON.parse(String(row.v)) as StudentRow), runs: [], labs: [] };
      students.set(String(row.id), s);
      this.saved.set(`s|${s.id}`, steady(s));
    }
    for (const row of this.sql.exec('SELECT student, id, kind, v FROM record').toArray()) {
      const s = students.get(String(row.student));
      if (!s) continue;
      const rec = JSON.parse(String(row.v)) as MissionRun | LabRecord;
      if (row.kind === 'run') s.runs.push(rec as MissionRun);
      else s.labs.push(rec as LabRecord);
      this.saved.set(`r|${s.id}|${String(row.id)}`, rec.updatedAt);
    }
    return { ...file, room: { ...file.room, students: [...students.values()].sort((a, b) => a.joinedAt - b.joinedAt) } };
  }

  /** 달라진 줄만 쓰고, 쓴 줄 수를 돌려준다 */
  save(file: HallFile): number {
    let written = 0;
    const keep = new Set(['head']);
    const { students, ...room } = file.room;
    // 강사·조교의 마지막 소식은 늘 바뀌므로 한 시간 단위로만 적는다
    const head = JSON.stringify({ ...file, staff: file.staff.map((s) => ({ ...s, lastSeen: Math.max(s.joinedAt, Math.floor(s.lastSeen / 3600_000) * 3600_000) })), room: { ...room, students: [] } });
    if (this.saved.get('head') !== head) {
      this.sql.exec("INSERT OR REPLACE INTO hall (k, v) VALUES ('head', ?)", head);
      this.saved.set('head', head);
      written++;
    }
    for (const s of students) {
      const key = `s|${s.id}`;
      keep.add(key);
      const mark = steady(s);
      if (this.saved.get(key) !== mark) {
        this.sql.exec('INSERT OR REPLACE INTO student (id, v) VALUES (?, ?)', s.id, JSON.stringify({ ...s, runs: [], labs: [] }));
        this.saved.set(key, mark);
        written++;
      }
      const put = (kind: 'run' | 'lab', id: string, rec: MissionRun | LabRecord) => {
        const k = `r|${s.id}|${id}`;
        keep.add(k);
        if (this.saved.get(k) === rec.updatedAt) return;
        this.sql.exec('INSERT OR REPLACE INTO record (student, id, kind, v) VALUES (?, ?, ?, ?)', s.id, id, kind, JSON.stringify(rec));
        this.saved.set(k, rec.updatedAt);
        written++;
      };
      for (const r of s.runs) put('run', r.runId, r);
      for (const r of s.labs) put('lab', r.recordId, r);
    }
    for (const key of [...this.saved.keys()]) {
      if (keep.has(key)) continue;
      const [kind, student, id] = key.split('|');
      if (kind === 's') this.sql.exec('DELETE FROM student WHERE id = ?', student);
      else this.sql.exec('DELETE FROM record WHERE student = ? AND id = ?', student, id);
      this.saved.delete(key);
      written++;
    }
    return written;
  }
}
