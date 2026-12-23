// Run with the DSH Electron runtime in Node mode to use its installed Zod.
import assert from 'node:assert/strict';
import {apply} from './plugin/index.js';
const headers=Array.from({length:59},(_,i)=>({id:'s'+i,cwd:'X',...(i?{origin:'subagent',parentSession:'s0'}:{})}));
let route,def,reads=0,released=0;const cleanup=[];
function state(id){
  let value=def.init({},0);
  value=def.apply(value,{seq:0,type:'turn/start',time:1,data:{turn:1}});
  value=def.apply(value,{seq:1,type:'assistant/message',time:10,data:{turn:1,step:1,usage:{inputTokens:100,outputTokens:20},message:{source:{provider:'test',model:'example'}}}});
  if(+id.slice(1)>2)value=def.apply(value,{seq:2,type:'turn/end',time:11,data:{turn:1}});
  return def.stateSchema.parse(value);
}
await apply({sessionProjections:{register:d=>{def=d;return {stateOf:state}}},
  sessionQuery:{listSessions:()=>headers.map(header=>({header})),observeSession:id=>{reads++;return {source:'prepared',revision:1,data:{getState:()=>({value:state(id),meta:{error:false}})},[Symbol.dispose](){released++;}}}},
  sessions:{get:id=>+id.slice(1)<3?id:undefined},sessionPersistence:{stat:()=>({revision:1})},
  webServer:{register:r=>{route=r;return ()=>{};}},effect:fn=>cleanup.push(fn())});
const url='http://localhost/dsh-receipt/v1?id=s0&cursor=';
assert.equal((await route.resource(new Request(url))).status,403);
for(let round=1;round<=2;round++){
  let x={},pages=0;
  do{const response=await route.resource(new Request(url+(x.cursor||'')),{principal:{kind:'owner'}});assert.equal(response.status,200);x=await response.json();assert.ok(++pages<=59);}while(x.cursor);
  assert.equal(x.skipped,0);assert.equal(x.children,58);assert.equal(x.count,59);assert.equal(x.groups.length,59);assert.equal(x.turns[0].end,null);
  const n=x.groups.reduce((a,g)=>a+g.input+g.output,0);assert.equal(n,7080);assert.equal(reads,56);assert.equal(released,56);
  console.log({round,pages,tokens:n,children:x.children,coldReads:reads,released});
}
for(const fn of cleanup.reverse())await fn();
