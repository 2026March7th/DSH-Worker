import {useEffect,useRef,useState} from 'preact/hooks'
import {Download,LoaderCircle,Plus,X} from 'lucide-preact'
import {api} from './client.js'

const limit=120
export function ProviderForm({value:v={},save,close}){
  const [kind,protocol]=useState(v.kind||'openai'),[base,address]=useState(v.base||'')
  const [key,secret]=useState(v.key||''),[rows,models]=useState([v.model||''])
  const [listing,show]=useState([]),[query,filter]=useState(''),[busy,wait]=useState(false)
  const [error,report]=useState(''),[note,hint]=useState('')
  const request=useRef(null)
  const selected=new Set(rows.map(s=>s.trim()).filter(Boolean))
  const visible=listing.filter(id=>id.toLowerCase().includes(query.trim().toLowerCase()))
  useEffect(()=>()=>request.current?.abort(),[])
  function reset(){
    request.current?.abort();request.current=null
    show([]);filter('');report('');wait(false)
  }
  function changeAddress(next){
    reset()
    // Do not let a change of service silently forward a previously entered key.
    if(key&&base){
      let same=false
      try{same=new URL(next).origin===new URL(base).origin}catch{}
      if(!same){secret('');hint('接口域名变了，请重新填写密钥。')}
    }
    address(next)
  }
  function provider(){
    const url=new URL(base.trim())
    if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.port||
      url.hostname===location.hostname||!/^([a-z0-9-]+\.)+[a-z]{2,63}$/.test(url.hostname)||
      /\.(local|localhost|internal|lan|home|test|invalid|workers\.dev)$/.test(url.hostname))
      throw Error('请填写服务商的公网 HTTPS 地址，不带密钥、查询参数或自定义端口。')
    if(!/^[\x21-\x7e]*$/.test(key.trim()))throw Error('请检查密钥中是否有空格或换行。')
    return {base:base.trim(),kind,key:key.trim()}
  }
  async function lookup(){
    if(busy)return
    reset()
    const controller=new AbortController()
    request.current=controller
    wait(true)
    try{
      const result=await api('listCustomModels',{provider:provider(),confirmed:true},controller.signal)
      if(!controller.signal.aborted)show(result.models)
    }catch(e){if(!controller.signal.aborted)report(e instanceof TypeError?'请检查接口地址。':e.message)}
    finally{if(request.current===controller){wait(false);request.current=null}}
  }
  function toggle(id){
    report('')
    if(v.id){models([id]);show([]);return}
    if(selected.has(id)){
      const rest=rows.filter(x=>x.trim()!==id)
      models(rest.length?rest:[''])
    }else if(selected.size<limit)models([...rows.filter(x=>x.trim()),id])
    else report('一次最多添加 '+limit+' 个模型')
  }
  function submit(e){
    e.preventDefault()
    try{
      const config=provider(),prefix=e.currentTarget.elements.name.value.trim()
      if(!selected.size)throw Error('请输入模型 ID，或从可用列表中选择。')
      if(rows.some(x=>x.trim()===config.key&&config.key))throw Error('模型 ID 和密钥不能相同，请检查填写的位置。')
      save([...selected].map(model=>({...config,model,id:v.id||crypto.randomUUID(),
        name:prefix?(selected.size===1?prefix:prefix+' · '+model):model})))
    }catch(e){report(e instanceof TypeError?'请检查接口地址。':e.message)}
  }
  return <form class="provider-form" onSubmit={submit}>
    <div class="provider-fields">
      <label>接口格式<select value={kind} onChange={e=>{reset();protocol(e.target.value)}}>
        <option value="openai">OpenAI 兼容 · Chat Completions</option>
        <option value="anthropic">Anthropic · Messages</option>
      </select></label>
      <label>显示名称（选填）<input name="name" maxLength={120} placeholder="默认使用模型 ID" defaultValue={v.name||''}/></label>
    </div>
    <label>接口地址（含版本路径）<input type="url" required name="base" maxLength={300} autoComplete="off"
      value={base} onInput={e=>changeAddress(e.currentTarget.value)}
      placeholder={kind==='openai'?'https://api.openai.com/v1':'https://api.anthropic.com/v1'}/></label>
    <label>API 密钥<input type="password" name="key" autoComplete="new-password" value={key}
      onInput={e=>{reset();hint('');secret(e.currentTarget.value)}} maxLength={1500} placeholder="输入 API 密钥，免密接口可留空"/></label>
    {note&&<small role="status">{note}</small>}
    <small>配置只保存在当前标签页。获取列表或聊天时，密钥会经 Worker 发到你填写的地址。请核对域名，服务商可能收费。</small>
    <div class="provider-models">
      <div class="line"><strong>模型 ID</strong><div class="grow"/>
        {kind==='openai'&&<button type="button" class="outline" disabled={busy||!base.trim()} onClick={lookup}>
          {busy?<LoaderCircle size={14} class="spin"/>:<Download size={14}/>}{busy?'正在获取…':'获取可用模型'}</button>}
      </div>
      {listing.length>0&&<div class="provider-catalog">
        <div class="line"><input aria-label="搜索接口模型" type="search" value={query} onInput={e=>filter(e.currentTarget.value)}
          placeholder={'搜索 '+listing.length+' 个模型'}/><button type="button" onClick={()=>show([])}>收起</button></div>
        <div class="provider-options">
          {visible.slice(0,100).map(id=><label class="line" key={id}>
            <input type={v.id?'radio':'checkbox'} checked={selected.has(id)} onChange={()=>toggle(id)}/>{id}
          </label>)}
          {visible.length>100&&<small>显示前 100 项，请搜索其他模型。</small>}
          {!visible.length&&<small>没有匹配项，也可以在下方手填。</small>}
        </div>
      </div>}
      {rows.map((value,i)=><div class="line" key={i}>
        <input name="model" aria-label={'模型 ID '+(i+1)} autoComplete="off" value={value} maxLength={150} placeholder="输入模型 ID"
          onInput={e=>{const next=rows.slice();next[i]=e.currentTarget.value;models(next)}}/>
        {rows.length>1&&<button type="button" aria-label={'移除模型 '+(i+1)} onClick={()=>models(rows.filter((_,n)=>n!==i))}><X size={15}/></button>}
      </div>)}
      {!v.id&&rows.length<limit&&<button type="button" class="blue" onClick={()=>models([...rows,''])}><Plus size={14}/>添加模型</button>}
    </div>
    <div class="provider-actions">
      {error&&<p class="error" role="alert">{error}</p>}
      <div class="line"><div class="grow"/><button type="button" onClick={close}>取消</button>
        <button class="primary" disabled={busy}>{selected.size>1?'保存 '+selected.size+' 个模型':'保存'}</button></div>
    </div>
  </form>
}
