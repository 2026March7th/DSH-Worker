/* OFM channel-pack v1, Jet (MIT), see LICENSE-channel-pack.txt.
 * The local file picker retains unrelated providers and personal information
 * on the user's device. No raw file upload, custom hosts or executable input. */
// Separate app sessions from API keys even when OFM uses the same channel id.
export const sessions=[
  {id:'trae',name:'TRAE (字节)',source:'trae'},
  {id:'mcode-cn',name:'MiniMax Code (国内)',source:'minimax'},
  {id:'mcode-intl',name:'MiniMax Code (国际)',source:'minimaxintl'},
  {id:'lobsterai',name:'LobsterAI (有道)',source:'lobsterai'},
  {id:'cline',name:'Cline',source:'cline',checkin:false}
]
export const sessionType=id=>sessions.find(v=>v.id===id)
export const signable=id=>!!sessionType(id)&&sessionType(id).checkin!==false
export function expiry(raw){
  const n=Number(raw)
  if(Number.isFinite(n))return n>0?Math.round(n<1e12?n*1000:n):0
  return (typeof raw==='string'&&Date.parse(raw))||0
}
export function normalizeGrant(c,provider="trae"){
  if(!c||typeof c!=='object')throw Error('备份缺少授权信息')
  const grant={}
  const extra=provider==='trae'?{machine_id:128,device_id:128}:provider==='lobsterai'?{uuid:128,user_id:128,first_keyfrom:512,latest_keyfrom:512}:{}
  for(const [k,max] of Object.entries({uid:256,access_token:16384,refresh_token:16384,...extra})){
    const v=c[k]??''
    if(typeof v!=='string'||v.length>max||/[^\x21-\x7e]/.test(v))throw Error('账号数据格式不支持')
    if(v)grant[k]=v
  }
  if(!grant.uid||!grant.access_token)throw Error('请在原插件重新登录后导出')
  if(provider==='cline'&&!grant.access_token.startsWith('workos:'))grant.access_token='workos:'+grant.access_token
  return grant
}
export function readBackup(value,channel='trae'){
  if(!value||typeof value.format!=='string'||!/^[a-z][a-z0-9-]*\/backup$/i.test(value.format)||
    value.version!==1||!Array.isArray(value.accounts)||!value.credentials||typeof value.credentials!=='object')
    throw Error('请选择 Our Free Model 的「备份与恢复」导出的 v1 JSON 文件')
  const rows=[],seen=new Set()
  for(const a of value.accounts){
    const type=sessions.find(v=>v.source===a?.provider)
    if(!type||(channel!=='all'&&type.id!==channel)||!Object.hasOwn(value.credentials,a.credentialRef))continue
    if(value.permanentLocks?.[type.source]||value.providerClosed?.[type.source]||Number(a.policyBlockedAtMs)>0)continue
    const blocked=value.disabledModels?.[type.source]||{}
    try{
      const c=JSON.parse(value.credentials[a.credentialRef])
      c.uid=String(type.id==='trae'?(c.uid||''):(c.account_id||c.uid||c.user_id||a.id||''))
      if(type.id==='trae'){
        c.device_id??=c.deviceId
        c.machine_id??=c.machineId
        if(typeof c.device_id==='number'&&Number.isSafeInteger(c.device_id))c.device_id=String(c.device_id)
      }
      const grant=normalizeGrant(c,type.id)
      const key=type.id+':'+grant.uid
      if(seen.has(key))continue
      seen.add(key)
      const name=String(a.nickname||c.nickname||'')
      const masked=name.match(/\d{3}\*{3,}\d{2,4}/)?.[0]||(type.name.split(' ')[0]+' · '+(rows.length+1))
      const expires=expiry(c.expires_at)||expiry(c.expire_time)||expiry(a.expiresAt)
      if(a.refreshable===false)delete grant.refresh_token
      rows.push({provider:type.id,grant,label:masked,expires,enabled:a.enabled!==false,
        until:Number(a.suspendedUntil)||0,disabled:Object.keys(blocked).filter(k=>blocked[k]),
        limits:Object.fromEntries(Object.entries(a.modelRateLimits||{}).filter(([,v])=>Number(v)>Date.now()))})
    }catch{/* One obsolete record must not expose its contents or block others. */}
  }
  return {rows,skipped:value.accounts.length-rows.length}
}
