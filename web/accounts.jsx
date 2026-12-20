import {useState,useRef,useEffect} from 'preact/hooks'
import {CalendarCheck,GripVertical,ArchiveRestore,KeyRound,LogIn,ChevronUp,RefreshCw,Trash2,Pencil,Check,LoaderCircle,ChevronRight,UsersRound} from 'lucide-preact'
import {api} from './client.js'
import {readBackup,sessions,sessionType,signable} from '../vendor/ofm/backup.js'
import providers from '../vendor/ofm/providers.json' with {type:'json'}

const channels=[...sessions,...providers]
const label=id=>channels.find(c=>c.id===id)?.name||id
export function poolModels(accounts,preferred){
  const list=accounts.filter(a=>a.enabled).flatMap(a=>a.models.filter(m=>!m.hidden).map(m=>({
    ...m,id:a.id+':'+m.id,pool:a.id,model:m.id,channel:label(a.provider),account:a.label,
    name:m.name||m.id,source:a.provider
  })))
  const groups=new Map()
  for(const m of list){
    const id='ordered:'+m.source+':'+m.model
    const first=groups.get(id)
    const count=(first?.count||0)+1
    if(!first||preferred?.get(id)===m.pool)groups.set(id,{...m,id,count})
    else first.count=count
  }
  for(const m of list)if(m.source==='trae')m.poolSize=groups.get('ordered:trae:'+m.model).count
  return [...Array.from(groups.values()).filter(m=>m.count>1),...list]
}
const date=n=>n?new Date(n).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'渠道未提供'
const rand=()=>crypto.randomUUID().replaceAll('-','')+crypto.randomUUID().replaceAll('-','')
const key='dsh.oauth'
const issuer='https://uts.kiloapps.io'
async function begin(channel,alias){
  if(location.protocol!=='https:')throw Error('需要用线上 HTTPS 网址登录')
  const kilo=channel==='kilo',verifier=rand(),state=rand()
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))
  const challenge=btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+','-').replaceAll('/','_').replaceAll('=','')
  const callback=location.origin+'/?ofm='+channel
  const params={code_challenge:challenge,code_challenge_method:'S256'}
  const auth=kilo?issuer+'/authorize':'https://openrouter.ai/auth'
  if(kilo)Object.assign(params,{response_type:'code',client_id:location.origin+'/oauth/client.json',
    redirect_uri:callback,scope:'kilo-gateway:inference',resource:'https://ai-gateway.kilo.ai',state})
  else Object.assign(params,{callback_url:callback+'&state='+state,key_label:'DSH NEXT Web'})
  sessionStorage.setItem(key,JSON.stringify({channel,alias,state,verifier,expires:Date.now()+600000}))
  location.assign(auth+'?'+new URLSearchParams(params))
}
export async function finishLogin(){
  const q=new URLSearchParams(location.search)
  if(!q.has('ofm'))return
  history.replaceState(null,'','/')
  const data=JSON.parse(sessionStorage.getItem(key)||'null')
  sessionStorage.removeItem(key)
  if(!data||data.expires<Date.now()||data.channel!==q.get('ofm')||data.state!==q.get('state')||
    (data.channel==='kilo'&&q.get('iss')!==issuer)||!q.get('code')||q.get('error'))throw Error('授权未完成或已过期，请重新登录')
  await api('poolAuthorize',{provider:data.channel,code:q.get('code'),verifier:data.verifier,label:data.alias,confirmed:true})
  return data.channel
}

const today=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,10)
const signed=a=>a.checkin?.day===today()&&['already','claimed'].includes(a.checkin.state)
const balanceLabel=id=>id==='cline'?'余额（美元）':sessionType(id)?'积分':({open_router:'密钥剩余额度（美元）',deepseek:'余额（元）',siliconflow:'余额'})[id]
const names={poolCheckin:'签到',poolStatus:'查签到',poolSync:'同步模型',poolBalance:'查余额'}
import {modelRate,held} from './trae-display.js'
function useCheckinExpiry(accounts){
  const [tick,setTick]=useState(0)
  useEffect(()=>{
    const now=Date.now()
    const next=Math.min(...accounts.filter(a=>a.checkin?.state==='refused')
      .map(a=>a.checkin.started+300000).filter(t=>t>now))
    if(!Number.isFinite(next))return
    const timer=setTimeout(()=>setTick(t=>t+1),next-now+50)
    return ()=>clearTimeout(timer)
  },[accounts,tick])
}
const problem=r=>['failed','uncertain','refused','device','unconfirmed'].includes(r.state)||r.preset===true
const messages={refused:'TRAE 签到繁忙（9074），请等 5 分钟再手动尝试',device:'该设备今天已签过（9095），未再次领取',unconfirmed:'领取后仍显示未签，今天不再提交，请在 TRAE 查看',available:'今日可签到',already:'今日已签到',claimed:'签到成功',pending:'正在处理',inactive:'当前无可领活动',failed:'未完成签到',uncertain:'结果待核对，请查看渠道记录'}
function signText(r){
  if(!r)return '尚未签到'
  if(r.state==='refused'&&r.started&&r.started+300000<=Date.now())return '上次签到繁忙（9074），可重新查签到'
  if(r.state==='pending'&&r.started<Date.now()-90000)return '上次结果待核对'
  return (messages[r.state]||'尚未查询')+(r.credit!=null?' · +'+r.credit+' 积分':'')+(r.streak?' · 连续 '+r.streak+' 天':'')
}
const modelIds=s=>s.split(/[\s,，]+/).map(v=>v.trim()).filter(Boolean)
const change=(ids,id)=>ids.includes(id)?ids.filter(k=>k!==id):ids.concat(id)
function available(a,op){
  if(!a.enabled)return false
  if(op==='poolStatus')return signable(a.provider)
  if(op==='poolCheckin')return signable(a.provider)&&!signed(a)&&!held(a)&&!(a.checkin?.state==='pending'&&a.checkin.started>Date.now()-90000)
  if(op==='poolBalance')return !!balanceLabel(a.provider)
  return true
}
function summary(r,op){
  if(op==='poolStatus')return signText(r)+(r.reward!=null?' · 预计 '+r.reward+' 积分':'')
  if(op==='poolCheckin')return signText(r)+(r.reason?' · '+r.reason:'')
  if(op==='poolBalance')return '余额已更新 · '+r.credits
  if(r.preset)return '实时目录为空，显示 '+r.count+' 个插件预置模型，未验证可用性'
  return '已获取 '+r.count+' 个模型'+(r.trae?' · 未发送聊天请求':'')
}
function Batch({accounts,op,refresh,Button,idle,close}){
  const [ids,set]=useState([]),[running,busy]=useState(false),[logs,log]=useState([]),[current,mark]=useState(''),[ended,end]=useState(false)
  const stop=useRef(false),locked=useRef(false)
  useEffect(()=>()=>{stop.current=true},[])
  const rows=accounts.filter(a=>['poolCheckin','poolStatus'].includes(op)?signable(a.provider):op==='poolBalance'?balanceLabel(a.provider):true)
  const eligible=rows.filter(a=>available(a,op))
  async function submit(){
    if(locked.current||!ids.length)return
    idle()
    const selected=eligible.filter(a=>ids.includes(a.id))
    if(!selected.length||!confirm('仅处理选中的 '+selected.length+' 个账号，确认批量'+names[op]+'？'+(op==='poolCheckin'?'请确认这些是你有权操作且符合活动规则的账号。':'')))return
    locked.current=true;busy(true)
    try{
      for(const a of selected){
        if(stop.current)break
        mark(a.id)
        try{
          const r=await api(op,{id:a.id,confirmed:true})
          log(old=>old.concat({id:a.id,text:summary(r,op),bad:problem(r)}))
        }catch(e){
          log(old=>old.concat({id:a.id,text:e.message,bad:true}))
          if(e.message==='请先登录')break
        }
      }
    }finally{
      mark('');end(true);busy(false);await refresh()
    }
  }
  return <section class="batch">
    <div class="line"><h3>批量{names[op]}</h3>
      {running?<Button fn={()=>{stop.current=true}}>停止后续操作</Button>:<Button fn={close}>返回账号池</Button>}</div>
    <p class="dim">{op==='poolCheckin'?'跨渠道选择自己的账号。跳过停用、今日已签和渠道不支持的账号。只执行本次，不设定时任务。':op==='poolStatus'?'只向渠道查询今天的状态，不领取积分。':'可跨渠道勾选，失败的账号保留原数据。'}</p>
    {!rows.length&&<p>还没有支持此操作的账号。请先导入授权。</p>}
    {!running&&!ended?<div class="line wrap">
      <Button disabled={!eligible.length} fn={()=>set(eligible.map(a=>a.id))}>全选可用 ({eligible.length})</Button>
      <Button disabled={!ids.length} fn={()=>set([])}>清空</Button>
      <div class="grow"/><Button className="primary" disabled={!ids.length} fn={submit}>确认{names[op]} {ids.length} 个</Button>
    </div>:<><progress aria-label="批量操作进度" value={logs.length} max={ids.length}/><div role="status">{ended?(logs.length===ids.length?'处理完成':'已停止'):'处理中'} · {logs.length} / {ids.length}　异常或待核对 {logs.filter(v=>v.bad).length}</div></>}
    {rows.map(a=>{
      const done=logs.find(v=>v.id===a.id)
      const status=done?.text||(current===a.id?'处理中…':!a.enabled?'已停用':op==='poolCheckin'&&signed(a)?'今日已签到':op==='poolCheckin'&&held(a)?signText(a.checkin):ids.includes(a.id)?(ended?'未执行':'待处理'):'')
      return <label class="line batch-row" key={a.id}>
        <input type="checkbox" checked={ids.includes(a.id)} disabled={running||ended||!available(a,op)} onChange={()=>set(change(ids,a.id))}/>
        <div><strong>{a.label}</strong><small>{label(a.provider)}</small></div><div class="grow"/>
        <span class={done?.bad?'error':done?'blue':'dim'}>{status}</span></label>
    })}
  </section>
}
function Models({a,update,Button,choose,disabled}){
  const [query,filter]=useState(''),[editing,edit]=useState(false)
  const manual=!sessionType(a.provider)&&!['kilo','open_router'].includes(a.provider)
  const list=a.models.filter(m=>(m.name+' '+m.id).toLowerCase().includes(query.trim().toLowerCase()))
  return <div class="catalog">
    <div class="line"><input type="search" placeholder="搜索模型名称或 ID" value={query} onInput={e=>filter(e.target.value)}/>
      {manual&&<Button disabled={disabled} fn={()=>edit(!editing)}>{editing?'取消':'编辑 ID'}</Button>}</div>
    {editing?<form onSubmit={e=>{e.preventDefault();const ids=modelIds(e.currentTarget.elements.entriesList.value);if(ids.length)update(a,'poolModels',{models:ids}).then(ok=>{if(ok)edit(false)})}}>
      <textarea name="entriesList" aria-label="模型 ID 列表" required defaultValue={a.models.map(m=>m.id).join('\n')}/><small>每行一个模型 ID，保存后替换此账号的当前列表。</small>
      <button disabled={disabled} class="primary">保存模型列表</button></form>:
      list.map(m=><div class="line model-row" key={m.id}>
        <Button className="label" disabled={disabled||m.hidden||!a.enabled} fn={()=>choose(a.id+':'+m.id)}>
          <div><strong>{m.name}</strong><small>{[m.preset?'预置 · 未验证':'',modelRate(m),m.name!==m.id?m.id:'',m.vision?'识图':'',m.contextWindow?Math.round(m.contextWindow/1000)+'K':''].filter(Boolean).join(' · ')}</small></div>
        </Button>
        <Button disabled={disabled} fn={()=>update(a,'poolVisibility',{model:m.id,hidden:!m.hidden})}>{m.hidden?'恢复':'隐藏'}</Button>
      </div>)}
  </div>
}
export function Pool({accounts,refresh,Button,choose,initial='trae',idle}){
  useCheckinExpiry(accounts)
  const [channel,select]=useState(channels.some(c=>c.id===initial)?initial:'trae'),[pending,busy]=useState(''),[info,note]=useState(''),[bad,fail]=useState('')
  const [preview,previewBackup]=useState(null),[picks,pick]=useState([]),[manual,setManual]=useState(false)
  const [active,setActive]=useState(null),[query,filter]=useState(''),[batch,setBatch]=useState(null)
  const input=useRef(),alias=useRef(),locked=useRef(false),all=useRef(false),drag=useRef(),panel=useRef()
  const list=accounts.filter(a=>a.provider===channel),current=channels.find(c=>c.id===channel)
  const session=sessionType(channel),auth=channel==='kilo'||channel==='open_router'
  const run=async (id,fn)=>{
    if(locked.current)return false
    idle()
    locked.current=true;busy(id);note('');fail('')
    try{await fn();return true}catch(e){fail(e.message||'操作未完成，请重试');return false}finally{busy('');locked.current=false}
  }
  const update=(a,op,opts={})=>run(a.id,async()=>{
    const r=await api(op,{id:a.id,...opts})
    await refresh()
    if(op==='poolSync')setActive(a.id)
    if(names[op]){
      const txt=a.label+' · '+summary(r,op)
      if(problem(r))fail(txt)
      else note(txt)
    }
  })
  const review=async e=>{
    const file=e.currentTarget.files?.[0];e.currentTarget.value=''
    if(!file)return
    previewBackup(null)
    await run('read',async()=>{
      if(file.size>10000000)throw Error('备份过大，请选 10 MB 以内的 JSON')
      let json
      try{json=JSON.parse(await file.text())}catch{throw Error('文件无法读取，请选原插件导出的 JSON 备份')}
      const result=readBackup(json,all.current?'all':channel)
      if(!result.rows.length)throw Error('未找到该渠道的兼容授权。请选择原插件「备份与恢复」导出的渠道账号备份。')
      previewBackup(result);pick([])
    })
  }
  function importRows(){
    if(!picks.length||!confirm('只导入你有权使用和共享的账号。相同账号会更新授权并清空模型目录。共用密码的人可以使用和删除账号，可能消耗积分。确认继续？'))return
    run('save',async()=>{
      const rows=preview.rows.filter((_,i)=>picks.includes(i))
      const r=await api('poolImport',{rows,confirmed:true})
      previewBackup(null);pick([]);await refresh();select(rows[0].provider);filter('')
      note('已保存 '+r.inserted+' 个账号。'+(r.inserted<picks.length?'部分账号正在更新或已到容量上限。':'')+'请同步模型。')
    })
  }
  const add=e=>{
    e.preventDefault()
    const data=Object.fromEntries(new FormData(e.currentTarget))
    if(!confirm('密钥将加密存入云端。共用网站密码的人可用此账号，可能消耗额度或产生服务商费用。确认继续？'))return
    run('save',async()=>{
      await api('poolAdd',{...data,models:modelIds(data.model||''),provider:channel,confirmed:true});await refresh();setManual(false);note('账号已保存，尚未发起模型请求。')
    })
  }
  function openBatch(op){setBatch(op);previewBackup(null);setManual(false);fail('');note('')}
  function browse(ch){
    select(ch.id);setActive(null);previewBackup(null);setManual(false);note('');fail('')
    if(panel.current)panel.current.scrollTop=0
  }
  const inUse=ch=>accounts.filter(a=>a.provider===ch.id).length
  const visible=channels.filter(ch=>(ch.name+' '+ch.id).toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a,b)=>Number(!!inUse(b))-Number(!!inUse(a)))
  return <div class="accounts">
    <nav aria-label="渠道"><input type="search" aria-label="搜索渠道" placeholder={'搜索 '+channels.length+' 个渠道'} value={query} onInput={e=>filter(e.target.value)}/>
      {visible.map((ch,i)=><Button disabled={!!pending||!!batch} className={ch.id===channel?'selected':''} key={ch.id} fn={()=>browse(ch)}>
        <span aria-hidden="true" class={'monogram c'+i%5}>{ch.id==='trae'?'T':ch.name[0]}</span><span>{ch.name}</span>{inUse(ch)>0&&<small>{inUse(ch)}</small>}
      </Button>)}
      {!visible.length&&<small>没有匹配的渠道</small>}
    </nav>
    {batch?<Batch accounts={accounts} Button={Button} refresh={refresh} op={batch} idle={idle} close={()=>setBatch(null)}/>:<section key={channel} ref={panel}>
      <div class="line wrap"><h3>{current.name} 账号管理</h3><small>已启用 {list.filter(a=>a.enabled).length} / {list.length}</small></div>
      <div class="line wrap batch-tools">
        <Button disabled={!!pending} icon={CalendarCheck} fn={()=>openBatch('poolCheckin')}>批量签到</Button>
        <Button disabled={!!pending} fn={()=>openBatch('poolStatus')}>批量查签到</Button>
        <Button disabled={!!pending} fn={()=>openBatch('poolBalance')}>批量查余额</Button>
        <Button disabled={!!pending} fn={()=>openBatch('poolSync')}>批量同步模型</Button>
      </div>
      <p class="dim">账号由共用密码的人共同管理。授权加密存储，不回显。拖动可排序。{channel==='trae'&&'点账号下的模型可固定账号。聊天框下可开启自动换号，只在回答开始前尝试同一模型，最多 3 个账号。'}</p>
      {session?<><div class="line wrap">
        <input type="file" accept=".json,application/json" hidden ref={input} onChange={review}/>
        <Button icon={ArchiveRestore} className="primary" disabled={!!pending} fn={()=>{all.current=false;input.current.click()}}>导入 {channel==='trae'?'TRAE':current.name} 备份</Button>
        <Button disabled={!!pending} fn={()=>{all.current=true;input.current.click()}}>多渠道导入</Button>
      </div>
      {!preview&&<details open={!list.length}><summary>如何从原版接入？</summary>
        <ol><li>打开原插件的「备份与恢复」，导出已登录账号的渠道备份。不要把它当聊天附件发送。</li>
        <li>选择 JSON，勾选自己的账号。多渠道导入支持 TRAE、MiniMax Code 国内和国际版、LobsterAI、Cline。未选内容留在浏览器。</li>
        <li>同步模型，选择想用的模型。仅在点击确认后签到。服务商可能限制云端访问，授权失效请重新导入。</li></ol>
        <small>采用原插件的非官方渠道，仅访问对应的固定服务地址。API 密钥和应用登录账号分开管理。{channel==='lobsterai'?'有道签到取决于网页端是否有活动。':''}</small>
      </details>}
      {preview&&<div class="acct review"><b>确认要恢复的账号</b><small>仅发送所选账号的授权和使用限制，跳过 {preview.skipped} 条未选渠道、重复或不兼容的记录。</small>
        {preview.rows.map((a,i)=><label key={i} class="line wrap"><input type="checkbox" checked={picks.includes(i)} disabled={!!pending||(!picks.includes(i)&&picks.length>=25)} onChange={()=>pick(change(picks,i))}/>{label(a.provider)} · {a.label} · {a.enabled?'启用':'停用'}<small>{date(a.expires)}{a.grant.refresh_token?' · 可续期':''}</small></label>)}
        <div class="line wrap"><Button disabled={!!pending} fn={()=>previewBackup(null)}>取消</Button>
          <Button disabled={!!pending} fn={()=>pick(preview.rows.slice(0,25).map((_,i)=>i))}>选择前 25 个</Button><div class="grow"/>
          <Button disabled={!!pending||!picks.length} className="primary" fn={importRows}>确认导入 {picks.length} 个</Button></div></div>}</>:

        <>{auth&&<><div class="line wrap"><input aria-label="账号备注" placeholder="账号备注（选填）" ref={alias} maxLength={48}/><Button icon={LogIn} className="primary" disabled={!!pending} fn={()=>{if(confirm('将离开当前页面前往 '+current.name+' 授权，未发送的草稿会丢失。共用密码的人也能用这个账号，继续？'))run('auth',()=>begin(channel,alias.current.value.trim()||current.name+' '+(list.length+1)))}}>登录 {current.name}</Button></div>
        <p class="dim">默认使用 {current.model}，同步可获取更多免费模型。移除后还可到服务商网站撤销授权。</p></>}
        <Button icon={KeyRound} className="outline" fn={()=>setManual(!manual)}>{manual?'收起':'通过 API 密钥添加'}</Button>
        {manual&&<form class="acct" onSubmit={add}>
          <small>只发往 {current.base}。{auth?'仅用免费模型。':'调用可能收费，请核对服务商的计费规则。'}</small>
          <label>账号备注<input required maxLength={48} name="label" defaultValue={current.name+' '+(list.length+1)}/></label>
          {!auth&&<label>模型 ID（每行一个，最多 120 个）<textarea required name="model" placeholder={current.model}/></label>}
          <label>服务商 API 密钥<input required name="key" type="password" autoComplete="new-password" maxLength={4096}/></label>
          <button disabled={!!pending} class="primary">加密保存</button>
        </form>}</>}
      {pending&&<small class="line"><LoaderCircle size={14} class="spin"/>正在处理…</small>}
      {bad&&<p role="alert" class="error">{bad}</p>}{info&&<p role="status" class="blue">{info}</p>}
      {list.map((a,i)=><div class="acct" key={a.id} draggable={!pending&&list.length>1}
        onDragStart={e=>{drag.current=a;e.dataTransfer.setData('text/plain',String(i+1))}} onDragEnd={()=>drag.current=null}
        onDragOver={e=>{if(drag.current)e.preventDefault()}} onDrop={e=>{e.preventDefault();if(drag.current&&drag.current.id!==a.id)update(drag.current,'poolMove',{target:a.id});drag.current=null}}>
        <div class="line wrap">{list.length>1&&<GripVertical size={15} class="dim"/>}<small>#{i+1}</small><i class={'status-dot '+(!a.enabled?'off':'')}/><b>{a.label}</b>
          <Button disabled={!!pending} title="修改备注" icon={Pencil} fn={()=>{const name=prompt('修改账号备注',a.label);if(name?.trim())update(a,'poolRename',{label:name.trim()})}}/>
          <div class="grow"/><Button disabled={!!pending} role="switch" aria-checked={!!a.enabled} fn={()=>update(a,'poolToggle',{enabled:!a.enabled})}>{a.enabled?'已启用':'已停用'}</Button></div>
        <small>有效期　{date(a.expires)}{a.refreshable?' · 使用时续期':''}</small>
        {balanceLabel(a.provider)&&<div class="line wrap">
          <small>{balanceLabel(a.provider)}　<strong>{!a.checked?'尚未查询':a.credits??'未能获取'}</strong>{a.checked>0&&'　更新于 '+date(a.checked)}</small>
          <div class="grow"/><Button disabled={!!pending||!a.enabled} fn={()=>update(a,'poolBalance')}>{session&&channel!=='cline'?'查积分':'查余额'}</Button></div>}
        {!!a.packs?.length&&<details class="credit-packs">
          <summary>积分明细 · {a.packs.length} 个积分包</summary>
          {a.packs.map(p=><div class="line wrap"><small>{p.label}</small><strong>{+p.left.toFixed(4)}{p.limit?' / '+p.limit:''}</strong>
            <div class="grow"/><small>{p.expires?date(p.expires)+' 到期':'未提供到期时间'}</small></div>)}
        </details>}
        {signable(channel)&&<div class="line wrap"><small>签到　{a.checkin?.day===today()?signText(a.checkin):'今日尚未查询'}</small>
          <div class="grow"/><Button disabled={!!pending||!a.enabled} fn={()=>update(a,'poolStatus')}>查签到</Button>
          <Button icon={CalendarCheck} disabled={!!pending||!available(a,'poolCheckin')}
          fn={()=>{if(confirm('确认给 '+current.name+' 的 '+a.label+' 手动签到？请确认符合渠道活动规则。'))return update(a,'poolCheckin',{confirmed:true})}}>{signed(a)?'已签到':'签到'}</Button></div>}
        <div class="line wrap">
          {i>0&&<Button title="置顶账号" icon={ChevronUp} disabled={!!pending} fn={()=>update(a,'poolFirst')}>置顶</Button>}
          <div class="grow"/>
          <Button icon={RefreshCw} disabled={!a.enabled||!!pending} fn={()=>update(a,'poolSync')}>同步模型</Button>
          <Button disabled={!a.enabled||!a.models.length||!!pending} fn={()=>setActive(a.id===active?null:a.id)}>模型 ({a.models.length})<ChevronRight size={14}/></Button>
          <Button className="danger" title="删除账号" icon={Trash2} disabled={!!pending} fn={()=>{if(confirm('从云端移除这个账号？不会删除服务商处的账号。'))update(a,'poolDelete')}}/>
        </div>
        {active===a.id&&<Models a={a} update={update} Button={Button} choose={choose} disabled={!!pending}/>}
      </div>)}
      {!list.length&&!preview&&!manual&&<div class="empty-pool"><UsersRound size={26}/>尚未添加 {current.name} 账号</div>}
    </section>}
  </div>
}
