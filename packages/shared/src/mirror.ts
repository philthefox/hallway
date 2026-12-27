import { ACTIONS, type ActionContext, type ActionName } from './actions.ts';
import type { Ack } from './protocol.ts';
import { RecordStore, type MemberRecord, type Patch } from './records.ts';

interface Pending { tx: number; name: ActionName; args: any }

/**
 * The client's copy of the server state plus the actions the server has not confirmed yet.
 * `confirmed` is exactly what the server sent. `view` is confirmed with the pending actions replayed.
 */
export class Mirror {
  readonly confirmed = new RecordStore();
  private overlay = new Map<string, MemberRecord>();
  private pending: Pending[] = [];
  private nextTx = 1;
  selfId = '';
  rollbacks = 0;

  constructor(private ctx: () => ActionContext | null) {}

  reset(): void {
    this.confirmed.clear();
    this.overlay.clear();
    this.pending = [];
  }

  loadSnapshot(records: Record<string, any[]>): void {
    for (const [type, list] of Object.entries(records)) {
      for (const rec of list) this.confirmed.apply(['add', type as any, rec.id, rec]);
    }
    this.replay();
  }

  /** Transaction id for an action that only the server can execute. */
  serverTx(): number { return this.nextTx++; }

  /** Applies a predictable action locally. Returns the transaction id to send, or 0 when not ready. */
  act(name: ActionName, args: any): number {
    const ctx = this.ctx();
    const self = this.member(this.selfId);
    if (!ctx || !self) return 0;
    const tx = this.nextTx++;
    this.pending.push({ tx, name, args });
    this.applyToOverlay(ACTIONS[name].predict(ctx, self, args));
    return tx;
  }

  applyDelta(patches: Patch[], acks: Ack[]): void {
    const before = this.member(this.selfId);
    for (const p of patches) this.confirmed.apply(p);
    for (const [tx] of acks) {
      const i = this.pending.findIndex(p => p.tx === tx);
      if (i >= 0) this.pending.splice(i, 1);
    }
    this.replay();
    const after = this.member(this.selfId);
    if (before && after && (before.x !== after.x || before.y !== after.y)) this.rollbacks++;
  }

  member(id: string): MemberRecord | undefined {
    return this.overlay.get(id) ?? this.confirmed.get('member', id);
  }

  members(): MemberRecord[] {
    const out: MemberRecord[] = [];
    for (const m of this.confirmed.table('member').values()) out.push(this.overlay.get(m.id) ?? m);
    return out;
  }

  get pendingCount(): number { return this.pending.length; }

  private replay(): void {
    this.overlay.clear();
    const ctx = this.ctx();
    if (!ctx) return;
    for (const p of this.pending) {
      const self = this.member(this.selfId);
      if (!self) return;
      this.applyToOverlay(ACTIONS[p.name].predict(ctx, self, p.args));
    }
  }

  private applyToOverlay(patches: Patch[]): void {
    for (const p of patches) {
      if (p[0] !== 'set' || p[1] !== 'member') continue;
      const base = this.member(p[2]);
      if (base) this.overlay.set(p[2], { ...base, [p[3]]: p[4] });
    }
  }
}
