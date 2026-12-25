import {expect,it} from 'vitest';
import {parseConcept} from '../apps/api/academy-concepts';
const opts=[{id:'a',text:'RAM'},{id:'b',text:'SSD'},{id:'c',text:'GPU'},{id:'d',text:'CPU'}];
const q={title:'Temporary working memory?',category:'IT',topic:'Hardware',kind:'single',level:'easy',options:opts,correct:['a']};
const d={...q,title:'Several running apps need temporary working memory; which component?',level:'medium',options:[{id:'a',text:'SSD'},{id:'b',text:'RAM'},{id:'c',text:'GPU'},{id:'d',text:'CPU'}],correct:['b']};
const pair=(daily:any)=>({id:'1',answer_key:'RAM',duel_json:JSON.stringify(q),daily_json:JSON.stringify(daily)});
it('same answer text but different wording and option IDs is accepted',()=>expect(parseConcept(pair(d))?.daily.correct).toEqual(['b']));
it('rejects answer drift, duplicate title, invalid options and non-single questions',()=>{
 for(const x of [{...d,correct:['a']},{...d,title:q.title},{...d,options:opts.slice(0,3)},{...d,kind:'multiple'}])expect(parseConcept(pair(x))).toBeNull();
});
