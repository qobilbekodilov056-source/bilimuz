import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createChatPolling } from "../apps/web/src/chat-polling";

describe("MEGA04 visibility-aware chat polling", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  it("pauses while hidden, refreshes on return and stops cleanly", async () => {
    let active = true;
    const read = vi.fn(async () => "room");
    const onData = vi.fn();
    const poll = createChatPolling({read, onData, onError: vi.fn(), active: () => active});
    poll.sync();
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(1);
    expect(onData).toHaveBeenCalledWith("room");
    active = false;
    poll.sync();
    await vi.advanceTimersByTimeAsync(60000);
    expect(read).toHaveBeenCalledTimes(1);
    active = true;
    poll.sync();
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(2);
    poll.stop();
    await vi.advanceTimersByTimeAsync(60000);
    expect(read).toHaveBeenCalledTimes(2);
  });
  it("coalesces refresh requests without overlapping reads", async () => {
    let finish: (data: string) => void = () => {};
    const read = vi.fn(() => new Promise<string>(resolve => { finish = resolve; }));
    const onData = vi.fn();
    const poll = createChatPolling({read,onData,onError:vi.fn(),active:()=>true});
    poll.refresh();
    await vi.advanceTimersByTimeAsync(0);
    poll.refresh(); poll.refresh();
    expect(read).toHaveBeenCalledTimes(1);
    finish("first");
    await vi.advanceTimersByTimeAsync(1);
    expect(read).toHaveBeenCalledTimes(2);
    poll.stop();
    finish("stale");
    await vi.advanceTimersByTimeAsync(0);
    expect(onData).toHaveBeenCalledTimes(1);
  });
  it("times out stalled reads, backs off, and recovers", async () => {
    const read = vi.fn<(signal:AbortSignal)=>Promise<string>>()
      .mockImplementationOnce(signal => new Promise((_resolve,reject) => signal.addEventListener("abort",()=>reject(new Error("timeout")),{once:true})))
      .mockResolvedValue("recovered");
    const onError = vi.fn(), onData = vi.fn();
    const poll = createChatPolling({read,onError,onData,active:()=>true,intervalMs:100,timeoutMs:500});
    poll.sync();
    await vi.advanceTimersByTimeAsync(500);
    expect(onError).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(199);
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(onData).toHaveBeenCalledWith("recovered");
    poll.stop();
  });
  it("ignores a late response after a room is stopped", async () => {
    let finish: (data:string)=>void = ()=>{};
    const onData = vi.fn();
    const poll = createChatPolling({read:()=>new Promise<string>(r=>{finish=r;}),onData,onError:vi.fn(),active:()=>true});
    poll.refresh();
    await vi.advanceTimersByTimeAsync(0);
    poll.stop();
    finish("old room");
    await vi.advanceTimersByTimeAsync(0);
    expect(onData).not.toHaveBeenCalled();
  });
});
