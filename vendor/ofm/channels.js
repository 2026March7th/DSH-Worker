/* Worker-compatible subset of OFM channel-pack (Jet, MIT). URLs come only
 * from the bundled channel definitions. Never use an API host from a backup. */
import {boundedText,check,Problem,field} from '../../src/util.js'
import {creditsTrae,listTrae,renewTrae,checkinTrae} from './trae.js'
import {expiry,normalizeGrant} from './backup.js'

const cline='https://api.cline.bot/api/v1'
const lobster='https://lobsterai-server.youdao.com'
const mini={'mcode-cn':'cn','mcode-intl':'io'}
const miniHost=id=>'https://agent.minimax.'+mini[id]
const sessionHeaders=c=>({Authorization:'Bearer '+c.access_token})
const version='2026.9.4'
function lobsterParams(c){
  return {version,firstKeyfrom:c.first_keyfrom||'',latestKeyfrom:c.latest_keyfrom||'',
    ...(c.uuid?{uuid:c.uuid}:{}),...(c.user_id?{userId:c.user_id}:{})}
}
async function json(url,headers,payload,allowArray=false){
  const form=payload instanceof URLSearchParams
  let r
  try{
    r=await fetch(url,{method:payload===undefined?'GET':'POST',redirect:'manual',signal:AbortSignal.timeout(12000),
      headers:{Accept:'application/json',...headers,...(payload===undefined?{}:{'Content-Type':form?'application/x-www-form-urlencoded':'application/json'})},
      body:form?payload:JSON.stringify(payload)})
  }catch{throw new Problem('渠道连接失败或超时，请稍后核对',502)}
  if(!r.ok){
    await r.body?.cancel()
    throw new Problem([401,403].includes(r.status)?'渠道拒绝授权，请检查账号权限或重新导入':
      r.status===429?'渠道限流，请稍后再试':'渠道请求失败（HTTP '+r.status+'）',502)
  }
  let data
  try{data=JSON.parse(await boundedText(r.body,1500000))}catch{}
  if(allowArray&&Array.isArray(data))return data
  check(data&&typeof data==='object'&&!Array.isArray(data),'渠道返回了无法识别的内容',502)
  const code=data.base_resp?.status_code??data.code
  if(code!==undefined&&code!==0&&code!=='0'){
    const n=Number(code)
    throw new Problem(n===9074?'签到人数较多，请稍后再试':n===1005?'账号不符合当前活动条件':
      '渠道拒绝请求'+(Number.isSafeInteger(n)?'（'+n+'）':''),502)
  }
  check(!data.error&&data.success!==false,'渠道未接受请求',502)
  return data
}
async function miniCall(id,c,path,body){
  const r=await json(miniHost(id)+path,sessionHeaders(c),body)
  return r.data??r
}
async function lobsterCall(c,path,body){
  const r=await json(lobster+path,sessionHeaders(c),body)
  check((r.code===0||r.code==='0')&&r.data&&typeof r.data==='object','有道未返回可用数据，请核对授权',502)
  return r.data
}
export function sessionSource(id){
  if(id==='cline')return {name:'Cline',kind:'openai',base:cline}
  if(id==='lobsterai')return {name:'LobsterAI',kind:'openai',base:lobster+'/api/proxy/v1'}
  if(Object.hasOwn(mini,id))return {name:id==='mcode-cn'?'MiniMax Code 国内':'MiniMax Code 国际',
    kind:'anthropic',bearer:true,base:miniHost(id)+'/mavis/api/v1/llm/v1'}
}
export async function renewSession(id,c){
  if(id==='trae')return renewTrae(c)
  if(id==='cline'){
    const r=await json(cline+'/auth/refresh',{}, {grantType:'refresh_token',refreshToken:c.refresh_token})
    const d=r.data??r
    const token=field(d.accessToken||d.access_token,16384)
    const expires=expiry(d.expiresAt??d.expires_at??d.expire_time)||(Number(d.expires_in)>0?Date.now()+Math.floor(d.expires_in*1000):0)
    check(!d.accountId||String(d.accountId)===c.uid,'续期对应的账号不一致，请重新导入',502)
    return {grant:normalizeGrant({...c,access_token:token,refresh_token:d.refreshToken||d.refresh_token||c.refresh_token},id),expires}
  }
  let token,refresh,seconds
  if(id==='lobsterai'){
    const r=await json(lobster+'/api/auth/refresh',{}, {...lobsterParams(c),refreshToken:c.refresh_token})
    token=r.data?.accessToken;refresh=r.data?.refreshToken;seconds=r.data?.expiresIn
  }else{
    check(Object.hasOwn(mini,id))
    const data=await json('https://account.minimax.'+mini[id]+'/oauth2/token',{},
      new URLSearchParams({grant_type:'refresh_token',refresh_token:c.refresh_token,client_id:'mcode-public',scope:'agent.default',audience:'agent-backend'}))
    check(!data.scope||String(data.scope).split(/\s+/).includes('agent.default'),'授权不含模型权限',502)
    token=data.access_token;refresh=data.refresh_token;seconds=data.expires_in
  }
  check(Number(seconds)>0&&Number.isSafeInteger(Math.round(Number(seconds)*1000)),'续期没有返回有效期，请重新导入',502)
  return {grant:normalizeGrant({...c,access_token:field(token,16384),refresh_token:refresh||c.refresh_token},id),expires:Date.now()+Math.floor(seconds*1000)}
}
export async function sessionCatalog(id,c,blocked=[],identity=0){
  if(id==='trae')return listTrae(c,blocked,identity)
  let models=[]
  if(id==='cline'){
    const d=await json(cline+'/models',sessionHeaders(c),undefined,true)
    const items=Array.isArray(d)?d:d.data
    if(Array.isArray(items))models=items.filter(m=>m&&m.enabled!==false).map(m=>({
      id:m.id,name:m.display_name||m.displayName||m.name,contextWindow:m.context_length||m.top_provider?.context_length||m.context,
      vision:(m.architecture?.input_modalities??m.input_modalities)?.includes('image')===true
    }))
  }else if(id==='lobsterai'){
    const d=await lobsterCall(c,'/api/models/available?'+new URLSearchParams(lobsterParams(c)))
    const raw=Array.isArray(d)?d:d.data
    if(Array.isArray(raw))models=raw.filter(m=>m?.enabled!==false).map(m=>({id:m.modelId,name:m.modelName,
      contextWindow:m.contextWindow,maxOutput:m.maxTokens,vision:m.supportsImage===true}))
  }else{
    check(Object.hasOwn(mini,id))
    const d=await miniCall(id,c,'/mavis/api/v1/models?region='+(id==='mcode-cn'?'cn':'en')+'&buildEnv=prod')
    const config=d.providers?.find(v=>v.providerId==='minimax')?.config
    if(config?.models){
      const order=Array.isArray(config.model_order)?config.model_order:[]
      for(const key of new Set([...order,...Object.keys(config.models)])){
        if(!Object.hasOwn(config.models,key))continue
        const m=config.models[key]
        if(m?.enabled===false||m?.disabled===true)continue
        models.push({id:key,name:m?.name,contextWindow:m?.limit?.context,maxOutput:m?.limit?.output,vision:m?.modalities?.input?.includes('image')===true})
      }
    }
  }
  const valid=models.filter(m=>m.id&&typeof m.id==='string'&&m.id.length<=150&&!blocked.includes(m.id))
  check(valid.length,'渠道未返回可用模型，已保留之前的目录',502)
  return valid.slice(0,120).map(m=>({id:m.id,name:String(m.name||m.id).slice(0,120),vision:m.vision,
    contextWindow:Number(m.contextWindow)>0?Number(m.contextWindow):undefined,maxOutput:Number(m.maxOutput)>0?Number(m.maxOutput):undefined}))
}
export async function sessionCredits(id,c){
  if(id==='trae')return creditsTrae(c)
  if(id==='cline'){
    check(/^[a-zA-Z0-9_-]+$/.test(c.uid),'Cline 账号缺少可用的标识',502)
    const r=await json(cline+'/users/'+encodeURIComponent(c.uid)+'/balance',sessionHeaders(c))
    const v=r.data?.balance
    return v==null||v===''?null:Number(v)/100000
  }
  if(id==='lobsterai'){
    const d=await lobsterCall(c,'/api/user/profile-summary')
    if(!Array.isArray(d.creditItems))return null
    const packs=d.creditItems.map(m=>({label:String(m.label||'积分包').slice(0,50),left:Number(m.creditsRemaining),expires:expiry(m.expiresAt)}))
      .filter(p=>!p.expires||p.expires>Date.now())
    return {total:packs.reduce((n,m)=>n+m.left,0),packs:packs.slice(0,60)}
  }
  check(Object.hasOwn(mini,id))
  const d=await miniCall(id,c,'/minimax-cloud/api/v1/credit/details')
  if(!Array.isArray(d.details))return d.total_count===0?0:null
  return d.details.reduce((n,m)=>n+Number(m.remaining_amount),0)
}

const points=n=>n!=null&&Number.isFinite(Number(n))&&Number(n)>=0?Number(n):null
const already={state:'already'},inactive={state:'inactive'},unknown={state:'uncertain'}
// A read-only probe has no submit callback. Only the confirmed action can claim.
// Never retry a claim, rotate identity, follow redirects or act on a challenge.
export async function confirmCheckin(id,c,beforeClaim){
  if(id==='trae')return checkinTrae(c,beforeClaim)
  if(Object.hasOwn(mini,id)){
    const path='/minimax-cloud/api/v1/signin/',zone='?timezone_id=Asia%2FShanghai'
    const panel=await miniCall(id,c,path+'status'+zone)
    const today=Array.isArray(panel.days)&&panel.days.find(d=>d.is_today===true)
    if(today?.status===3)return already
    if([1,4].includes(today?.status))return inactive
    check(today?.status===2,'渠道未确认今天可签到，未提交',502)
    if(!beforeClaim)return {state:'available',reward:points(today.points)}
    await beforeClaim()
    const d=await miniCall(id,c,path+'claim'+zone,{})
    return d.claim_result===1?{state:'claimed',credit:points(d.points)}:d.claim_result===2?already:unknown
  }
  check(id==='lobsterai','该渠道未接入签到')
  const base='/api/client-activities/'
  const slot=await lobsterCall(c,base+'slot?'+new URLSearchParams({placement:'desktop_sidebar',clientVersion:version,containerApiVersion:'2',platform:'web'}))
  if(slot.slotState!=='available')return inactive
  const code=slot.activity?.activityCode,rev=slot.activity?.configRevision
  check(typeof code==='string'&&/^[a-zA-Z0-9_-]{1,120}$/.test(code)&&Number.isSafeInteger(rev),'无法识别当前活动',502)
  const info=await lobsterCall(c,base+code+'/context?configRevision='+rev)
  if(info.state?.claimedToday===true)return already
  if(info.state?.claimedToday!==false||!Array.isArray(info.actions)||!info.actions.includes('check_in'))return inactive
  if(!beforeClaim)return {state:'available'}
  await beforeClaim()
  const d=await lobsterCall(c,base+code+'/actions/check_in',{configRevision:rev,idempotencyKey:crypto.randomUUID(),payload:{}})
  const result=d.result
  if(!result||result.success===false)return unknown
  const reward=points(result.creditsGranted??result.rewardCredits??result.credits)
  return reward!==null||result.success===true?{state:'claimed',credit:reward}:unknown
}
