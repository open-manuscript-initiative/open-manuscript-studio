import { randomBytes } from 'node:crypto';

export const WORKSTATION_QUEUE_MAX = 8;
export const WORKSTATION_QUEUE_WAIT_MS = 90_000;
export const WORKSTATION_QUEUE_GRANT_MS = 10_000;
type Reservation = { token: string; timer: ReturnType<typeof setTimeout> };
type Waiter = {
  grant: (token: string) => void;
  expire: () => void;
  timer: ReturnType<typeof setTimeout>;
};

/** FIFO, single-use, short-lived admission permits. No document data, job
 * paths, filenames, user identities or credentials are stored here.
 * All methods are synchronous on the Node event loop.
 */
export class WorkstationAdmissionQueue {
  private waiting: Waiter[] = [];
  private reservation: Reservation | null = null;
  private readonly waitMs: number;
  private readonly grantMs: number;
  private readonly busy: () => boolean;

  constructor(busy: () => boolean, waitMs = WORKSTATION_QUEUE_WAIT_MS,
    grantMs = WORKSTATION_QUEUE_GRANT_MS) {
    this.busy = busy; this.waitMs = waitMs; this.grantMs = grantMs;
  }

  get waitingCount() { return this.waiting.length; }
  get reserved() { return this.reservation !== null; }
  get blocksDirect() { return this.reserved || this.waiting.length > 0; }

  enqueue(grant: (token: string) => void, expire: () => void): (() => void) | null {
    if (this.waiting.length >= WORKSTATION_QUEUE_MAX) return null;
    const waiter: Waiter = { grant, expire, timer: setTimeout(() => {
      if (this.remove(waiter)) { expire(); this.pump(); }
    }, this.waitMs) };
    waiter.timer.unref();
    this.waiting.push(waiter);
    // Caller attaches disconnect handling before invoking pump.
    return () => { if (this.remove(waiter)) this.pump(); };
  }

  private remove(waiter: Waiter): boolean {
    const index = this.waiting.indexOf(waiter);
    if (index < 0) return false;
    this.waiting.splice(index, 1);
    clearTimeout(waiter.timer);
    return true;
  }

  pump() {
    if (this.busy() || this.reservation || !this.waiting.length) return;
    const next = this.waiting.shift()!;
    clearTimeout(next.timer);
    const token = randomBytes(32).toString('hex');
    const timer = setTimeout(() => { this.release(token); }, this.grantMs);
    timer.unref();
    this.reservation = { token, timer };
    next.grant(token);
  }

  matches(token: string | undefined): boolean {
    return token !== undefined && this.reservation?.token === token;
  }

  /** Caller sets its busy flag synchronously before consuming a permit. */
  consume(token: string): boolean {
    if (!this.matches(token)) return false;
    clearTimeout(this.reservation!.timer);
    this.reservation = null;
    return true;
  }

  release(token: string): boolean {
    if (!this.consume(token)) return false;
    this.pump();
    return true;
  }

  close() {
    if (this.reservation) clearTimeout(this.reservation.timer);
    this.reservation = null;
    for (const waiter of this.waiting.splice(0)) {
      clearTimeout(waiter.timer);
      waiter.expire();
    }
  }
}
