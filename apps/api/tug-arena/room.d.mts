export class GameRoom {
  constructor(state: DurableObjectState, env: { DB: D1Database });
  fetch(request: Request): Promise<Response>;
  alarm(): Promise<void>;
}
