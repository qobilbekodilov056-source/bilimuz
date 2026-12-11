// One in-flight read, bounded retries, visibility-aware refresh, no cross-room results.
export function createChatPolling<T>(options: {
  read: (signal: AbortSignal) => Promise<T>;
  onData: (data: T) => void;
  onError: (error: unknown) => void;
  active: () => boolean;
  intervalMs?: number;
  timeoutMs?: number;
}) {
  const interval = options.intervalMs ?? 6000;
  const timeout = options.timeoutMs ?? 15000;
  let stopped = false;
  let pending = false;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let request: AbortController | undefined;
  function clearTimer() { clearTimeout(timer); timer = undefined; }
  function schedule(delay: number) {
    clearTimer();
    if (!stopped && options.active()) timer = setTimeout(() => { void poll(); }, delay);
  }
  async function poll() {
    clearTimer();
    if (stopped || !options.active() || request) return;
    pending = false;
    const controller = new AbortController();
    request = controller;
    let timedOut = false;
    const deadline = setTimeout(() => { timedOut = true; controller.abort(); }, timeout);
    try {
      const data = await options.read(controller.signal);
      if (!stopped && options.active() && !controller.signal.aborted) {
        failures = 0;
        options.onData(data);
      } else if (timedOut && !stopped && options.active()) {
        failures++;
        options.onError(new Error("Chat so‘rovi vaqti tugadi"));
      }
    } catch (error) {
      if (!stopped && options.active() && (!controller.signal.aborted || timedOut)) {
        failures++;
        options.onError(error);
      }
    } finally {
      clearTimeout(deadline);
      request = undefined;
      if (!stopped && options.active()) {
        const delay = pending ? 0 : Math.min(30000, interval * 2 ** Math.min(failures, 3));
        pending = false;
        schedule(delay);
      }
    }
  }
  return {
    refresh() {
      if (stopped || !options.active()) return;
      if (request) pending = true;
      else schedule(0);
    },
    sync() {
      if (stopped) return;
      if (!options.active()) { clearTimer(); pending = false; request?.abort(); }
      else if (request) pending = true;
      else schedule(0);
    },
    stop() { stopped = true; clearTimer(); request?.abort(); },
  };
}
