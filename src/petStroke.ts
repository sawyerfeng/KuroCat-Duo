/**
 * Detects intentional back-and-forth or circular petting strokes over a cat silhouette,
 * ignoring casual single-direction cursor pass-throughs, stationary hovers, and drags.
 */
export interface PetStrokeResult {
  unlocked: boolean;
  dist: number;
}

const MIN_STEP_PX = 1.5;
const MAX_STEP_PX = 80;
const MIN_STROKE_PX = 14;
const REQUIRED_STROKES = 2;
const STROKE_IDLE_RESET_MS = 2200;
const ACTIVE_PET_WINDOW_MS = 450;

export class PetStrokeDetector {
  private lastX: number | null = null;
  private lastY: number | null = null;
  private anchorX: number | null = null;
  private anchorY: number | null = null;
  private dirX = 0;
  private dirY = 0;
  private strokeTravel = 0;
  private reverseTravel = 0;
  private strokeCount = 0;
  private lastMoveAt = -10000;
  private lastUnlockedAt = -10000;

  public reset(): void {
    this.lastX = null;
    this.lastY = null;
    this.anchorX = null;
    this.anchorY = null;
    this.dirX = 0;
    this.dirY = 0;
    this.strokeTravel = 0;
    this.reverseTravel = 0;
    this.strokeCount = 0;
    this.lastUnlockedAt = -10000;
  }

  public expireIfIdle(nowMs: number): void {
    if (this.strokeCount > 0 && nowMs - this.lastMoveAt > STROKE_IDLE_RESET_MS) {
      this.reset();
    }
  }

  public isActivelyPetting(nowMs: number): boolean {
    this.expireIfIdle(nowMs);
    return (
      this.strokeCount >= REQUIRED_STROKES &&
      nowMs - this.lastUnlockedAt <= ACTIVE_PET_WINDOW_MS
    );
  }

  public update(x: number, y: number, active: boolean, nowMs: number): PetStrokeResult {
    if (!active) {
      this.reset();
      return { unlocked: false, dist: 0 };
    }

    if (this.lastX !== null && this.lastY !== null && nowMs - this.lastMoveAt > STROKE_IDLE_RESET_MS) {
      this.reset();
    }

    let unlocked = false;
    let movedDist = 0;

    if (this.lastX !== null && this.lastY !== null) {
      const dx = x - this.lastX;
      const dy = y - this.lastY;
      const dist = Math.hypot(dx, dy);
      if (dist > MIN_STEP_PX && dist < MAX_STEP_PX) {
        this.lastMoveAt = nowMs;
        movedDist = dist;

        if (this.anchorX === null || this.anchorY === null) {
          this.anchorX = this.lastX;
          this.anchorY = this.lastY;
        }

        if (this.dirX === 0 && this.dirY === 0) {
          const vx = x - this.anchorX;
          const vy = y - this.anchorY;
          const segLen = Math.hypot(vx, vy);
          if (segLen >= MIN_STROKE_PX) {
            this.dirX = vx / segLen;
            this.dirY = vy / segLen;
            this.strokeTravel = segLen;
            this.reverseTravel = 0;
          }
        } else {
          const ux = dx / dist;
          const uy = dy / dist;
          const dot = ux * this.dirX + uy * this.dirY;
          if (dot >= 0.35) {
            // Continuing along the same straight pass across the cat
            this.strokeTravel += dist;
            this.reverseTravel = Math.max(0, this.reverseTravel - dist * 0.5);
          } else {
            // Reversing or curving (back-and-forth petting / circular rub)
            this.reverseTravel += dist;
            if (this.strokeTravel >= MIN_STROKE_PX && this.reverseTravel >= MIN_STROKE_PX) {
              this.strokeCount += 1;
              this.dirX = ux;
              this.dirY = uy;
              this.strokeTravel = this.reverseTravel;
              this.reverseTravel = 0;
              this.anchorX = this.lastX;
              this.anchorY = this.lastY;
            }
          }
        }

        if (this.strokeCount >= REQUIRED_STROKES) {
          this.lastUnlockedAt = nowMs;
          unlocked = true;
        }
      }
    } else {
      this.anchorX = x;
      this.anchorY = y;
      this.lastMoveAt = nowMs;
    }

    this.lastX = x;
    this.lastY = y;
    return { unlocked, dist: movedDist };
  }
}
