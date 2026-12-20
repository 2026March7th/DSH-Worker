// TRAE CN metadata from Jet Hub 2.21.261109 (MIT) plus support for
// nested responses and explicit Max entries. Only public model metadata.
export const functions=['ui_builder_v2','solo_coder','chat_v3','solo_builder','builder_v3','builder','chat',
  'inline_chat','git_ai','custom_agent_generation','utils','code_reviewer','code_review_summary','solo_agent',
  'solo_agent_remote','solo_work_remote','solo_agent_lite','solo_work_lite','solo_design_lite',
  'solo_design_remote','multimodal','system_diagnosis']
const routeOrder=['solo_agent','solo_work_lite','solo_agent_remote','solo_work_remote','solo_agent_lite',
  'chat_v3','builder_v3','solo_coder','solo_design_lite','solo_design_remote','git_ai','code_reviewer',
  'code_review_summary','multimodal','system_diagnosis']
export const fallbackRoutes=routeOrder.slice(0,8)
const presets=[
  ['DeepSeek-V4-Flash-Official','DeepSeek V4 Flash Official'],['Doubao-Seed-2.1-Pro','Doubao Seed 2.1 Pro'],
  ['seed-code-pro-0430','Seed Code Pro 0430'],['Doubao-Seed-2.1-Turbo','Doubao Seed 2.1 Turbo'],
  ['Doubao-Seed-2.0-Code','Doubao Seed 2.0 Code'],['glm-5.2','GLM-5.2'],['glm-5-turbo','GLM-5 Turbo'],
  ['glm-5','GLM-5'],['DeepSeek-V4-Pro','DeepSeek V4 Pro'],['DeepSeek-V4-Flash','DeepSeek V4 Flash'],
  ['kimi-k3','Kimi K3'],['kimi-k2.7-code','Kimi K2.7 Code'],['kimi-k2.6','Kimi K2.6'],
  ['minimax-m3','MiniMax M3'],['qwen-3.7-plus','Qwen 3.7 Plus'],['sagitta','Sagitta'],['aquila','Aquila']
]
export function presetTrae(blocked=[]){
  return presets.filter(([id])=>!blocked.includes(id)).map(([id,name])=>
    ({id,name,contextWindow:200000,route:'solo_work_lite',preset:true}))
}
export function planIdentity(entries){
  if(!Array.isArray(entries))return null
  const plans=[[100,100],[6,3],[4,2],[1,1],[8,5],[0,0]]
  return plans.find(([product])=>entries.some(p=>p&&!p.is_hide&&Number(p.entitlement_base_info?.product_type)===product))?.[1]??0
}
const limit=(...values)=>values.map(Number).find(n=>Number.isSafeInteger(n)&&n>0&&n<=10000000)
// Keep the channel's spelling and order. A Max route can have different options.
function thinkingMenu(m){
  let config=m.reasoning_effort_config??m.ReasoningEffortConfig
  if(typeof config==='string'){
    try{config=JSON.parse(config)}catch{config=null}
  }
  const items=config?.options??config?.Options
  if(!Array.isArray(items)||(config.support_thinking??config.SupportThinking)===false)return {efforts:[]}
  const efforts=[]
  for(const item of items){
    const raw=typeof item==='string'?item:[item?.openclawLevel,item?.level,item?.Level].find(v=>typeof v==='string'&&v.trim())
    const value=raw?.trim()
    if(!value||value.length>64||/[\x00-\x1f\x7f]/.test(value)||efforts.includes(value))continue
    efforts.push(value)
    if(efforts.length===24)break
  }
  const level=config.default_level??config.DefaultLevel
  const declared=typeof level==='string'?level.trim():''
  return {efforts,effortDefault:efforts.includes(declared)?declared:undefined}
}
function contact(m){
  let cfg=m.display_contact_config??m.DisplayContactConfig
  if(typeof cfg==='string'&&cfg){
    try{cfg=JSON.parse(cfg)}catch{return null}
  }
  return cfg||{}
}
function costOf(cfg){
  const pricing=cfg?.consumption_rate??cfg?.ConsumptionRate
  const rate=(pricing?.data??pricing?.Data)?.rate
  if((pricing?.enable??pricing?.Enable)===false||typeof rate!=='number'||!Number.isFinite(rate)||rate<0)return
  const discount=cfg?.activity_discount??cfg?.ActivityDiscount
  const data=discount?.data??discount?.Data
  const active=data?.current??data?.Current
  const ends=Number(active?.end_at??active?.endAt??data?.end_at??data?.endAt)
  if(ends>0&&ends*1000<=Date.now())return
  return {rate,...(ends>0?{until:ends*1000}:{})}
}
function entitled(m,identity,cfg){
  if(cfg===null)return false
  const access=cfg?.access??cfg?.Access
  const data=access?.data??access?.Data
  const plans=data?.identity_list??data?.IdentityList
  if((access?.enable??access?.Enable)!==false&&Array.isArray(plans)&&plans.length)
    return plans.some(v=>(typeof v==='number'||typeof v==='string'&&/^\d+$/.test(v))&&Number(v)===(identity??0))
  return !/^qwen[-_ ]?4[-_ ]?max$/i.test(m.config_name??m.ConfigName)
}
export function groupsOf(body){
  const groups=body?.function_configs??body?.FunctionConfigs??body?.data?.function_configs??body?.data?.FunctionConfigs
  return Array.isArray(groups)?groups:[]
}
export function hasEntries(groups){
  return groups.some(g=>routeOrder.includes(g?.function??g?.Function)&&(g?.config_info_list??g?.ConfigInfoList)?.length>0)
}
export function catalogFromResponse(body,blocked=[],identity=0){
  const groups=groupsOf(body),candidates=new Map()
  for(const route of routeOrder){
    for(const group of groups){
      if((group?.function??group?.Function)!==route)continue
      const rows=group.config_info_list??group.ConfigInfoList
      if(!Array.isArray(rows))continue
      for(const m of rows){
        const id=m?.config_name??m?.ConfigName
        const display=m?.display_config??m?.DisplayConfig??{}
        if(!m||typeof m!=='object')continue
        const cfg=contact(m)
        const usage=m?.usage??m?.Usage
        if(typeof id!=='string'||!id.trim()||id.length>150||/[\x00-\x1f]|^custom_model|__(dev|max)$/i.test(id)||
          (usage&&usage!=='chat_completion')||(m.config_switch??m.ConfigSwitch)===false||m.status===false||
          m.is_invisible_to_user||m.IsInvisibleToUser||m.is_custom_model||display.is_custom_model||display.IsCustomModel||
          Number(m.config_source)===2||blocked.includes(id)||!entitled(m,identity,cfg))continue
        const name=String(display.display_name||display.DisplayName||m.display_name||m.display_model_name||id).slice(0,120)
        const raw=m.model_detail_list??m.ModelDetailList
        const details=Array.isArray(raw)?raw:[]
        const detail=suffix=>details.find(d=>{
          const key=d?.model_name??d?.ModelName
          return typeof key==='string'&&key.length<=300&&key.endsWith(suffix)
        })
        const dev=detail('__dev'),wide=detail('__max')
        const windows=m.context_window_tokens??m.ContextWindowTokens
        const context=limit(windows?.dev,windows?.Dev,m.context_window_size?.max?.[0],m.context_window_size?.max,m.prompt_max_tokens)
        const maxFlag=display.max_mode??display.MaxMode
        const max=maxFlag===false?undefined:limit(windows?.max,windows?.Max)
        const menu=thinkingMenu(m)
        const vision=(m.multimodal??display.multimodal??display.Multimodal)===true
        if(!candidates.has(id))candidates.set(id,[])
        candidates.get(id).push({route,name,dev:dev||details[0],wide:wide||(maxFlag===true&&details[0]),context,max,vision,
          menu,cost:costOf(cfg),maxFlag})
      }
    }
  }
  const models=[]
  for(const [id,rows] of candidates){
    // A route with explicit effort support supplies more complete metadata.
    rows.sort((a,b)=>Number(!!b.menu.efforts.length)-Number(!!a.menu.efforts.length)||
      routeOrder.indexOf(a.route)-routeOrder.indexOf(b.route))
    const best=rows[0],base=best.context||rows.find(r=>r.context)?.context
    const put=(key,name,r,d,contextWindow)=>models.push({
      id:key,name,route:r.route,config:id,cost:r.cost,...r.menu,
      contextWindow,vision:r.vision,maxOutput:limit(d?.max_tokens,d?.MaxTokens)
    })
    put(id,best.name,best,best.dev,base||best.max||200000)
    const maxId=id+'-max'
    if(maxId.length>150||blocked.includes(maxId)||candidates.has(maxId))continue
    const extended=rows.find(r=>(r.wide||r.maxFlag===true)&&r.max>(r.context||base||0))
    if(extended)put(maxId,best.name+' (Max)',extended,extended.wide,extended.max)
  }
  return models.slice(0,120)
}
