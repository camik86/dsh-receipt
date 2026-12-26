import {createRequire} from 'node:module';
import {join,basename} from 'node:path';
import {randomUUID} from 'node:crypto';
import {makeDefinition,extract} from './fold.js';
import {select,summarize} from './ledger.js';

export const name='dsh-astra-receipt';
export const inject=['webServer','sessionQuery','sessions','sessionProjections','sessionPersistence'];
const reply=(obj,status=200)=>Response.json(obj,{status,headers:{'cache-control':'no-store'}});

export async function apply(ctx){
  const base=process.env.DSH_INSTALL_DIR || (process.resourcesPath && join(process.resourcesPath,'app.asar','dsh'));
  const {z}=(base?createRequire(join(base,'package.json')):createRequire(import.meta.url))('zod');
  const def=makeDefinition(z), handle=await ctx.sessionProjections.register(def);
  const cold=new Map(), batches=new Map(), controller=new AbortController();
  ctx.effect(()=>()=>{controller.abort();batches.clear();cold.clear();});
  let pending=Promise.resolve(), headers, stamp=0, cacheSize=0;
  async function read(id,signal){
    const live=ctx.sessions.get(id);
    if(live)return extract(handle.stateOf(live));
    const stat=await ctx.sessionPersistence.stat(id,{signal});
    const cached=cold.get(id);
    if(cached && stat?.revision!=null && cached.rev===stat.revision)return cached.data;
    const obs=await ctx.sessionQuery.observeSession(id,{projectionMode:'none',signal});
    try {
      const cell=obs.data.getState(def.key);
      if(!cell || cell.meta.error)throw Error('projection unavailable');
      const data=extract(cell.value), weight=1+data.rows.length+data.turns.length+data.failures.length;
      if(obs.source==='prepared' && obs.revision!=null && weight<=65000){
        if(cached){cold.delete(id);cacheSize-=cached.weight;}
        cold.set(id,{data,rev:obs.revision,weight});cacheSize+=weight;
        while(cacheSize>65000 || cold.size>800){const first=cold.keys().next().value;cacheSize-=cold.get(first).weight;cold.delete(first);}
      }
      return data;
    }finally{obs[Symbol.dispose]();}
  }
  async function page(request){
    const signal=AbortSignal.any([controller.signal,request.signal]);
    signal.throwIfAborted();
    const q=new URL(request.url).searchParams,id=q.get('id'),project=q.get('scope')==='project';
    if(!id || id.length>256)return reply({},400);
    for(const [k,b] of batches)if(Date.now()-b.touched>90000)batches.delete(k);
    const cursor=q.get('cursor');let batch=batches.get(cursor);
    if(cursor && (!batch || batch.id!==id || project!==batch.project))return reply({},409);
    if(!batch){
      if(!headers || Date.now()-stamp>12000 || !headers.some(h=>h.id===id)){
        headers=(await ctx.sessionQuery.listSessions(signal)).map(x=>x.header);stamp=Date.now();
      }
      const plans=select(headers,id,project), root=headers.find(h=>h.id===id);
      if(!root || (project&&!root.cwd))return reply({},404);
      batch={plans,project,id,dir:root.cwd?basename(root.cwd):'',offset:0,records:new Map(),skipped:0};
    }
    batches.delete(cursor);
    const {plans,records}=batch, started=Date.now();
    for(let i=0;i<12 && batch.offset<plans.length;i++){
      signal.throwIfAborted();const item=plans[batch.offset++];
      try{records.set(item.id,await read(item.id,signal));}catch{signal.throwIfAborted();batch.skipped++;}
      if(Date.now()-started>100)break;
    }
    if(batch.offset<plans.length){
      const next=randomUUID();batch.touched=Date.now();batches.set(next,batch);
      while(batches.size>6)batches.delete(batches.keys().next().value);
      return reply({cursor:next,done:batch.offset,total:plans.length});
    }
    if(!records.size || (!project&&!records.has(id)))return reply({reason:'no-data'},503);
    const now=Date.now();
    return reply({...summarize(records,plans,now,project),at:now,dir:batch.dir,skipped:batch.skipped,
      turns:project?[]:records.get(id).turns, count:records.size,
      children:plans.filter(x=>x.id!==x.root && records.has(x.id)).length});
  }
  ctx.effect(()=>ctx.webServer.register({kind:'exact',path:'/dsh-astra-receipt/v1',auth:'required',resource:async(request,peer)=>{
    if(peer?.principal?.kind!=='owner')return reply({},403);
    const result=pending.then(()=>page(request)).catch(()=>reply({},503));pending=result.then(()=>{});return result;
  }}));
}
