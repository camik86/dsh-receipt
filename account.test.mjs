import test from 'node:test';
import assert from 'node:assert/strict';
import {select,summarize} from './ledger.js';
import {priceKey,total,preset,inPeriod,groupRows,tokens,locate,shortId} from './pricing.mjs';
test('match closing messages, boundaries, inherited gaps, and the running turn',()=>{
  const turns=[{start:12,end:35},{start:40,end:70},{start:71,end:null}];
  for(const seq of [12,30,35])assert.equal(locate(turns,seq),turns[0]);
  for(const seq of [0,11,36,39])assert.equal(locate(turns,seq),undefined);
  assert.equal(locate(turns,68),turns[1]);assert.equal(locate(turns),turns[2]);
  assert.notEqual(shortId('session-a01234'),shortId('session-b01234'));
});
const headers=[{id:'a',cwd:'X'},{id:'b',parentSession:'a',origin:'subagent',cwd:'X'},{id:'c',parentSession:'b',origin:'subagent',cwd:'Y'},{id:'d',parentSession:'a',origin:'rewind',cwd:'X'},{id:'e',cwd:'Y'}];
const item={input:1000000,output:10000,read:500000,write:1000,unknown:0,missing:false,model:'gpt-6.3-astra',provider:'yzapi',turn:1,at:15};
test('nested children, shared cwd and forks',()=>{
  assert.deepEqual(select(headers,'a',false).map(p=>p.id),['a','b','c']);
  assert.deepEqual(select([...headers,headers[1]],'a',true).map(p=>p.id),['a','d','b','c']);
});
test('each call in one time window, gap retained, repeated errors reset',()=>{
  const data=new Map([['a',{turns:[{start:1,at:10,until:20},{start:2,at:30,until:null}],rows:[item],failures:[]}],['b',{turns:[],rows:[15,25,35].map(at=>({...item,at})),failures:[1,2,1,2,3].map((count,i)=>({at:i,tool:'example',turn:1,count}))}]]);
  const {groups,failures}=summarize(data,select(headers,'a'),50,false);
  assert.deepEqual(groups.map(g=>g.turn),[1,1,null,2]);assert.equal(failures[0].count,3);
  assert.equal(total(groups,{}).unpriced,4);assert.equal(groupRows(groups,priceKey,{}).length,1);
  assert.equal(tokens(total(groups,{})),4*1511000);
});
test('rates, currencies and missing usage',()=>{
  const u={...item,calls:1,missing:0},v={...u,provider:'other'},w={...u,provider:'unknown'};
  const p=preset(u.model,1);assert.equal(p.output,1.2);assert.equal(p.read,.012);
  const rs={[priceKey(u)]:p,[priceKey(v)]:{...p,unit:'CNY'}};
  const t=total([u,v,w],rs);assert.deepEqual(t.money,{USD:.2583,CNY:.2583});assert.equal(t.unpriced,1);
  assert.deepEqual(total([{...u,input:0,read:0,output:0,write:0,missing:1}],rs).money,{});
});
test('local dates and month boundaries',()=>{
  const now=new Date(2026,11,1,2).getTime(),g={day:new Date(2026,10,30).getTime()};
  assert.equal(inPeriod(g,'yesterday',now),true);assert.equal(inPeriod(g,'month',now),false);
});
