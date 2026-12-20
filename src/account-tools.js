import {check,field,Problem,boundedText,statement} from './util.js'
import {sessionType,signable} from '../vendor/ofm/backup.js'
import {sessionCatalog,sessionCredits,confirmCheckin} from '../vendor/ofm/channels.js'
import {fetchKiloListing} from '../vendor/ofm/kilo.js'
import {buildKiloCatalog} from '../vendor/ofm/catalog.js'

export const dayInChina=ms=>new Date(ms+8*3600000).toISOString().slice(0,10)
export const poolList='SELECT a.id,a.provider,a.label,a.enabled,a.expires,a.refreshable,a.models,a.credits,a.checked, '+
  'c.day,c.state,c.credit,c.streak,c.started,b.packs,(SELECT json_group_array(h.model) FROM ofm_hidden h WHERE h.account=a.id) AS hidden '+
  'FROM ofm_account a LEFT JOIN ofm_checkin c ON c.account=a.id LEFT JOIN ofm_credit b ON a.id=b.account AND b.checked=a.checked ORDER BY a.position,a.id'
export function publicAccounts(rows,waits=[]){
  const deadlines=new Map(waits.map(w=>[w.bucket,w.expires]))
  return rows.map(({models,hidden,day,state,credit,streak,started,packs,...row})=>{
    const excluded=new Set(JSON.parse(hidden||'[]'))
    const checkin=day?{day,state,credit,streak,started}:null
    return {...row,checkin,packs:JSON.parse(packs||'[]'),models:JSON.parse(models).map(({id,name,vision,contextWindow,preset,cost,config,efforts,effortDefault})=>({
      id,name,vision,contextWindow,preset,cost,efforts,effortDefault,hidden:excluded.has(id),
      retryAt:row.provider==='trae'?deadlines.get('trae-chat:'+row.id+':'+(config||id)):undefined
    }))}
  })
}
export function fromList(raw){
  const entries=Array.isArray(raw)?raw:[raw]
  check(entries.length>0&&entries.length<=120,'每个账号可填写 1 到 120 个模型')
  const ids=new Set(entries.map(v=>field(v,150).trim()))
  return [...ids].map(id=>({id,name:id}))
}
async function keyCatalog(source,c){
  // The API key remains scoped to the same preset used for inference.
  if(source.id==='kilo')return buildKiloCatalog((await fetchKiloListing()).data).map(m=>({
    id:m.id,name:m.name,contextWindow:m.contextWindow,vision:m.vision,maxOutput:m.maxOutput,
    efforts:m.efforts||[],effortDefault:m.effortDefault
  }))
  const auth=source.kind==='anthropic'?{'x-api-key':c.access_token,'anthropic-version':'2023-06-01'}:{Authorization:'Bearer '+c.access_token}
  const r=await fetch(source.base.replace(/\/$/,'')+'/models',{headers:{Accept:'application/json',...auth},redirect:'manual',signal:AbortSignal.timeout(14000)})
  if(!r.ok){await r.body?.cancel();throw new Problem('无法同步模型（HTTP '+r.status+'），已保留原目录',502)}
  const data=JSON.parse(await boundedText(r.body,6500000))
  check(Array.isArray(data.data),'该接口未提供标准模型目录，请手动填写 ID',502)
  const items=data.data.filter(m=>m&&typeof m.id==='string'&&m.id.length>0&&m.id.length<=150)
  if(source.id==='open_router'){
    return [{id:'openrouter/free',name:'OpenRouter Free'},...items.filter(m=>m.id.endsWith(':free')&&
      Number(m.pricing?.prompt)===0&&Number(m.pricing?.completion)===0).map(m=>({id:m.id,name:m.name||m.id}))]
  }
  return items.map(m=>({id:m.id,name:String(m.display_name||m.name||m.id).slice(0,150),
    contextWindow:Number(m.context_length)>0?Number(m.context_length):undefined,
    vision:m.architecture?.input_modalities?.includes('image')===true}))
}
async function creditBalance(id,c){
  if(sessionType(id))return sessionCredits(id,c)
  const url={deepseek:'https://api.deepseek.com/user/balance',siliconflow:'https://api.siliconflow.com/v1/user/info',open_router:'https://openrouter.ai/api/v1/key'}[id]
  check(url,'当前渠道不提供余额查询')
  const r=await fetch(url,{headers:{Authorization:'Bearer '+c.access_token},redirect:'manual',signal:AbortSignal.timeout(12000)})
  if(!r.ok){await r.body?.cancel();return null}
  const d=JSON.parse(await boundedText(r.body,128000))
  if(id==='deepseek')return d.balance_infos?.find(i=>i.currency==='CNY')?.total_balance
  if(id==='siliconflow')return d.data?.totalBalance
  return d.data?.limit_remaining
}
export async function balance(q,row,secret,preloaded=undefined){
  let raw
  try{raw=preloaded===undefined?await creditBalance(row.provider,secret.grant):preloaded}
  catch(e){if(e instanceof Problem)throw e;throw new Problem('无法获取余额，保留上次查询值',502)}
  const amount=raw?.total??raw
  check(amount!=null&&amount!==''&&Number.isFinite(Number(amount)),'渠道未返回可用余额，保留上次查询值',502)
  const value=Math.round(Number(amount)*1e6)/1e6,now=Date.now()
  const r=await q('UPDATE ofm_account SET credits=?,checked=? WHERE id=? AND updated=?',value,now,row.id,row.updated).run()
  check(r.meta.changes,'账号已更改，请刷新',409)
  if(raw?.packs)await q('INSERT OR REPLACE INTO ofm_credit(account,checked,packs) SELECT id,checked,? FROM ofm_account WHERE id=? AND checked=?',JSON.stringify(raw.packs),row.id,now).run()
  return {credits:value}
}
export async function sync(q,row,secret,source){
  const session=sessionType(row.provider)
  const quota=row.provider==='trae'?await sessionCredits('trae',secret.grant).catch(()=>null):undefined
  let models
  try{
    models=session?await sessionCatalog(row.provider,secret.grant,secret.disabled,quota?.identity):await keyCatalog(source,secret.grant)
  }catch(e){if(e instanceof Problem)throw e;throw new Problem('无法同步模型，保留原目录',502)}
  const preset=models.some(m=>m.preset)
  check(!preset||!JSON.parse(row.models).some(m=>!m.preset),'TRAE 实时目录为空，已保留上次同步的模型',502)
  const unique=new Map()
  if(!session&& !['kilo','open_router'].includes(row.provider)){
    for(const m of JSON.parse(row.models))if(m.manual)unique.set(m.id,m)
  }
  for(const m of models){
    if(unique.size>=120)break
    if(unique.has(m.id)&&unique.get(m.id).manual)unique.set(m.id,{...m,manual:true})
    else if(!unique.has(m.id))unique.set(m.id,m)
  }
  check(models.length&&unique.size,'没有可用模型，已保留原目录',502)
  const write=await q('UPDATE ofm_account SET models=? WHERE id=? AND updated=?',JSON.stringify([...unique.values()]),row.id,row.updated).run()
  check(write.meta.changes,'账号已更改，请刷新',409)
  const result=session?await balance(q,row,secret,quota).catch(()=>null):null
  return {count:unique.size,credits:result?.credits??null,...(row.provider==='trae'?{trae:true}:{}),...(preset?{preset:true}:{})}
}

// The browser dispatches one explicit POST per confirmed choice. The atomic
// lease is shared by every tab and session. A timeout never triggers a retry.
export async function checkin(env,row,origin,unlock,probeOnly=false){
  const q=(...args)=>statement(env.DB,...args),now=Date.now(),day=dayInChina(now)
  check(signable(row.provider)&&row.enabled,'该账号未启用或不支持签到')
  if(probeOnly){
    const secret=await unlock(env,row,origin)
    const result=await confirmCheckin(row.provider,secret.grant)
    if(result.state==='already')await q("INSERT INTO ofm_checkin(account,day,state,started) VALUES(?,?,'already',?) "+
      "ON CONFLICT(account) DO UPDATE SET day=excluded.day,state='already',credit=NULL,streak=NULL,started=excluded.started "+
      "WHERE (day<>excluded.day OR state NOT IN ('claimed','already')) AND (state<>'pending' OR started<?)",row.id,day,now,now-90000).run()
    if(['available','inactive'].includes(result.state)&&row.provider==='trae'){
      // A status check is never a claim. Do not extend the previous cooldown,
      // replace a fresh in-flight claim, or downgrade a confirmed sign-in.
      const record=await q("INSERT INTO ofm_checkin(account,day,state,started) VALUES(?,?,?,0) "+
        "ON CONFLICT(account) DO UPDATE SET day=excluded.day,state=excluded.state,credit=NULL,streak=NULL "+
        "WHERE (day<>excluded.day OR (state NOT IN ('claimed','already','device','unconfirmed') AND "+
        "(state<>'refused' OR started<=?))) AND (state<>'pending' OR started<?) RETURNING state",
        row.id,day,result.state,now-300000,now-90000).first()
      if(!record){
        const prev=await q('SELECT state FROM ofm_checkin WHERE account=? AND day=?',row.id,day).first()
        if(prev)return {state:prev.state==='claimed'?'already':prev.state}
      }
    }
    return result
  }
  const take=await q("INSERT INTO ofm_checkin(account,day,state,started) VALUES(?,?,'pending',?) "+
    "ON CONFLICT(account) DO UPDATE SET day=excluded.day,state='pending',credit=NULL,streak=NULL,started=excluded.started "+
    "WHERE (day<>excluded.day OR state NOT IN ('claimed','already','device','unconfirmed')) "+
    "AND (state<>'refused' OR started<=?) AND started<?",
    row.id,day,now,now-300000,now-90000).run()
  if(!take.meta.changes){
    const last=await q('SELECT * FROM ofm_checkin WHERE account=?',row.id).first()
    if(last?.day===day&&['claimed','already'].includes(last.state))return {state:'already',day}
    if(last?.day===day&&['refused','device','unconfirmed'].includes(last.state))return {state:last.state,day}
    throw new Problem('刚刚处理过这个账号，请稍后核对，未重复提交',429)
  }
  let result,secret,submitted=false,reason=''
  try{
    secret=await unlock(env,row,origin)
    result=await confirmCheckin(row.provider,secret.grant,async()=>{
      check(day===dayInChina(Date.now())&&Date.now()-now<65000,'操作时间过长，请重新确认')
      check(await q('SELECT 1 FROM ofm_account WHERE id=? AND enabled=1 AND updated=?',row.id,row.updated).first(),'账号状态已更改，未提交')
      submitted=true
    })
  }catch(e){
    result={state:submitted?'uncertain':'failed'}
    reason=e instanceof Problem?e.message:'渠道暂时无响应'
  }
  const {state,credit=null,streak=null}=result
  await q('UPDATE ofm_checkin SET state=?,credit=?,streak=? WHERE account=? AND started=?',state,credit,streak,row.id,now).run()
  let refresh
  if(state==='claimed'||state==='already')refresh=await balance(q,row,secret).catch(()=>null)
  return {state,credit,streak,day,reason:result.reason||reason,credits:refresh?.credits??null}
}
