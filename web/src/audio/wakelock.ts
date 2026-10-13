// Keep the screen (and therefore the page and its audio) alive all night.
// The OS releases a wake lock whenever the page is hidden, so it has to be
// re-acquired every time the page becomes visible again.
export class KeepAwake {
  private lock: WakeLockSentinel | null = null;
  private wanted = false;
  private readonly onVisible = () => {
    if (this.wanted && document.visibilityState === "visible") void this.acquire();
  };

  get supported(): boolean {
    return "wakeLock" in navigator;
  }

  get held(): boolean {
    return this.lock !== null && !this.lock.released;
  }

  async enable(): Promise<boolean> {
    this.wanted = true;
    document.addEventListener("visibilitychange", this.onVisible);
    return this.acquire();
  }

  async disable() {
    this.wanted = false;
    document.removeEventListener("visibilitychange", this.onVisible);
    await this.lock?.release();
    this.lock = null;
  }

  private async acquire(): Promise<boolean> {
    if (!this.supported) return false;
    try {
      this.lock = await navigator.wakeLock.request("screen");
      this.lock.addEventListener("release", () => (this.lock = null));
      return true;
    } catch {
      return false;
    }
  }
}
