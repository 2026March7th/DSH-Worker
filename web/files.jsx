import {useEffect,useState,useRef} from 'preact/hooks'
import {Upload,FolderPlus,FilePlus2,Terminal,Search,LayoutGrid,List,ChevronRight,
 Folder,FileText,FileImage,FileCode2,FileArchive,File,FolderOpen,ArrowDownToLine,
 Trash2,Check,X,RefreshCw,CloudUpload,Paperclip,FolderInput,HardDrive,ArrowLeft} from 'lucide-preact'
import {api} from './client.js'
import {transfer,saveLocal,asBlob,extension,shortName,blocked} from './transfers.js'
import {canAttach} from '../src/file-codec.js'

const join=(path,name)=>(path?path+'/':'')+name
const date=n=>new Date(n).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})
const traits=f=>{
  const ext=extension(f.name)
  if(f.kind==='folder')return [Folder,'folder','文件夹']
  if(f.kind==='image')return [FileImage,'photo','图片']
  if(/^(zip|rar|gz|tar|7z)$/.test(ext))return [FileArchive,'archive','压缩包']
  if(/^(js|jsx|ts|tsx|py|java|go|sql|css|xml|rs|html|json|yml|yaml|cpp|c|vue|toml)$/.test(ext))return [FileCode2,'code','代码']
  if(ext==='pdf')return [FileText,'pdf','PDF']
  if(f.kind==='text')return [FileText,'text','文本']
  return [File,'other','其他']
}
function Graphic({file}){
  const [Icon,style,label]=traits(file)
  return <span class={'fm-glyph '+style} title={label}><Icon size={36} strokeWidth={1.45}/></span>
}
function listing(files,path,query,sort){
  const entries=new Map(),prefix=join(path,''),term=query.trim().toLowerCase()
  for(const f of files){
    if(!f.name.startsWith(prefix))continue
    const rest=f.name.slice(prefix.length),dir=rest.split('/')[0]
    if(term&&!rest.toLowerCase().includes(term))continue
    if(!term&&dir!==rest){
      const name=prefix+dir
      if(!entries.has(name))entries.set(name,{kind:'folder',name,updated:f.updated})
    }else entries.set(f.name,f)
  }
  const items=Array.from(entries.values())
  const compare=new Intl.Collator('zh-CN',{numeric:true}).compare
  const dirs=items.filter(f=>f.kind==='folder')
  for(const d of dirs){
    const sub=files.filter(v=>v.name.startsWith(d.name+'/'))
    entries.set(d.name,{...d,count:sub.filter(f=>f.kind!=='folder').length,bytes:sub.reduce((n,v)=>n+v.bytes,0)})
  }
  return Array.from(entries.values()).sort((a,b)=>Number(b.kind==='folder')-Number(a.kind==='folder')||
    (sort==='size'?b.bytes-a.bytes:sort==='time'?b.updated-a.updated:0)||compare(a.name,b.name))
}
export function FileManager({state:s,space,Meter,mb,refresh,popup,notify,close,chooseFile,idle,run}){
  const [path,go]=useState(''),[query,find]=useState(''),[sort,order]=useState('name')
  const [layout,view]=useState(localStorage.getItem('dsh.layout')||'grid')
  const [chosen,select]=useState(''),[action,prompt]=useState(null),[progress,show]=useState(null)
  const [drag,over]=useState(false),[error,warn]=useState(''),[preview,inspect]=useState(null)
  const active=useRef(),input=useRef(),main=useRef()
  const info=s.home.storage,locked=info.locked,files=s.home.files.filter(f=>f.space===space.id)
  const list=listing(files,path,query,sort),f=list.find(v=>v.name===chosen)
  const pending=s.home.uploads||[]
  useEffect(()=>{
    refresh().catch(e=>warn(e.message))
    return ()=>active.current?.abort()
  },[])
  useEffect(()=>()=>{if(preview?.url)URL.revokeObjectURL(preview.url)},[preview])
  const reset=()=>{select('');prompt(null);warn('');inspect(null)}
  const navigate=name=>{go(name);find('');reset();main.current?.scrollTo(0,0)}
  const perform=fn=>run(async(...args)=>{
    if(active.current)return
    idle();warn('')
    const ac=new AbortController()
    active.current=ac
    try{await fn(ac.signal,...args)}
    catch(e){
      warn(e.name==='AbortError'?'操作已取消':e.message)
      await refresh().catch(()=>{})
    }finally{active.current=null;show(null)}
  })
  const report=name=>(value,total)=>show({name,value,total})
  const upload=perform(async(signal,items)=>{
    if(!items.length)return
    if(locked)throw Error(blocked)
    reset()
    let count=0
    for(const file of items){
      const name=join(path,file.name)
      signal.throwIfAborted()
      const label=items.length>1?(count+1)+' / '+items.length+' · '+file.name:file.name
      report(label)(0,file.size)
      try{await transfer(file,{space:space.id,name},report(label),signal)}
      catch(e){if(e.name==='AbortError')throw e;throw Error(file.name+' · '+e.message)}
      count++;select(name)
    }
    await refresh();find('')
  })
  const open=perform(async(signal,file)=>{
    if(file.kind==='folder')return navigate(file.name)
    select(file.name)
    if(locked)throw Error(blocked)
    if(file.kind==='binary'||file.bytes>(file.kind==='image'?16000000:6000000))return inspect({file})
    const step=report('打开 '+shortName(file.name));step(0,file.bytes)
    const blob=await asBlob(file,step,signal)
    if(file.kind==='image')return inspect({file,url:URL.createObjectURL(blob)})
    let content
    try{content=new TextDecoder('utf-8',{fatal:true}).decode(await blob.arrayBuffer())}
    catch{return inspect({file})}
    popup('file',{value:{...file,content}})
  })
  const download=perform(async(signal,file)=>{
    if(locked)throw Error(blocked)
    const step=report('下载 '+shortName(file.name));step(0,file.bytes)
    await saveLocal(file,step,signal)
  })
  const remove=perform(async(_,file)=>{
    if(!confirm('删除「'+file.name+'」？此操作不能撤销。'))return
    await api('removeFile',{id:file.id,updated:file.updated})
    reset();await refresh()
  })
  const save=perform(async(_,form)=>{
    const name=form.elements.path.value.trim()
    if(action.file)await api('moveFile',{id:action.file.id,updated:action.file.updated,name})
    else await api('newFolder',{space:space.id,name:join(path,name)})
    reset();await refresh();select(action.file?name:join(path,name))
  })
  const cancel=perform(async(_,u)=>{
    if(!confirm('取消「'+u.name+'」的上传并释放预留空间？'))return
    await api('cancelFile',{token:u.token})
    await refresh()
  })
  const enabled=!locked&&!progress
  const parts=path?path.split('/'):[]
  const parent=parts.slice(0,-1).join('/')
  const activeFile=f&&f.kind!=='folder'
  return <section class={'fm'+(drag?' dragging':'')} onDragOver={e=>{e.preventDefault();if(enabled)over(true)}}
    onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget))over(false)}}
    onDrop={e=>{e.preventDefault();over(false);upload([...e.dataTransfer.files])}}>
    <input type="file" multiple hidden ref={input} onChange={e=>{const items=[...e.target.files];e.target.value='';upload(items)}}/>
    <div class="fm-toolbar line">
      <button class="primary" disabled={!enabled} onClick={()=>input.current.click()}><Upload size={16}/>上传文件</button>
      <button disabled={!enabled} onClick={()=>{reset();prompt({})}}><FolderPlus size={17}/>新建文件夹</button>
      <button disabled={!enabled} onClick={()=>popup('file',{value:{name:join(path,''),content:''}})}><FilePlus2 size={17}/>新建文本</button>
      <div class="grow"/>
      <div class="fm-search"><Search size={16}/><input type="search" aria-label="搜索文件" placeholder="搜索文件和文件夹" value={query} onInput={e=>{find(e.target.value);reset()}}/></div>
      <button title="刷新文件" disabled={!!progress} onClick={perform(refresh.bind(null))}><RefreshCw size={16}/></button>
    </div>
    <div class="fm-nav line">
      {path&&<button title="上一级" onClick={()=>navigate(parent)}><ArrowLeft size={16}/></button>}
      <div class="fm-path line"><button onClick={()=>navigate('')}><HardDrive size={15}/>{space.name}</button>
        {parts.map((v,i)=><><ChevronRight size={13}/><button onClick={()=>navigate(parts.slice(0,i+1).join('/'))}>{v}</button></>)}
      </div>
      <select aria-label="文件排序" value={sort} onChange={e=>order(e.target.value)}>
        <option value="name">名称</option><option value="time">最近修改</option><option value="size">大小</option>
      </select>
      <div class="fm-views">{[['grid',LayoutGrid,'图标视图'],['list',List,'列表视图']].map(([id,Icon,label])=>
        <button title={label} aria-pressed={layout===id} onClick={()=>{view(id);localStorage.setItem('dsh.layout',id)}}><Icon size={16}/></button>)}</div>
    </div>
    {locked&&<div class="fm-alert" role="alert">{blocked}。文件传输和保存已暂停。</div>}
    {error&&<div class="fm-alert line" role="alert"><span class="grow">{error}</span><button title="清除提示" onClick={()=>warn('')}><X size={14}/></button></div>}
    {progress&&<div class="fm-transfer line"><span>{progress.name}</span><progress value={progress.value} max={progress.total||1}/><small>{Math.floor(100*progress.value/(progress.total||1))}%</small><button onClick={()=>active.current?.abort()}>取消</button></div>}
    {!progress&&pending.length>0&&<div class="fm-pending">{pending.map(u=><div class="line" key={u.token}><small class="grow">上传中 · {u.name}　已传 {mb(u.received)} / 预留 {mb(u.bytes)}</small><button onClick={()=>cancel(u)}>取消上传</button></div>)}</div>}
    {action&&<form class="fm-edit" onSubmit={e=>{e.preventDefault();save(e.currentTarget)}}>
      <input name="path" aria-label="文件路径" required maxLength={180} autoFocus placeholder={action.file?'文件路径，例如 资料/笔记.md':'输入文件夹名称'} defaultValue={action.file?.name||''}/>
      <button class="primary">{action.file?'保存路径':'创建'}</button><button type="button" onClick={()=>prompt(null)}>取消</button>
    </form>}
    <div ref={main} class={'fm-main '+layout} onClick={e=>{if(e.target===main.current)reset()}}>
      {preview?<div class="fm-preview">
        <button onClick={()=>inspect(null)}><ArrowLeft size={16}/>返回文件列表</button>
        {preview.url?<img alt={preview.file.name} src={preview.url}/>:<Graphic file={preview.file}/>}
        <b>{preview.file.name}</b><small>{mb(preview.file.bytes)}{!preview.url&&' · 请下载后在本机打开'}</small>
        <button class="primary" disabled={!enabled} onClick={()=>download(preview.file)}><ArrowDownToLine size={16}/>下载文件</button>
      </div>:!list.length?<div class="fm-blank">
        {query?<Search size={36}/>:<div class="fm-illustration"><FolderOpen size={52}/><CloudUpload size={24}/></div>}
        <b>{query?'没有匹配的文件':'把文件拖到这里'}</b>
        <span>{query?'换个关键词，或返回上一级':'也可以点「上传文件」一次选择多个文件'}</span>
      </div>:list.map(item=>{
        const folder=item.kind==='folder',checked=s.files.includes(item.id),name=shortName(item.name)
        return <div class={'fm-item'+(chosen===item.name?' chosen':'')} key={item.name} title={item.name} onClick={()=>{select(item.name);prompt(null)}}>
          <button class="fm-open" aria-label={'打开 '+item.name} onClick={e=>{e.stopPropagation();open(item)}}>
            <Graphic file={item}/><span class="fm-name">{query?item.name.slice(path?path.length+1:0):name}</span>
            <small class="fm-size">{folder?item.count+' 个文件':mb(item.bytes)}</small><small class="fm-date">{date(item.updated)}</small>
          </button>
          <button class="fm-more" aria-label={'管理 '+item.name} title={'管理 '+item.name} aria-pressed={chosen===item.name} onClick={e=>{e.stopPropagation();select(chosen===item.name?'':item.name);prompt(null)}}>•••</button>
          {!folder&&canAttach(item)&&<button class={'fm-pin'+(checked?' marked':'')} aria-label={'引用 '+item.name} aria-pressed={checked} disabled={locked&&!checked} title="引用到聊天" onClick={run(e=>{e.stopPropagation();chooseFile(item.id)})}>{checked?<Check size={14}/>:<Paperclip size={14}/>}</button>}
        </div>
      })}
    </div>
    {f&&!preview&&!action&&<div class="line fm-selected">
      <b>{shortName(f.name)}</b>
      {activeFile&&<button disabled={!enabled} onClick={()=>download(f)}><ArrowDownToLine size={16}/>下载</button>}
      {f.id&&<button disabled={!enabled} onClick={()=>prompt({file:f})}><FolderInput size={16}/>移动或改名</button>}
      {f.id&&<button class="danger" disabled={!!progress} onClick={()=>remove(f)}><Trash2 size={16}/>删除</button>}
      <button title="取消选择" onClick={reset}><X size={14}/></button>
    </div>}
    <div class="space-meter">
      <Meter title="全部工作区的文件" value={info.used} max={info.total}/>
      <Meter title="数据库总占用" value={info.database} max={info.dbTotal}/>
    </div>
    <div class="fm-bottom line">
      <button title="文件命令" onClick={()=>popup('terminal')}><Terminal size={16}/></button>
      <span title={'最多可新增 '+info.available.toLocaleString()+' 字节'}>可新增{info.available>=1000?'约':''} <b>{mb(info.available)}</b> · 预留 5 MB</span>
      <div class="grow"/>
      <button class="primary" disabled={!!progress} onClick={close}>完成{s.files.length?' · 已引用 '+s.files.length+' 个':''}</button>
    </div>
    {drag&&<div class="fm-drop"><CloudUpload size={42}/>松开上传到 {path||space.name}</div>}
  </section>
}
