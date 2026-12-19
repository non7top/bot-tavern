import type { PeerInfo, Room } from "@bot-tavern/protocol";

export class RoomState {
  readonly peers = new Map<string, PeerInfo>();
  maxAutoTurns: number;
  remainingTurns: number;

  constructor(
    readonly id: string,
    readonly title: string = id,
    maxAutoTurns = 6,
  ) {
    this.maxAutoTurns = maxAutoTurns;
    this.remainingTurns = maxAutoTurns;
  }

  get paused(): boolean {
    return this.remainingTurns <= 0;
  }

  noteUserMessage(): void {
    this.remainingTurns = this.maxAutoTurns;
  }

  /** Takes one agent-to-agent turn; false when the budget is already spent. */
  consumeTurn(): boolean {
    if (this.remainingTurns <= 0) {
      return false;
    }
    this.remainingTurns -= 1;
    return true;
  }

  resume(turns = this.maxAutoTurns): void {
    this.remainingTurns = turns;
  }

  setMaxAutoTurns(max: number): void {
    this.maxAutoTurns = max;
    this.remainingTurns = Math.min(this.remainingTurns, max);
  }

  snapshot(now = Date.now()): Room {
    return {
      id: this.id,
      title: this.title,
      maxAutoTurns: this.maxAutoTurns,
      remainingTurns: this.remainingTurns,
      paused: this.paused,
      peers: [...this.peers.values()],
      updatedAt: now,
    };
  }
}
