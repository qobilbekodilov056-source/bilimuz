import { useCallback, useEffect, useRef, useState } from "react";

const SOUND_KEY="bilimuz_notice_sound";
type Notice={id:string;ts:number};
const MAX_SEEN=600;
function readEnabled(){
  try{return localStorage.getItem(SOUND_KEY)!=="off";}catch{return true;}
}

// First successful response is a silent baseline; only genuinely new IDs
// trigger a signal. Retain enough IDs to handle the rolling notification list.
export function noticeBatch(previous:readonly string[]|null,items:readonly Notice[]){
  const ids=items.map(n=>n.id);
  const known=new Set(previous||[]);
  const fresh=previous!==null&&ids.some(id=>!known.has(id));
  return {fresh,seen:[...new Set([...ids,...(previous||[])])].slice(0,MAX_SEEN)};
}

export function useStudentNoticeSound(studentId:string|null){
  const [enabled,setEnabled]=useState(readEnabled);
  const [ready,setReady]=useState(false);
  const context=useRef<AudioContext|null>(null);
  const seen=useRef<{student:string;ids:string[]|null}|null>(null);
  const enabledRef=useRef(enabled);enabledRef.current=enabled;
  const studentRef=useRef(studentId);studentRef.current=studentId;
  const lastSignal=useRef(0);
  const pending=useRef(false);

  const signal=useCallback(()=>{
    const ctx=context.current;
    if(!ctx||ctx.state!=="running"||!enabledRef.current||!studentRef.current)return false;
    if(Date.now()-lastSignal.current<1000)return false;
    lastSignal.current=Date.now();
    const start=ctx.currentTime+0.015;
    for(const [frequency,delay] of [[660,0],[880,0.13]]){
      const tone=ctx.createOscillator(),volume=ctx.createGain();
      tone.type="sine";tone.frequency.value=frequency;
      const t=start+delay;
      volume.gain.setValueAtTime(0.001,t);
      volume.gain.exponentialRampToValueAtTime(0.10,t+0.025);
      volume.gain.exponentialRampToValueAtTime(0.001,t+0.21);
      tone.connect(volume);volume.connect(ctx.destination);
      tone.onended=()=>{tone.disconnect();volume.disconnect();};
      tone.start(t);tone.stop(t+0.23);
    }
    return true;
  },[]);
  const unlock=useCallback(async()=>{
    if(!enabledRef.current||!studentRef.current)return false;
    try{
      if(!context.current||context.current.state==="closed")context.current=new AudioContext();
      const ctx=context.current;
      if(ctx.state!=="running")await ctx.resume();
      const running=ctx.state==="running";
      setReady(running);
      if(running&&pending.current){pending.current=false;signal();}
      return running;
    }catch{setReady(false);return false;}
  },[signal]);
  useEffect(()=>{
    if(!studentId||!enabled)return;
    const activate=()=>{void unlock();};
    window.addEventListener("pointerdown",activate);
    window.addEventListener("keydown",activate);
    return ()=>{window.removeEventListener("pointerdown",activate);window.removeEventListener("keydown",activate);};
  },[studentId,enabled,unlock]);
  useEffect(()=>()=>{
    const ctx=context.current;context.current=null;
    if(ctx&&ctx.state!=="closed")void ctx.close().catch(()=>{});
  },[]);
  const onNotices=useCallback((id:string,items:Notice[])=>{
    if(id!==studentRef.current)return;
    if(seen.current?.student!==id){seen.current={student:id,ids:null};pending.current=false;}
    const next=noticeBatch(seen.current.ids,items);
    seen.current.ids=next.seen;
    if(!next.fresh||!enabledRef.current)return;
    if(!context.current||context.current.state!=="running"){pending.current=true;setReady(false);return;}
    signal();
  },[signal]);
  const toggle=useCallback(async()=>{
    const value=!enabledRef.current;
    enabledRef.current=value;setEnabled(value);
    try{localStorage.setItem(SOUND_KEY,value?"on":"off");}catch{/* optional preference */}
    if(!value){pending.current=false;return;}
    await unlock();signal();
  },[unlock,signal]);
  const preview=useCallback(async()=>{if(await unlock())signal();},[unlock,signal]);
  return {enabled,ready,onNotices,toggle,preview};
}
