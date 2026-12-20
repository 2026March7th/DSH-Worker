import {minimumLength,unsupportedCharacters,characterHint,passwordProof,replacement} from './password.js'
import {Pool,poolModels,finishLogin} from './accounts.jsx'
import {modelRate} from './trae-display.js'
import {ModelPicker} from './picker.jsx'
import {ProviderForm} from './provider.jsx'
import {Reasoning,AccountNotice} from './response.jsx'
import {EffortPicker,effortKey,effortName} from './effort.jsx'
import {render} from 'preact'
import {useState,useEffect,useRef} from 'preact/hooks'
import {PanelLeft,Bell,X,Search,Folder,FolderOpen,FolderPlus,MessageCirclePlus,Plus,ArrowUp,Copy,Check,Download,GitFork,RotateCcw,Settings,Store,LockKeyhole,Ellipsis,Square,FileText,Paperclip,Pin,Archive,Pencil,Trash2,ChevronDown,LogOut,Clock3,FilePlus2,Network,Feather,ChevronRight,UserRound,TableProperties,ChevronUp,UsersRound,Settings2,Terminal,Code2,Sparkles,Bot,MessageSquareText,Upload,ListChecks,Eye,EyeOff,RefreshCw,LoaderCircle,ChartNoAxesColumn,BookOpen,ArrowLeft,Monitor,Sun,Moon,SlidersHorizontal} from 'lucide-preact'
import {FileManager} from './files.jsx'
import {transfer,saveLocal,blocked} from './transfers.js'
import {canAttach} from '../src/file-codec.js'
import {api,stream,md,download,relative,selectFile,exportTrace,exportMarkdown,readHistory} from './client.js'
import {notificationCopy} from '../vendor/dsh/notifications.ts'
import {appIconLabel,isDesktopAppIcon} from '../vendor/dsh/app-icon.ts'
import {StopSequence} from '../vendor/harness/stop-sequence.ts'
import {contextOccupancy} from '../vendor/harness/context-occupancy.ts'

const narrow=()=>matchMedia('(max-width:760px)').matches
const $=s=>document.querySelector(s)
const modes={agent:'标准模式',ptc:'PTC 模式',minimal:'极简模式'}
const modeNotes={agent:'处理代码、文件和资料。可引用工作区文件，修改内容由你确认保存。',ptc:'包含标准模式的能力，可对多份文本批量筛选、去重、统计和汇总。',minimal:'精简上下文，使用最近 4 轮、最多 8000 字历史。只读，适合简短问答。'}
const modeIcons={agent:Bot,ptc:Network,minimal:Feather}
const noWrites=()=>s.mode==='minimal'||s.readonly
const defaults=()=>({filter:'',stats:false,unique:false})
const pref=(k,d='')=>localStorage.getItem('dsh.'+k)??d
const save=(k,v)=>localStorage.setItem('dsh.'+k,v)
const icon=()=>isDesktopAppIcon(pref('icon'))?pref('icon'):'default'
const init=()=>({home:null,chat:null,turns:[],space:'default',files:[],draft:'',skill:'',running:null,popup:null,
  sidebar:!narrow(),tab:'对话',query:'',showArchive:false,hide:new Set(),login:'',loading:false,
  mode:Object.hasOwn(modes,pref('mode'))?pref('mode'):'agent',batch:defaults(),readonly:pref('readonly')==='1',model:pref('model','kilo-auto/free'),
  efforts:new Map(),preferred:new Map(),providers:JSON.parse(sessionStorage.getItem('dsh.providers')||'[]')})
let s=init(),toast='',timer,epoch=0
const stopSequence=new StopSequence(()=>800,()=>{})
const repaint=()=>render(<App/>,document.getElementById('root'))
function notify(msg){toast=msg;clearTimeout(timer);timer=setTimeout(()=>{toast='';repaint()},3500);repaint()}
function error(e){if(e?.name!=='AbortError')notify(e?.message||'操作失败，请检查网络')}
const run=fn=>(...args)=>{try{Promise.resolve(fn(...args)).catch(error)}catch(e){error(e)}}
function popup(type,data={}){s.popup={type,...data};repaint()}
function close(){toast="";s.popup=null;repaint()}
function theme(){
  const v=pref('theme','system')
  const dark=v==='dark'||(v==='system'&&matchMedia('(prefers-color-scheme: dark)').matches)
  document.body.toggleAttribute('data-ds-dark-theme',dark)
  document.body.style.setProperty('--content',pref('size','16')+'px')
  $('link[rel=icon]').href='./'+icon()+'.png'
}
const current=()=>s.home.spaces.find(v=>v.id===s.space)
const selected=()=>s.home.files.filter(f=>s.files.includes(f.id))
const models=()=>[...s.home.models,...s.providers,...poolModels(s.home.accounts||[],s.preferred)]
const model=()=>models().find(m=>m.id===s.model)||s.home.models[0]
function selectedEffort(m){
  if(!m.efforts?.length)return ''
  const key=effortKey(m)
  if(!s.efforts.has(key))s.efforts.set(key,pref('thinking.'+key))
  const choice=s.efforts.get(key)
  return m.efforts.includes(choice)?choice:''
}
function chooseEffort(m,value){
  const key=effortKey(m)
  s.efforts.set(key,value)
  save('thinking.'+key,value)
  repaint()
}
async function syncEfforts(m){
  idle()
  const old=s
  await api('poolSync',{id:m.pool})
  if(old!==s)return
  await refresh()
  if(old===s&&s.unavailable)notify('模型目录已更新，请重新选择可用模型')
}
function secondsLeft(m){
  if(m?.source!=='trae')return 0
  const last=s.traeWait
  const at=Math.max(m.retryAt||0,last?.account===m.pool&&last?.model===m.model?last.until:0)
  return Math.max(0,Math.ceil((at-Date.now()-(s.clockOffset||0))/1000))
}
function setWait(provider,until,now){
  s.clockOffset=(now||Date.now())-Date.now()
  s.traeWait={account:provider.pool,model:provider.model,until}
}
function failedTrae(a){
  return a?.traeLimited||(/TRAE/.test(a?.provider||'')&&/4011/.test(a?.error||''))
}
function turnError(a){
  return failedTrae(a)&&!a.traeLimited?'TRAE 拒绝了当时的请求（4011）。':a.error
}
function reset(){
  epoch++;s.running?.abort();sessionStorage.removeItem('dsh.providers');sessionStorage.removeItem('dsh.oauth')
  s=init();toast='';repaint()
}
window.addEventListener('signedout',reset)
const sessionEvents=typeof BroadcastChannel==='function'?new BroadcastChannel('dsh-session'):null
function passwordChanged(){
  sessionStorage.removeItem('kilo-ok')
  reset()
  notify('密码已修改，请用新密码重新登录')
}
if(sessionEvents)sessionEvents.onmessage=e=>{if(e.data==='changed')passwordChanged()}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change',theme)
async function refresh(){
  const currentState=s, home=await api('home')
  if(currentState!==s)return
  if(s.home&&s.home.accounts.map(a=>a.id).join()!==home.accounts.map(a=>a.id).join())s.preferred.clear()
  s.home=home
  s.clockOffset=(home.serverNow||Date.now())-Date.now()
  if(!current())s.space='default'
  if(!home.skills.some(k=>k.enabled&&k.name===s.skill))s.skill=''
  if(!models().some(v=>v.id===s.model)){s.unavailable=/^(ordered|[a-f0-9-]{32,64}):/.test(s.model);s.model=home.models[0]?.id}
  s.files=selected().map(f=>f.id)
  theme();repaint()
}
function endScroll(){requestAnimationFrame(()=>{const v=$('.timeline');if(v)v.scrollTop=v.scrollHeight})}
function idle(){if(s.running)throw Error('请先等回答结束或点停止')}
function blank(space=s.space){
  idle();epoch++
  Object.assign(s,{space,batch:defaults(),chat:null,turns:[],draft:'',files:[],skill:'',popup:null,tab:'对话',loading:false})
  s.hide.delete(space)
  if(narrow())s.sidebar=false
  repaint();$('#draft')?.focus()
}
async function openChat(id){
  idle()
  const n=++epoch
  s.loading=true;s.popup=null;repaint()
  try{
    const page=await api('chat',{id})
    if(n!==epoch)return
    Object.assign(s,page,{batch:defaults(),space:page.chat.space,files:[],draft:'',tab:'对话',skill:''})
    if(narrow())s.sidebar=false
    s.hide.delete(s.space)
    endScroll()
  }finally{if(n===epoch){s.loading=false;repaint()}}
}
async function commit(action,params){
  idle()
  const r=await api(action,params)
  if(action==='removeChat'&&params.id===s.chat?.id)blank()
  if(action==='editChat'&&params.id===s.chat?.id)await openChat(params.id)
  await refresh();close()
  return r
}
async function older(all=false){
  const id=s.chat.id
  let cursor=s.turns[0]?.seq
  while(cursor>1){
    const {turns}=await api('chat',{id,before:cursor})
    if(!turns.length||s.chat?.id!==id)break
    s.turns=turns.concat(s.turns)
    cursor=turns[0].seq
    if(!all)break
  }
  repaint()
}
async function branch(seq){
  const r=await commit('fork',{id:s.chat.id,seq})
  await openChat(r.id)
}
function choose(id){
  s.model=id;s.unavailable=false
  if(narrow())s.sidebar=false
  if(!model()?.base)save('model',id)
  close()
}
function toggleRouting(m){
  idle()
  const id='ordered:trae:'+m.model
  const effort=selectedEffort(m)
  if(!m.count)s.preferred.delete(id)
  const next=models().find(v=>v.id===(m.count?m.pool+':'+m.model:id))
  if(!next)return notify('没有其他账号提供这个模型，请同步模型')
  if(effort&&!next.efforts?.includes(effort))return notify('这个账号没有当前思考档位，请先同步模型或选回默认')
  choose(next.id)
  chooseEffort(next,effort)
}
function chooseFile(id){
  if(narrow())s.sidebar=false
  if(s.files.includes(id))s.files=s.files.filter(v=>v!==id)
  else if(s.home.storage.locked)throw Error(blocked)
  else if(!canAttach(s.home.files.find(f=>f.id===id)))throw Error('文件已保存。请下载后摘取需要引用的部分')
  else if(s.files.length<8)s.files.push(id)
  else return notify('一次最多引用 8 个文件')
  repaint()
}
async function upload(file){
  idle()
  const old=s,space=s.space
  if(old.home.storage.locked)throw Error(blocked)
  const r=await transfer(file,{space,name:file.name},(done,total)=>{
    if(old===s&&total>480000)notify('正在上传 '+file.name+' · '+Math.floor(done*100/total)+'%')
  })
  if(old!==s)return
  await refresh()
  if(old!==s||space!==s.space)return
  if(s.popup?.type==='add')close()
  if(!canAttach(r)||s.files.length>=8||s.running)return notify('已保存到工作区文件，未附到聊天')
  chooseFile(r.id);notify('已保存并引用 '+file.name)
}
async function send(retry){
  idle()
  if(s.loading)return
  let question=(retry?.question??s.draft).trim()
  if(!question)return
  if(question==='/new')return blank()
  if(question==='/help')return popup('help')
  if(question==='/ofm')return popup('plugins')
  if(question.startsWith('/goal ')){
    if(!s.chat)return notify('先开始一段对话，再设置目标')
    await commit('editChat',{id:s.chat.id,goal:question.slice(6)})
    return notify('已设置对话目标')
  }
  if(question==='/compact'&&!s.turns.length)return notify('还没有可以压缩的对话')
  if(s.unavailable){popup('picker');notify('上次使用的账号或模型已停用，请重新选择');return}
  const provider=model(), isCustom=!!provider?.base
  if(!provider)return notify('请先选择模型')
  if(isCustom&&!confirm('此请求会把当前上下文发给 '+provider.base+'。外部服务可能收费，确认有权使用且接受其计费方式？'))return
  if(secondsLeft(provider))return
  if(!provider.pool&&!isCustom&&!sessionStorage.getItem('kilo-ok')){
    if(!confirm('Our Free Model 会把问题、上下文和引用的文件发给 Kilo 免费渠道。服务方可能记录或使用内容改进模型。请勿发送隐私信息、密码或密钥。继续吗？'))return
    sessionStorage.setItem('kilo-ok','1')
  }
  const skill=retry?.meta.skill||s.home.skills.find(k=>k.enabled&&question.startsWith('/'+k.name+' '))?.name||s.skill
  const old=s,ac=new AbortController(),mode=s.mode
  const t={question,answer:'',model:provider.name,meta:{mode},created:Date.now(),state:'pending'}
  const p={question,id:s.chat?.id,rev:s.chat?.rev,space:s.space,mode,readonly:noWrites(),batch:s.batch,skill,files:s.files,model:provider.model||provider.id,
    reasoningEffort:selectedEffort(provider)||undefined,ordered:provider.source==='trae'&&provider.count>1,
    provider:isCustom?{kind:provider.kind,key:provider.key,base:provider.base}:null,account:provider.pool,confirmed:isCustom||!!provider.pool}
  s.running=ac;s.turns.push(t);s.tab='对话';s.draft='';s.popup=null;repaint();endScroll()
  let scheduled=false
  try{
    const response=await api('send',p,ac.signal)
    await stream(response,data=>{
      if(old!==s)return
      if(data.tid){
        s.chat={...s.chat,id:data.id,title:data.title,space:s.space,rev:data.rev}
        s.hide.delete(s.space);s.files=[];s.skill='';s.batch=defaults()
        s.home.chats=[{...s.chat,updated:Date.now()},...s.home.chats.filter(c=>c.id!==s.chat.id)]
        Object.assign(t,{id:data.tid,seq:data.rev,meta:data.meta})
      }
      if(data.delta)t.answer+=data.delta
      if(data.reasoning)t.reasoning=(t.reasoning||'')+data.reasoning
      if(data.switches)t.meta.switches=data.switches
      if(data.end){
        t.meta=data.meta;t.state=data.state
        if(p.ordered&&data.routedTo&&data.state==='done')s.preferred.set(provider.id,data.routedTo)
        if(data.meta?.traeLimited||data.meta?.traeEmpty){
          if(data.meta.retryAt)setWait({...provider,pool:data.routedTo||provider.pool},data.meta.retryAt,data.serverNow)
          // A rejected prompt stays editable. Never overwrite a new draft or send it elsewhere.
          if(!t.answer&&!t.reasoning&&!s.draft&&!s.files.length&&!s.skill&&!s.batch.filter&&!s.batch.stats&&!s.batch.unique){
            s.draft=question;s.files=p.files;s.skill=p.skill||'';s.batch=p.batch
          }
        }
      }
      if(!scheduled){scheduled=true;requestAnimationFrame(()=>{
        const v=$('.timeline'),stick=v&&v.scrollHeight-v.scrollTop-v.clientHeight<140
        scheduled=false;repaint();if(stick)endScroll()
      })}
    })
    if(document.hidden&&pref('notice')==='1'&&window.Notification?.permission==='granted'){
      const info=notificationCopy({outcome:t.state==='done'?'turn-completed':'turn-failed',userMessage:'DSH NEXT',assistantMessage:'回答已完成'},'zh')
      new Notification(info.title,{body:info.body,icon:'./default.png'})
    }
  }catch(e){
    if(!t.id){
      old.turns=old.turns.filter(v=>v!==t)
      if(!old.draft)old.draft=question
      if(e.waitUntil&&old===s)setWait(provider,e.waitUntil,e.serverNow)
      else error(e)
    }
    else{t.state='stopped';t.meta.error=ac.signal.aborted?'已停止':e.message}
  }finally{
    if(old===s){s.running=null;repaint();refresh().catch(error);$('#draft')?.focus()}
  }
}
function Button({title,icon:Icon,fn,children,className='',...rest}){
  return <button type="button" title={title} aria-label={title} className={className} onClick={run(fn||(()=>{}))} {...rest}>{Icon&&<Icon size={17}/>}{children}</button>
}
function Login(){
  const [visible,set]=useState(false),[pending,wait]=useState(false)
  async function login(e){
    e.preventDefault()
    const pw=e.currentTarget.elements.password.value
    wait(true);s.login=''
    try{
      const {salt}=await api('passwordInfo')
      await api('login',{salt,password:await passwordProof(pw,salt)})
      await refresh()
    }
    catch(e){s.login=e.message}
    finally{wait(false);repaint()}
  }
  return <main class="login"><form onSubmit={login}>
    <img class="product" src={'./'+icon()+'.png'} alt=""/><h1>DSH NEXT</h1>
    <p>输入访问密码，进入你的工作区</p>
    <div class="password"><LockKeyhole size={18}/><input autoFocus type={visible?'text':'password'} name="password" required placeholder="访问密码" autoComplete="current-password"/><Button icon={visible?EyeOff:Eye} title={visible?'隐藏密码':'显示密码'} fn={()=>set(!visible)}/></div>
    {s.login&&<p class="error" role="alert">{s.login}</p>}
    <button class="primary" disabled={pending}>{pending?'正在登录…':'进入工作区'}</button>
  </form><small>DSH NEXT　/　2.0.29-next　·　Workers 适配版</small></main>
}
const mb=n=>n<1000?n+' B':n<1000000?+(n/1000).toFixed(1)+' KB':+(n/1000000).toFixed(2)+' MB'
function Meter({value,max,title}){
  const percent=Math.min(100,value/max*100)
  const text=percent===0?'0%':percent<0.1?'<0.1%':percent>99.9&&percent<100?'>99.9%':+percent.toFixed(1)+'%'
  const tone=percent>=95?'full':percent>=80?'near':''
  return <div class={'meter '+tone}>
    <div class="line"><b>{title}</b><div class="grow"/><span>{text}</span></div>
    <progress aria-label={title} aria-valuetext={mb(value)+' / '+mb(max)} value={value} max={max}/>
    <div class="line"><small>{mb(value)} / {mb(max)}</small><div class="grow"/><small>剩余 {mb(Math.max(0,max-value))}</small></div>
  </div>
}
function Sidebar(){
  const [hits,update]=useState([])
  useEffect(()=>{
    let active=true
    update([])
    if(!s.query.trim())return
    const t=setTimeout(()=>api('search',{query:s.query}).then(list=>{if(active)update(list)}).catch(error),350)
    return ()=>{active=false;clearTimeout(t)}
  },[s.query])
  const list=s.home.chats.filter(c=>!!c.archived===s.showArchive&&(!s.query||c.title.toLowerCase().includes(s.query.toLowerCase())||hits.includes(c.id)))
  return <aside class={s.sidebar?'visible':''}>
    <header><div class="brand"><img src="./whale.svg" alt=""/>deepseek <b>HARNESS</b></div><Button icon={PanelLeft} title="收起侧栏" fn={()=>{s.sidebar=false;repaint()}}/></header>
    <Button icon={MessageCirclePlus} className="new" fn={()=>{s.showArchive=false;s.query='';blank()}}>新会话</Button>
    <div class="line sub"><span>{s.showArchive?'已归档':'工作区'}</span><div class="grow"/><Button icon={Search} title="搜索会话" fn={()=>{s.find=!s.find;s.query='';repaint();$('#find')?.focus()}}/><Button icon={s.showArchive?ArrowLeft:Archive} title={s.showArchive?'返回会话':'已归档'} fn={()=>{s.showArchive=!s.showArchive;repaint()}}/><Button icon={FolderPlus} title="新建工作区" fn={()=>popup('space')}/></div>
    {s.find&&<input id="find" placeholder="搜索标题和正文" value={s.query} maxLength={120} onInput={e=>{s.query=e.target.value;repaint()}}/>}
    <div class="projects">{s.home.spaces.map(w=>{
      const opened=!s.hide.has(w.id)||!!s.query
      const chats=list.filter(c=>c.space===w.id)
      if(s.query&&!chats.length)return null
      return <section key={w.id}>
        <div class={'item folder '+(w.id===s.space?'active':'')}>
          <Button icon={opened?FolderOpen:Folder} className="label" fn={()=>{if(w.id!==s.space)blank(w.id);else if(opened)s.hide.add(w.id);else s.hide.delete(w.id);repaint()}}><span>{w.name}</span></Button>
          <Button icon={Plus} className="extra" title="在这里新建会话" fn={()=>blank(w.id)}/><Button icon={Ellipsis} className="extra" title="工作区设置" fn={()=>popup('space',{value:w})}/>
        </div>
        {opened&&chats.map(c=><div key={c.id} class={'item row '+(s.chat?.id===c.id?'chosen':'')}><Button className="label" fn={()=>openChat(c.id)}>{!!c.pinned&&<Pin size={13}/>}<span>{c.title}</span></Button><small>{relative(c.updated)}</small><Button icon={Ellipsis} className="extra" title="会话选项" fn={()=>popup('chat',{value:c})}/></div>)}
      </section>
    })}{!list.length&&(s.query||s.showArchive)&&<p class="dim">没有找到会话</p>}</div>
    <footer>
      {s.home.storage&&<Button className="quota" title="查看文件空间" fn={()=>popup('files')}><Meter title="文件空间" value={s.home.storage.used} max={s.home.storage.total}/></Button>}
      <Button icon={Folder} fn={()=>popup('files')}>工作区文件</Button><Button icon={Store} fn={()=>popup('plugins')}>插件市场</Button><Button icon={Settings} fn={()=>popup('settings')}>设置</Button>
    </footer>
  </aside>
}

function Clip({text}){return <Button title="复制" icon={Copy} fn={async()=>{await navigator.clipboard.writeText(text);notify('已复制')}}/>}
function Answer({text,readonly}){
  const ref=useRef()
  useEffect(()=>{
    const el=ref.current
    for(const code of el.querySelectorAll('pre > code')){
      const bar=document.createElement('div');bar.className='codebar'
      const lang=code.className.replace('language-','')
      bar.textContent=lang||'文本'
      for(const [name,fn] of [['复制',async()=>{await navigator.clipboard.writeText(code.textContent);notify('已复制代码')}],['存为文件',()=>popup('file',{value:{name:'',content:code.textContent}})]]){
        if(readonly&&name==='存为文件')continue
        const btn=document.createElement('button');btn.textContent=name;btn.onclick=run(fn);bar.append(btn)
      }
      code.parentNode.prepend(bar)
    }
  },[text])
  return <div ref={ref} class="markdown" dangerouslySetInnerHTML={{__html:md.render(text)}}/>
}
function Turn({t}){
  const a=t.meta,idx=s.turns.indexOf(t)
  const retry=async(edit=false)=>{
    if(!edit&&secondsLeft(model()))return notify('本次未发送，剩余时间见输入框上方')
    if(idx>0||t.seq>1)await branch(Math.max(0,t.seq-1))
    else blank()
    s.draft=t.question
    s.files=s.home.files.filter(f=>f.space===s.space&&a.files?.includes(f.name)).map(f=>f.id)
    repaint()
    if(!edit)await send(t)
    else $('#draft')?.focus()
  }
  if(s.tab==='轨迹')return <section class="trace">
    <strong>第 {t.seq||idx+1} 轮 · {modes[a.mode]||'导入'}</strong><small>{new Date(t.created).toLocaleString()}</small>
    <p>上下文 · {a.context||0} 条历史消息 {a.skill&&' · /'+a.skill} {a.files?.join('、')}</p>
    {a.batch&&<p>PTC 批处理 · 共 {a.batch.lines} 行，保留 {a.batch.kept} 行{a.batch.statsOnly?'，仅发送统计':''}</p>}
    <p>{a.provider||'历史会话'} → {t.model}{a.effort&&' · 思考强度 '+effortName(a.effort)}</p>
    <AccountNotice codes={a.switches}/>
    <p>{turnError(a)||({done:'回答完成',pending:'等待回答',stopped:'已停止'}[t.state])}{a.ms?' · '+(a.ms/1000).toFixed(1)+' 秒':''}{a.first?' · 首字 '+(a.first/1000).toFixed(1)+' 秒':''}{a.tokens?' · 输入 '+a.input+' / 输出 '+a.output+' tokens':''}</p>
    </section>
  return <article>
    <div class="ask">{t.question}</div>
    <div class="line right actions">{a.skill&&<small>/{a.skill}</small>}{a.files?.map(name=><small>{name}</small>)}<Clip text={t.question}/><Button icon={Pencil} title="编辑并新建分支" fn={()=>retry(true)}/></div>
    <AccountNotice codes={a.switches}/>
    {t.reasoning?.trim()&&<Reasoning text={t.reasoning} active={t.state==='pending'&&!t.answer} truncated={a.reasoningTruncated}/>}
    {t.state==='pending'&&!t.answer&&!t.reasoning?.trim()&&<div class="line dim"><LoaderCircle class="spin" size={16}/>{s.running?'正在生成回答…':'等待回复，请稍后刷新'}</div>}
    {t.answer&&(t.state==='pending'?<div class="generating">{t.answer}</div>:<Answer text={t.answer} readonly={a.readonly}/>)}
    {a.error&&<p class="error">{turnError(a)}</p>}{a.truncated&&<p class="dim">已到本轮长度上限，可以发送“继续”。</p>}
    {t.state!=='pending'&&<div class="line actions">{t.answer&&<Clip text={t.answer}/>}<Button icon={RotateCcw} title="重新回答，保留原会话" fn={()=>retry()}/><Button icon={GitFork} title="从这里创建分支" fn={()=>branch(t.seq)}/>{t.answer&&!a.readonly&&<Button icon={FilePlus2} title="将回答存为文件" fn={()=>popup('file',{value:{name:'回答-'+t.seq+'.md',content:t.answer}})}/>}</div>}
  </article>
}
function WaitNotice({left,failed}){
  if(!left&&!failed)return null
  const kilo=s.home.models.find(v=>v.id==='kilo-auto/free')||s.home.models[0]
  const useFree=()=>{
    choose(kilo.id)
    $('#draft')?.focus()
    notify('已切换到 '+kilo.name+'，尚未发送')
  }
  return <div class="wait-line">
    <Clock3 size={15}/>
    <span>{left?<><b>{left} 秒</b>后可手动再试 · 不会自动发送</>:'上次请求受限，可手动重试或换模型'}</span>
    {kilo&&<Button className="blue" title="换用 Kilo 免费模型" fn={useFree}>换用 Kilo 免费模型</Button>}
  </div>
}
function Composer({welcome}){
  const [menu,toggle]=useState(false),wrap=useRef()
  useEffect(()=>{
    if(!menu)return
    const outside=e=>{if(!wrap.current?.contains(e.target))toggle(false)}
    const key=e=>{if(e.key==='Escape')toggle(false)}
    document.addEventListener('pointerdown',outside)
    document.addEventListener('keydown',key)
    return ()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',key)}
  },[menu])
  const Icon=modeIcons[s.mode]
  const hit=s.draft.match(/(?:^|\s)@([^@\s]*)$/u)
  const options=hit?s.home.files.filter(f=>!s.home.storage.locked&&f.space===s.space&&canAttach(f)&&f.name.includes(hit[1])).slice(0,10):[]
  const batch=s.batch.filter||s.batch.stats||s.batch.unique
  const m=model(),a=s.turns.at(-1)?.meta||{}
  const left=secondsLeft(m)
  const [,tick]=useState(0)
  useEffect(()=>{
    if(!left)return
    const timer=setTimeout(()=>tick(v=>v+1),1000)
    return ()=>clearTimeout(timer)
  },[left,m.id])
  const occ=contextOccupancy({projectedTokens:a.tokens,contextWindow:m.contextWindow})
  const resize=()=>{const el=$('#draft');if(el){el.style.height='auto';el.style.height=el.scrollHeight+'px'}}
  useEffect(resize,[s.draft])
  const commands=[['/goal ','设置当前会话目标'],['/compact','总结历史并压缩上下文'],['/new','新建会话'],['/ofm','免费模型与插件'],['/help','使用帮助'],...s.home.skills.filter(k=>k.enabled).map(k=>['/'+k.name+' ','自定义技能'])]
  return <div class="bottom">
    {welcome&&<div class="greeting"><img src="./whale.svg" alt=""/><h1>探索未知之境</h1><span>预览版</span></div>}
    <div class="line selectors">
      <Button title="切换工作区" icon={Folder} fn={()=>popup('folders')}><span>{current().name}</span><ChevronDown size={13}/></Button>
      <div class="mode-anchor" ref={wrap}>
        <Button title="切换模式" aria-expanded={menu} fn={()=>toggle(!menu)}><Icon size={14}/>{modes[s.mode]}<ChevronDown size={13}/></Button>
        {menu&&<div class="mode-menu" role="menu">{Object.entries(modes).map(([k,v])=><Button role="menuitemradio" aria-checked={k===s.mode} title={v} fn={()=>{s.mode=k;save('mode',k);toggle(false);repaint()}}><div><strong>{v}</strong><small>{modeNotes[k]}</small></div>{k===s.mode&&<Check size={14}/>}</Button>)}</div>}
      </div>
      {s.mode==='ptc'&&s.files.length>0&&<Button title="批量处理引用的文本" className={batch?'blue':''} fn={()=>popup('batch')}>{batch?'已设筛选':'批处理'}<ChevronDown size={12}/></Button>}
    </div>
    {!s.running&&m.source==='trae'&&<WaitNotice left={left} failed={failedTrae(a)}/>}
    <div class="composer" onDragOver={e=>e.preventDefault()} onDrop={run(async e=>{e.preventDefault();for(const f of e.dataTransfer.files)await upload(f)})}>
    {hit&&<div class="commands">{options.map(f=><Button icon={FileText} fn={()=>{if(!s.files.includes(f.id))chooseFile(f.id);s.draft=s.draft.slice(0,-hit[1].length-1);repaint();$('#draft').focus()}}>{f.name}</Button>)}{!options.length&&<Button fn={()=>popup('files')}>查看工作区文件</Button>}</div>}
    {s.draft.startsWith('/')&&!s.draft.includes(' ')&&<div class="commands">{commands.filter(([k])=>k.startsWith(s.draft)).map(([k,v])=><Button fn={()=>{s.draft=k;repaint();$('#draft').focus()}}><b>{k}</b>{v}</Button>)}</div>}
    {(s.files.length>0||s.skill)&&<div class="line wrap chips">{s.skill&&<Button fn={()=>{s.skill='';repaint()}}>/{s.skill}<X size={13}/></Button>}{selected().map(f=><Button fn={()=>chooseFile(f.id)}>{f.name}<X size={13}/></Button>)}</div>}
    <textarea id="draft" rows="1" placeholder="描述你想要构建的内容，/ 调用指令，@ 文件" maxLength={24000} value={s.draft} onInput={e=>{s.draft=e.target.value;repaint()}} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&!s.running&&!narrow()){e.preventDefault();run(send)()}}} onPaste={run(async e=>{if(e.clipboardData.files[0]){e.preventDefault();await upload(e.clipboardData.files[0])}})}/>
    <div class="tools line">
      <Button title="添加文件或技能" icon={Plus} className="round" fn={()=>popup('add')}/>
      <Button title="文件修改权限" className="permissions" icon={noWrites()?LockKeyhole:FileText} fn={()=>popup('permission')}><span>{noWrites()?'只读':'工作区内修改'}</span><ChevronDown size={13}/></Button>
      <Button title="账号池" className="identity" icon={UsersRound} fn={()=>popup('pool',{value:m.source})}><span>{m.pool?m.account:'账号池'}</span>{m.pool&&<i/>}</Button>
      <EffortPicker key={effortKey(m)} model={m} value={selectedEffort(m)} select={chooseEffort} sync={syncEfforts}/>
      <div class="grow"/>
      <Button icon={TableProperties} title="工作区文件列表" className="quickfiles" fn={()=>popup('files')}/>
      <Button title="选择识图模型" className={'vision '+(m.vision?'blue':'')} icon={Eye} fn={()=>popup('vision')}><span>识图</span></Button>
      <ModelPicker current={m} entries={models} choose={choose} settings={()=>popup('models')} add={()=>popup('provider')}/>
      <Button className="round primary" title={s.running?'停止回答':'发送'} icon={s.running?Square:ArrowUp} disabled={!s.running&&(!s.draft.trim()||s.loading||!!left)} fn={()=>s.running?s.running.abort():send()}/>
    </div>
  </div>
  {m.pool&&<div class="send-note">
    {m.source==='trae'&&(m.poolSize>1||m.count>1)&&<button type="button" role="switch" aria-label="自动换号" class="route-switch"
      aria-checked={m.count>1} disabled={!!s.running} onClick={run(()=>toggleRouting(m))}
      title="按账号池顺序尝试同一模型，最多 3 个账号。关闭后固定当前账号。">
      <i/>自动换号{m.count>1?' · 最多 '+Math.min(3,m.count)+' 个':' · 已关'}
    </button>}
    <span>{m.source==='trae'?'TRAE':m.channel}{modelRate(m)?' · '+modelRate(m):''} · 发送时将附上上下文和所选文件，可能扣积分或收费</span>
  </div>}
  {!welcome&&<div class="stats">{a.ms?s.turns.at(-1).seq+' 轮　用时 '+(a.ms/1000).toFixed(1)+' 秒'+(a.tokens?'　输入 '+a.input+'　输出 '+a.output:'')+(occ?'　上下文约 '+occ.percent+'%':''):''}</div>}</div>
}

function Main(){
  const welcome=!s.loading&&!s.chat&&!s.turns.length&&s.tab==='对话'
  return <main class={welcome?'work welcome':'work'}>
    <div class="top"><div class="line">{!s.sidebar&&<Button icon={PanelLeft} title="打开侧栏" fn={()=>{s.sidebar=true;repaint()}}/>}
      {!welcome&&<strong>{s.chat?.title||'新会话'}</strong>}<div class="grow"/>
      <Button icon={RefreshCw} title="刷新工作区" fn={async()=>{idle();await refresh();if(s.chat)await openChat(s.chat.id);notify('已刷新')}}/>
      <Button className="export" icon={Download} title="导入或导出" fn={()=>popup('export')}><span>会话记录</span></Button>
      <Button icon={FolderOpen} title="文件" fn={()=>popup('files')}/>
    </div>
    {!welcome&&<nav>{['对话','轨迹'].map(t=><Button className={s.tab===t?'on':''} fn={()=>{s.tab=t;repaint();endScroll()}}>{t}</Button>)}<div class="grow"/><Button icon={Folder} title="工作区设置" fn={()=>popup('space',{value:current()})}>{current().name}</Button></nav>}
    </div>
    {s.chat?.goal&&<div class="goal">目标 · {s.chat.goal}</div>}
    {!welcome&&<div class="timeline"><div class="column">
      {s.loading?<LoaderCircle class="spin"/>:s.turns.length?<>{s.turns[0].seq>1&&<Button className="more" fn={()=>older()}>加载之前的消息</Button>}{s.turns.map((t,i)=><Turn t={t} key={t.id||i}/>)}</>:
      <div class="empty"><h1>还没有运行记录</h1><p class="dim">开始对话后，这里会显示每轮使用的模型、文件和耗时。</p></div>}
    </div></div>}
    <Composer welcome={welcome}/>
  </main>
}

function storeProviders(list){
  sessionStorage.setItem('dsh.providers',JSON.stringify(list))
  s.providers=list
}
function saveProviders(entries){
  const edited=new Set(entries.map(v=>v.id))
  storeProviders([...entries,...s.providers.filter(v=>!edited.has(v.id))])
  popup('models')
}
const uploadFile=()=>selectFile('',run(upload))
function FilePanel(){
  return <FileManager state={s} space={current()} {...{Meter,mb,refresh,popup,notify,close,chooseFile,idle,run}}/>
}
function TerminalPanel(){
  const [log,show]=useState('仅可查询当前工作区，不执行系统命令。\nls　列出文件\ncat 文件名　读取文本\nfind 关键词　查找文件名\nclear　清屏')
  async function execute(e){
    e.preventDefault()
    const el=e.currentTarget.elements.line,v=el.value.trim();el.value=''
    const [cmd,...parts]=v.split(' '),arg=parts.join(' ')
    const list=s.home.files.filter(f=>f.space===s.space)
    let result=''
    if(cmd==='clear')return show('')
    if(cmd==='ls'||cmd==='find')result=list.filter(f=>f.name.includes(arg)).map(f=>f.name).join('\n')||'没有匹配的文件'
    else if(cmd==='cat'){
      const f=list.find(f=>f.name===arg&&f.kind==='text')
      result=f?(await api('file',{id:f.id})).content:'找不到这个文本文件'
    }else result='支持 ls、cat、find、clear'
    show(old=>(old+'\n\n> '+v+'\n'+result).slice(-125000))
  }
  return <form onSubmit={run(execute)}><pre class="term" ref={el=>{if(el)el.scrollTop=el.scrollHeight}}>{log}</pre><input name="line" placeholder="输入文件命令" autoFocus/></form>
}
function Editor({type,value:v={}}){
  const submit=run(async e=>{
    e.preventDefault()
    const data=Object.fromEntries(new FormData(e.currentTarget))
    const id=v.id
    if(type==='space'){
      const r=await commit('space',{...data,id})
      if(!id)blank(r.id)
    }
    if(type==='file'){
      if(s.home.storage.locked)throw Error(blocked)
      const props={name:data.name,id,space:s.space,updated:v.updated,kind:'text'}
      const blob=new Blob([data.content])
      let r
      if(v.multipart||blob.size>180000){
        idle()
        const button=e.currentTarget.querySelector('.primary')
        button.disabled=true
        try{
          r=await transfer(blob,props,(done,total)=>{button.textContent='保存中 '+Math.floor(done*100/(total||1))+'%'})
          await refresh();close()
        }finally{button.disabled=false;button.textContent='保存'}
      }else r=await commit('saveFile',{...props,content:data.content})
      if(!id&&s.files.length<8&&canAttach({...props,bytes:blob.size})&&!s.files.includes(r.id))chooseFile(r.id)
      notify('文件已保存')
    }
    if(type==='chat')await commit('editChat',{...data,id})
    if(type==='skill'){await commit('saveSkill',{...data,id,enabled:true});popup('skills')}
  })
  const img=v.kind==='image'
  return <form onSubmit={submit}>
    {type==='chat'?<>
      <label>标题<input name="title" defaultValue={v.title} required maxLength={100}/></label>
      <label>工作区<select name="space" defaultValue={v.space}>{s.home.spaces.map(w=><option value={w.id}>{w.name}</option>)}</select></label>
      <label>会话目标<textarea name="goal" defaultValue={v.goal} maxLength={3000} placeholder="在这段对话里始终记住的目标"/></label>
      <div class="line wrap"><Button icon={Pin} fn={()=>commit('editChat',{id:v.id,pinned:!v.pinned})}>{v.pinned?'取消置顶':'置顶'}</Button><Button icon={Archive} fn={()=>commit('editChat',{id:v.id,archived:!v.archived})}>{v.archived?'恢复':'归档'}</Button><Button className="danger" icon={Trash2} fn={()=>confirm('永久删除这段对话？')&&commit('removeChat',{id:v.id})}>删除</Button></div>
    </>:<>
      {!img&&<label>{{space:'工作区名称',file:'文件名',skill:'技能名（小写英文、数字和连字符）'}[type]}<input name="name" autoFocus required maxLength={type==='skill'?60:type==='file'?180:120} placeholder={{space:'例如，视频脚本',file:'例如，笔记.md',skill:'例如，review-code'}[type]} defaultValue={v.name||''}/></label>}
      {(type==='space'||type==='skill')&&<label>{type==='skill'?'技能指令':'工作区指令'}<textarea name="instructions" class={type==='skill'?'large':''} defaultValue={v.instructions||''} required={type==='skill'} placeholder="模型处理任务时要遵守的要求" maxLength={type==='skill'?12000:4000}/></label>}
      {type==='file'&&(img?<img class="preview" alt={v.name} src={v.content}/>:<textarea name="content" class="large" spellcheck={false} defaultValue={v.content||''}/>)}
    </>}
    <div class="line">
      {type==='space'&&v.id&&v.id!=='default'&&<Button className="danger" fn={()=>confirm('删除空工作区？')&&commit('removeSpace',{id:v.id})}>删除</Button>}
      {type==='file'&&v.id&&<Button icon={Download} disabled={s.home.storage.locked} fn={()=>saveLocal(v,()=>{})}>下载</Button>}
      <div class="grow"/><Button fn={close}>取消</Button>{!img&&<button class="primary" disabled={type==='file'&&s.home.storage.locked}>保存</button>}
    </div>
  </form>
}
function Skills(){
  function importSkill(){
    selectFile('.md,.txt',run(async file=>{
      const raw=await file.text()
      const name=raw.match(/^name:\s*['"]?([a-z0-9-]+)/m)?.[1]||file.name.replace(/\.\w+$/,'').toLowerCase()
      popup('skill',{value:{name,instructions:raw.replace(/^---[\s\S]*?\n---\s*/, '')}})
    }))
  }
  return <><p class="dim">为模型添加可复用的指令。导入 SKILL.md 时只读取文字，不运行脚本。</p>
    <div class="line"><Button icon={Plus} fn={()=>popup('skill')}>新建技能</Button><Button icon={Upload} fn={importSkill}>导入 SKILL.md</Button></div>
    {s.home.skills.map(k=><div class="line entry"><Button className="label" disabled={!k.enabled} fn={()=>{s.skill=k.name;close()}}>/{k.name}</Button>
      <Button fn={async()=>{await commit('saveSkill',{...k,enabled:!k.enabled});popup('skills')}}>{k.enabled?'停用':'启用'}</Button>
      <Button icon={Pencil} title="编辑技能" fn={()=>popup('skill',{value:k})}/><Button icon={Trash2} title="删除技能" fn={async()=>{if(confirm('删除技能？')){await commit('removeSkill',{id:k.id});popup('skills')}}}/></div>)}
  </>
}
function ModelPanel({pick}){
  const [query,filter]=useState('')
  const match=m=>[m.name,m.model,m.channel,m.account].join(' ').toLowerCase().includes(query.trim().toLowerCase())
  const [working,set]=useState(false)
  const refreshModels=async()=>{
    set(true)
    try{s.home.models=(await api('refreshModels')).models;s.model=model().id;notify('已更新免费模型目录')}finally{set(false)}
  }
  return <>
    <Button icon={Plus} title="添加自定义模型" className="outline add-provider" fn={()=>popup('provider')}>添加自定义模型<small>OpenAI 兼容 / Anthropic</small></Button>
    <input type="search" aria-label="搜索可用模型" placeholder="搜索模型、渠道或账号" value={query} onInput={e=>filter(e.target.value)}/>
    {s.providers.filter(match).map(v=><div class="line entry" key={v.id}>
      <Button className="label" fn={()=>choose(v.id)}><div class="modelname">{v.name}<small>{v.model} · {new URL(v.base).hostname}</small></div></Button>
      {s.model===v.id&&<Check class="blue" size={17}/>}
      <Button title="编辑模型" icon={Pencil} fn={()=>popup('provider',{value:v})}/><Button title="删除模型" icon={Trash2} fn={()=>{storeProviders(s.providers.filter(m=>m.id!==v.id));s.model=model().id;repaint()}}/>
    </div>)}
    <div class="line"><img class="ofm" src="./ofm.svg"/><b>Our Free Model</b><small>内置</small><div class="grow"/><Button title="刷新免费目录" disabled={working} icon={working?LoaderCircle:RefreshCw} fn={refreshModels}/></div>
    <p class="dim">Kilo 免费渠道 · 只列出标为免费的模型。高峰期可能限流，请勿输入敏感信息。</p>
    <Button className="entry" icon={UsersRound} fn={()=>popup('pool')}>账号池 · {s.home.accounts.length} 个账号</Button>
    {poolModels(s.home.accounts,s.preferred).filter(match).map(v=><div class="line entry" key={v.id}><Button className="label" fn={()=>choose(v.id)}><div class="modelname">{v.name}<small>{v.channel} · {v.count?'按顺序（'+v.count+' 个账号）· 当前 ':''}{v.account}</small></div></Button>{s.model===v.id&&<Check class="blue" size={17}/>}</div>)}
    {s.home.models.filter(match).map(v=><div class="line entry" key={v.id}>
      <Button className="label" fn={()=>choose(v.id)}><div class="modelname">{v.name}<small>{[v.vision?'可读图片':'文本',Math.round(v.contextWindow/1000)+'K'].filter(Boolean).join(' · ')}</small></div></Button>
      {s.model===v.id&&<Check class="blue" size={17}/>}
    </div>)}
    {pick&&<Button icon={Settings} fn={()=>popup('models')}>模型设置</Button>}
  </>
}
function PasswordPanel(){
  const [pending,wait]=useState(false),[message,warn]=useState(''),[shown,show]=useState('')
  const [length,count]=useState(0),[invalid,mark]=useState('')
  function checkFields(form){
    const {newPassword,repeatPassword}=form.elements
    const field=unsupportedCharacters(newPassword.value)?'newPassword':unsupportedCharacters(repeatPassword.value)?'repeatPassword':''
    mark(field);count(newPassword.value.length);warn('')
    return !field
  }
  async function submit(e){
    e.preventDefault()
    if(pending)return
    const form=e.currentTarget,fields=form.elements
    if(!checkFields(form))return
    wait(true);show('')
    try{
      idle()
      const {salt}=await api('passwordInfo')
      if(!form.isConnected)return
      const p=await replacement(fields.currentPassword.value,fields.newPassword.value,fields.repeatPassword.value,salt)
      if(!form.isConnected)return
      await api('changePassword',p)
      form.reset()
      sessionEvents?.postMessage('changed')
      passwordChanged()
    }catch(err){warn(err.message||'未能修改，请稍后重试')}
    finally{wait(false)}
  }
  return <form class="change-password" onSubmit={submit} method="post" onInput={e=>checkFields(e.currentTarget)}>
    <p class="dim">这是整个网站共用的密码。知道当前密码的人也能修改它。</p>
    {[['currentPassword','当前密码'],['newPassword','新密码'],['repeatPassword','确认新密码']].map(([id,label])=>
      <div class="password-field" key={id}>
        <div class="line"><label for={id}>{label}</label>
          {id==='newPassword'&&invalid!==id&&<><div class="grow"/><small id="password-length" aria-live="polite" class={length>=minimumLength?'blue':''}>
            {length===0?'至少 '+minimumLength+' 个字符':length<minimumLength?'已输入 '+length+' 个，还差 '+(minimumLength-length)+' 个':'已输入 '+length+' 个字符'}
          </small></>}
        </div>
        <div class="password"><input id={id} type={shown===id?'text':'password'} name={id} required maxLength={200}
          aria-invalid={invalid===id?'true':undefined}
          aria-describedby={invalid===id?'password-error':id==='newPassword'?'password-length':undefined}
          autoCapitalize="none" autoCorrect="off" spellCheck={false}
          disabled={pending} autoComplete={id==='currentPassword'?'current-password':'new-password'}
          placeholder={id==='newPassword'?'英文、数字、半角符号或空格':id==='currentPassword'?'输入当前访问密码':'再次输入新密码'}/>
          <Button title={(shown===id?'隐藏':'显示')+label} icon={shown===id?EyeOff:Eye} disabled={pending} fn={()=>show(shown===id?'':id)}/>
        </div>
        {invalid===id&&<small id="password-error" role="alert" class="error">{characterHint}</small>}
      </div>)}
    <small>请先保存好新密码。修改后所有设备都需要重新登录，云端聊天、文件和账号池会保留。</small>
    {message&&<p role="alert" class="error">{message}</p>}
    <button class="primary" disabled={pending||!!invalid}>{pending?'正在修改…':'保存并重新登录'}</button>
  </form>
}
function SettingsPanel(){
  const item=(k,v)=>{save(k,v);theme();repaint()}
  return <>
    <Button className="entry" icon={SlidersHorizontal} fn={()=>popup('models')}>模型<div class="grow"/><small>{model().name}</small></Button>
    <Button className="entry" icon={Store} fn={()=>popup('plugins')}>插件与技能</Button>
    <div class="line entry">外观<div class="grow"/>{[['system',Monitor,'系统'],['light',Sun,'浅色'],['dark',Moon,'深色']].map(([k,i,v])=><Button className={pref('theme','system')===k?'chosen':''} icon={i} fn={()=>item('theme',k)}>{v}</Button>)}</div>
    <label class="line entry">正文字号<div class="grow"/><input type="range" min="10" max="22" value={pref('size','16')} onInput={e=>item('size',e.target.value)}/>{pref('size','16')}</label>
    <div class="line entry">应用图标<div class="grow"/>{['default','classic'].map(k=><Button className={icon()===k?'chosen':''} fn={()=>item('icon',k)}><img width="24" src={'./'+k+'.png'}/>{appIconLabel(k,true)}</Button>)}</div>
    <Button className="entry" icon={Bell} fn={async()=>{if(!window.Notification)throw Error('当前浏览器不支持通知');if(pref('notice')==='1')item('notice','0');else if(await Notification.requestPermission()==='granted')item('notice','1');else notify('需要在浏览器中允许通知')}}>后台标签页的回答提醒<div class="grow"/>{pref('notice')==='1'?'开':'关'}</Button>
    <Button className="entry" icon={Download} fn={()=>popup('export')}>导入与导出</Button>
    <Button className="entry" icon={BookOpen} fn={()=>popup('help')}>使用帮助与适配说明</Button>
    <Button className="entry" icon={LockKeyhole} fn={()=>{idle();popup('password')}}>修改密码<ChevronRight size={15}/></Button>
    <Button className="entry danger" icon={LogOut} fn={async()=>{idle();await api('logout');sessionStorage.removeItem('kilo-ok');reset()}}>退出登录</Button>
    <small>DSH NEXT 2.0.29-next · Workers 适配版　<a href="./licenses.txt" target="_blank" rel="noopener">开源许可</a></small>
  </>
}
function Panel({type,value}){
  if(type==='provider')return <ProviderForm value={value} save={saveProviders} close={close}/>
  if(['chat','space','file','skill'].includes(type))return <Editor type={type} value={value}/>
  if(type==='pool')return <Pool accounts={s.home.accounts} Button={Button} refresh={refresh} choose={choose} idle={idle} initial={value}/>
  if(type==='files')return <FilePanel/>
  if(type==='terminal')return <TerminalPanel/>
  if(type==='skills')return <Skills/>
  if(type==='settings')return <SettingsPanel/>
  if(type==='password')return <PasswordPanel/>
  if(type==='picker'||type==='models')return <ModelPanel pick={type==='picker'}/>
  if(type==='plugins')return <>
    <div class="line"><img class="ofm" src="./ofm.svg"/><b>Our Free Model</b><small>3.1.5</small><div class="grow"/><LockKeyhole size={15}/>内置</div>
    <p>已接入 Kilo 免密渠道，当前有 {s.home.models.length} 个免费模型。此插件随网页安装，不可卸载。</p>
    <Button className="entry" icon={UsersRound} fn={()=>popup('pool')}>账号池 · {s.home.accounts.length} 个账号</Button>
    <p class="dim">支持 TRAE、MiniMax Code、LobsterAI 和 Cline 备份，支持 Kilo 和 OpenRouter 网页授权。可在账号池批量同步模型、查余额，或手动选择账号签到。共用密码的人能使用账号，可能消耗额度。</p>
    <Button className="entry" icon={Settings2} fn={()=>popup('models')}>管理模型</Button>
    <Button className="entry" icon={Sparkles} fn={()=>popup('skills')}>技能 · {s.home.skills.length} 个</Button>
    <div class="line sub"><ChartNoAxesColumn size={16}/>已保存会话中的用量</div>
    {s.home.usage.map(u=><div class="line entry"><span class="label">{u.model}</span><small>{u.calls} 轮　{u.tokens||'—'} tokens</small></div>)}
    {!s.home.usage.length&&<small>还没有完成的对话</small>}
  </>
  if(type==='add')return <><Button className="entry" icon={Upload} fn={uploadFile}>上传文件或图片</Button><Button className="entry" icon={Folder} fn={()=>popup('files')}>引用工作区文件</Button><Button className="entry" icon={Sparkles} fn={()=>popup('skills')}>使用技能</Button></>
  if(type==='folders')return <>{s.home.spaces.map(w=><Button className="entry" icon={Folder} fn={()=>{if(w.id===s.space)return close();if(s.draft&&!confirm('切换工作区会清空当前草稿，继续？'))return;blank(w.id)}}>{w.name}{s.space===w.id&&<Check size={15}/>}</Button>)}<Button icon={FolderPlus} fn={()=>popup('space')}>新建工作区</Button></>
  if(type==='permission')return <><p class="dim">只向模型提供你勾选的附件。{s.mode==='minimal'?'极简模式固定为只读。':'由你确认后才能存为工作区文件。'}</p>{['工作区内修改','只读'].map((v,i)=><Button className="entry" disabled={s.mode==='minimal'&&!i} fn={()=>{s.readonly=!!i;save('readonly',i);close()}}>{v}{noWrites()===!!i&&<Check size={16}/>}</Button>)}</>
  if(type==='vision')return <><p class="dim">选择识图模型后，用 + 或粘贴添加一张图片。</p>{models().filter(m=>m.vision).map(m=><Button className="entry" icon={Eye} fn={()=>choose(m.id)}>{m.name}{m.id===s.model&&<Check size={15}/>}</Button>)}{!models().some(m=>m.vision)&&<p>当前目录没有标记为支持图片的模型。</p>}<Button fn={()=>popup('models')}>管理模型</Button></>
  if(type==='batch')return <form onSubmit={e=>{e.preventDefault();const data=new FormData(e.currentTarget);s.batch={filter:data.get('filter'),unique:data.has('unique'),stats:data.has('stats')};close()}}>
    <p class="dim">发送前由云端先处理勾选的文本文件，图片不受影响。只应用到这一轮。</p>
    <label>只保留含有以下文字的行<input name="filter" maxLength={100} defaultValue={s.batch.filter} placeholder="留空保留全部"/></label>
    <label class="line"><input type="checkbox" name="unique" defaultChecked={s.batch.unique}/>跨文件去重，保留第一次出现的行</label>
    <label class="line"><input type="checkbox" name="stats" defaultChecked={s.batch.stats}/>只发送各文件的字数、行数和保留行数</label>
    <div class="line"><Button fn={()=>{s.batch=defaults();close()}}>重置</Button><div class="grow"/><button class="primary">应用</button></div></form>
  if(type==='export'){
    const exp=async k=>{
      idle();await older(true)
      const {chat,turns}=s
      const body=k==='md'?exportMarkdown(chat,turns):k==='log'?exportTrace(chat,turns):JSON.stringify({title:chat.title,turns},(key,v)=>key==='reasoning'?undefined:v,2)
      download(chat.title+'.'+k,body)
    }
    return <><Button icon={Upload} className="entry" fn={()=>selectFile('.json,.jsonl',run(async file=>{
      if(file.size>1200000)throw Error('请将导入文件控制在 1.2 MB 以内')
      const data=readHistory(await file.text(),file.name.slice(0,100))
      const r=await commit('import',{...data,space:s.space});await openChat(r.id)
    }))}>导入会话 JSON / JSONL</Button>
    <small>可导入网页版备份、messages 数组或未压缩 DSH 日志中的对话文字。不会导入插件状态和工具执行记录。</small>
    {s.chat&&<><Button className="entry" icon={Download} fn={()=>exp('json')}>备份当前会话 JSON</Button><Button className="entry" icon={FileText} fn={()=>exp('md')}>下载 Markdown</Button><Button className="entry" icon={Code2} fn={()=>exp('log')}>下载运行记录（隐藏正文）</Button></>}</>
  }
  return <><p>同一个密码对应同一份工作区。朋友可以阅读、编辑和删除这些会话与文件。</p>
    <p>输入 / 查看命令。电脑上按 Enter 发送，Shift + Enter 换行，连按两次 Esc 停止。Ctrl + K 搜索会话。</p>
    <p>每次使用最近 24 轮、至多约 4.8 万字历史。/compact 可把历史归纳成摘要。已引用的文件只在发送的当轮提供原文。</p>
    <p>此版本使用云端工作区，不会控制你的电脑。文件命令仅支持查询。桌面终端、任意软件安装、浏览器自动化和后台定时任务未开放。</p>
    <p>Our Free Model 默认使用 Kilo 匿名免费渠道，可在账号池接入其他账号。外部自定义接口按服务商规则计费。模型可能出错，保存前请检查结果。</p></>
}
const titles={password:'修改密码',pool:'Our Free Model · 账号池',folders:'切换工作区',permission:'文件修改权限',batch:'PTC 批处理',vision:'识图',files:'工作区文件',file:'文件',space:'工作区设置',settings:'设置',chat:'会话选项',skill:'编辑技能',skills:'技能',plugins:'插件市场',picker:'切换模型',models:'模型',provider:'自定义模型',mode:'选择模式',add:'添加到会话',help:'使用帮助',export:'会话记录',terminal:'文件命令'}
function Dialog({data}){
  const ref=useRef()
  useEffect(()=>{const d=ref.current;d.showModal();return ()=>d.close()},[])
  const back={password:'settings',pool:'plugins',models:'settings',provider:'models',skill:'skills',terminal:'files',file:'files',skills:'plugins',help:'settings'}[data.type]
  return <dialog class={data.type==='pool'?'pool-dialog':data.type==='files'?'fm-dialog':''} ref={ref} onCancel={e=>{e.preventDefault();close()}} onClick={e=>{if(e.target===ref.current)close()}}>
    <div><header>{back&&<Button title="返回" icon={ArrowLeft} fn={()=>popup(back)}/>}<h2>{titles[data.type]}</h2><div class="grow"/><Button icon={X} title="关闭" fn={close}/></header>
    <div class="panel"><Panel {...data}/>{toast&&<div class="toast" role="status">{toast}</div>}</div></div>
  </dialog>
}
function App(){
  return <>{!s.home?<Login/>:<div class="shell"><Sidebar/><Main/>{s.sidebar&&narrow()&&<div class="shade" onClick={()=>{s.sidebar=false;repaint()}}/>}
    {s.popup&&<Dialog key={s.popup.type} data={s.popup}/>}</div>}
    {toast&&!s.popup&&<div role="status" class="toast">{toast}</div>}
  </>
}
window.addEventListener('keydown',e=>{
  if(!s.home||s.popup)return
  if(e.key==='Escape'&&!e.repeat&&s.running){
    const ac=s.running
    if(!stopSequence.press({sessionId:s.chat?.id,turn:s.turns.length,generation:ac,region:$('#draft'),cancel:()=>ac.abort()}))notify('再按一次 Esc 停止回答')
  }
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();s.sidebar=s.find=true;repaint();$('#find')?.focus()}
})
window.addEventListener('resize',()=>{if(narrow()!==s.narrow){s.narrow=narrow();s.sidebar=!s.narrow;repaint()}})
s.narrow=narrow()
theme()
async function start(){
  let channel='',reason=''
  try{channel=await finishLogin()}catch(e){reason=e.message}
  try{
    await refresh()
    if(channel||reason){popup('pool',{value:channel||'trae'});notify(reason||'已完成授权，账号已保存')}
  }catch(e){s.login=reason||(e.message!=='请先登录'?e.message:'');repaint()}
}
start()
