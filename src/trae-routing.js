import {accountFor} from './pool.js'
import {Problem,statement} from './util.js'
import {streamTrae} from '../vendor/ofm/trae.js'

// Candidates are read only after the selected account cannot serve the turn.
// Do not expose grants to the browser, mix providers or silently downgrade a model.
async function* alternatives(env,first,model,origin,effort,vision,signal){
  const rows=await statement(env.DB,`SELECT a.id FROM ofm_account a
    WHERE a.provider='trae' AND a.enabled=1 AND a.id<>? AND a.busy<?
      AND (a.refreshable=1 OR a.expires=0 OR a.expires>?)
      AND NOT EXISTS (SELECT 1 FROM ofm_hidden WHERE account=a.id AND model=?)
      AND EXISTS (SELECT 1 FROM json_each(a.models) m WHERE json_extract(m.value,'$.id')=?)
    ORDER BY CASE WHEN (a.position,a.id)>(?,?) THEN 0 ELSE 1 END,a.position,a.id`,
    first.id,Date.now(),Date.now()+60000,model,model,first.position,first.id).all()
  const eligible=(row,entry)=>row.provider==='trae'&&!empty(row,entry)&&
    (entry.config||entry.id)===(first.entry.config||first.entry.id)&&
    (!vision||entry.vision)&&(!effort||entry.efforts?.includes(effort))
  for(const {id} of rows.results){
    if(signal.aborted)return
    let next
    try{next=await accountFor(env,id,model,origin,eligible)}
    catch(e){
      // A candidate may have become hidden, paused, expired or unavailable.
      if(e instanceof Problem)continue
      throw e
    }
    if(next)yield next
  }
}
function empty(row,entry){
  return row.credits===0&&row.checked>Date.now()-300000&&entry.cost?.rate!==0
}
function eligibleFailure(error){
  // A channel account result is distinct from an HTTP denial or a server-wide wait.
  return [4008,4011].includes(error.channelCode)&&!error.retryAt&&
    [200,400,402].includes(error.httpStatus)
}
export async function sendTrae({env,origin,first,ordered,body,signal,receive,started,onSwitch}){
  const others=alternatives(env,first,body.model,origin,body.reasoning_effort,
    body.messages.some(m=>Array.isArray(m.content)),signal)
  let active=first
  for(let attempt=1;;attempt++){
    signal.throwIfAborted()
    let refusal
    if(ordered&&empty(active,active.entry)){
      refusal=Object.assign(new Problem('TRAE 最近查询的积分为零，请更新余额或换账号',409),{emptyBalance:true})
    }else{
      try{
        await streamTrae(active.grant,active.entry,body,signal,receive)
        return
      }catch(e){
        if(!ordered||started()||signal.aborted||!eligibleFailure(e))throw e
        refusal=e
      }
    }
    if(attempt>=3)throw refusal
    const {value:next}=await others.next()
    signal.throwIfAborted()
    if(!next)throw refusal
    active=next
    onSwitch(active,refusal.channelCode||'empty')
  }
}
