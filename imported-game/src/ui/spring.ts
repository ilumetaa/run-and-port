/** A value on a damped spring. Give it a new target, or a knock, and it finds its own way there. */
export class Spring {
  x: number;
  v = 0;
  to: number;
  private stiffness: number;
  private damping: number;

  /** `bounces` per second if nothing slowed it down; `calm` is how much does (1 never overshoots). */
  constructor(x: number, bounces: number, calm: number) {
    this.x = x;
    this.to = x;
    const w = bounces * Math.PI * 2;
    this.stiffness = w * w;
    this.damping = 2 * calm * w;
  }

  step(dt: number) {
    this.v += (this.stiffness * (this.to - this.x) - this.damping * this.v) * dt;
    this.x += this.v * dt;
  }

  /** Close enough to its target, and slow enough, to call it done. Snaps the rest of the way. */
  settled(tolerance: number): boolean {
    if (Math.abs(this.v) > tolerance * 12 || Math.abs(this.to - this.x) > tolerance) return false;
    this.x = this.to;
    this.v = 0;
    return true;
  }
}
