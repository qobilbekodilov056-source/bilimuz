import {describe,expect,it} from "vitest";
import {normalizeParentPhone,parentNameMatches,parentChatMode,parentCanRead,parentCanWrite,PARENT_REFRESH_EXPIRES_AT} from "../apps/api/parent-policy";
describe("0044 parent enrollment and chat policy",()=>{
  it("normalizes Uzbek phone formatting without accepting malformed numbers",()=>{
    for(const value of ["+998 90 123-45-67","998901234567","90 123 45 67"])expect(normalizeParentPhone(value)).toBe("+998901234567");
    for(const value of ["+99890123456","+1901234567","++998901234567","90x1234567"])expect(normalizeParentPhone(value)).toBeNull();
  });
  it("matches exact normalized names, including Uzbek apostrophes",()=>{
    expect(parentNameMatches("O‘ktam  Gʻaniyev","o'ktam g'aniyev")).toBe(true);
    expect(parentNameMatches("O‘ktam Gʻaniyev","O‘ktam")).toBe(false);
    expect(parentNameMatches("","")).toBe(false);
  });
  it("retains a persistent device session until revoked",()=>{
    expect(PARENT_REFRESH_EXPIRES_AT).toBeGreaterThan(Date.now()/1000+365*86400);
  });
  it("defaults to hidden and supports explicit individual overrides",()=>{
    expect(parentChatMode(null,null)).toBe("hidden");
    expect(parentChatMode("read",null)).toBe("read");
    expect(parentChatMode("write","hidden")).toBe("hidden");
    expect(parentChatMode("hidden","announcements")).toBe("announcements");
  });
  it("does not expose ordinary messages in announcements mode or permit read-only posting",()=>{
    expect(parentCanRead("hidden",true)).toBe(false);
    expect(parentCanRead("announcements",false)).toBe(false);
    expect(parentCanRead("announcements",true)).toBe(true);
    expect(parentCanRead("read",false)).toBe(true);
    expect(parentCanWrite("read")).toBe(false);
    expect(parentCanWrite("write")).toBe(true);
  });
});
