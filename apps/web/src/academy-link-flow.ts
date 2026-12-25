export const ACADEMY_LINK_PATH="/student?academy=link";

export function academyLinkMode(params:URLSearchParams){
  return params.get("academy")==="link";
}

// Only known in-app destinations. Never redirect to a URL supplied by the user.
export function cabinetEntryPath(params:URLSearchParams,validBattle=""){
  if(/^[A-Za-z0-9_-]{1,120}$/.test(validBattle))
    return "/student?battle="+encodeURIComponent(validBattle);
  if(academyLinkMode(params)) return ACADEMY_LINK_PATH;
  if(params.get("tab")==="hw"){
    const assignment=params.get("assignment");
    return "/student?tab=hw"+(assignment?"&assignment="+encodeURIComponent(assignment):"");
  }
  return "/student";
}

export function safeBotLink(value:unknown,kind:"link"|"quiz"){
  if(typeof value!=="string") return null;
  const expected=kind==="link"?/^https:\/\/t\.me\/[A-Za-z0-9_]{5,32}\?start=link_[A-Za-z0-9_-]{32}$/:/^https:\/\/t\.me\/[A-Za-z0-9_]{5,32}\?start=quiz$/;
  return expected.test(value)?value:null;
}
