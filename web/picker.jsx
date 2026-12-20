import {useLayoutEffect,useRef,useState} from 'preact/hooks'
import {createPortal} from 'preact/compat'
import {Check,ChevronDown,ChevronUp,Settings2,Plus} from 'lucide-preact'
import {modelRate} from './trae-display.js'
import {sessionType} from '../vendor/ofm/backup.js'

const sourceName=m=>m.source==='trae'?'Trae CN':m.channel
const nameOf=m=>m.pool?m.name+' · '+sourceName(m):m.name
const groupOf=m=>!m.pool?(m.base?'自定义模型':'Kilo 免费模型'):sessionType(m.source)?'Our Free Model':'账号池'
const keyOf=m=>m.pool?m.source+':'+m.model:m.id
// A provider's live list contains models, not a copy per account.
// Explicit account pins remain accessible in account management.
export function pickerRows(entries,current,filter){
  const query=filter.trim().toLowerCase(),groups=new Map()
  // Keep an explicitly selected account when it offers the new model, too.
  // Ordered selections still follow the pool order.
  const priority=m=>m.id===current.id?3:
    current.pool&&!current.count&&m.pool===current.pool&&!m.count?2:m.count>1?1:0
  for(const m of entries){
    const group=groupOf(m),key=keyOf(m)
    if(!groups.has(group))groups.set(group,new Map())
    const rows=groups.get(group),old=rows.get(key)
    if(!old||priority(m)>priority(old))rows.set(key,m)
  }
  const items=[]
  for(const group of ['自定义模型','Our Free Model','账号池','Kilo 免费模型']){
    const list=groups.get(group)
    if(!list)continue
    for(const m of list.values()){
      const name=nameOf(m)
      if(!query||[name,m.model,group,m.channel,modelRate(m)].join(' ').toLowerCase().includes(query))
        items.push({m,group,name,selected:keyOf(m)===keyOf(current)})
    }
  }
  return items
}
export function ModelPicker({current,entries,choose,settings,add}){
  const [open,setOpen]=useState(false),[query,filter]=useState(''),[focus,move]=useState(-1)
  const anchor=useRef(),panel=useRef(),search=useRef()
  const rows=open?pickerRows(entries(),current,query):[]
  const dismiss=(restore=false)=>{
    setOpen(false);filter('');move(-1)
    if(restore)anchor.current?.focus({preventScroll:true})
  }
  function select(row){
    if(row){dismiss(true);choose(row.m.id)}
  }
  useLayoutEffect(()=>{
    if(!open)return
    const el=panel.current,trigger=anchor.current
    const position=()=>{
      const r=trigger.getBoundingClientRect(),view=window.visualViewport
      const width=view?.width||innerWidth,height=view?.height||innerHeight
      const left=view?.offsetLeft||0,top=view?.offsetTop||0
      const w=Math.min(360,width-24),above=r.top-top-16,below=height+top-r.bottom-16
      const up=above>=Math.min(364,below)||above>300
      const h=Math.min(364,Math.max(190,up?above:below),height-24)
      Object.assign(el.style,{width:w+'px',maxHeight:h+'px',
        left:Math.max(left+12,Math.min(left+width-w-12,r.right-w))+'px',
        top:Math.max(top+10,Math.min(top+height-h-10,up?r.top-h-6:r.bottom+6))+'px',height:h+'px'})
    }
    const outside=e=>{if(!el.contains(e.target)&&!trigger.contains(e.target))dismiss()}
    const escape=e=>{if(e.key==='Escape'&&!e.isComposing){e.preventDefault();e.stopPropagation();dismiss(true)}}
    position()
    if(matchMedia('(pointer:fine)').matches)search.current?.focus({preventScroll:true})
    const selected=el.querySelector('[aria-selected="true"]')
    if(selected&&current.pool)selected.scrollIntoView({block:'nearest'})
    document.addEventListener('pointerdown',outside)
    document.addEventListener('focusin',outside)
    document.addEventListener('keydown',escape,true)
    window.addEventListener('resize',position)
    window.visualViewport?.addEventListener('resize',position)
    return ()=>{
      document.removeEventListener('pointerdown',outside)
      document.removeEventListener('focusin',outside)
      document.removeEventListener('keydown',escape,true)
      window.removeEventListener('resize',position)
      window.visualViewport?.removeEventListener('resize',position)
    }
  },[open])
  useLayoutEffect(()=>{
    if(focus>=0)panel.current?.querySelector('#quick-model-'+focus)?.scrollIntoView({block:'nearest'})
    else if(query)panel.current?.querySelector('.model-options')?.scrollTo(0,0)
  },[focus,query])
  function key(e){
    if(e.isComposing)return
    if(e.key==='Enter'&&e.target===search.current){
      e.preventDefault()
      select(rows[focus]||rows[0]);return
    }
    if(!['ArrowDown','ArrowUp'].includes(e.key)||!rows.length)return
    e.preventDefault()
    const from=focus<0?rows.findIndex(r=>r.selected):focus
    move(from<0?(e.key==='ArrowDown'?0:rows.length-1):(from+(e.key==='ArrowDown'?1:-1)+rows.length)%rows.length)
  }
  const Arrow=open?ChevronUp:ChevronDown
  return <><button type="button" class="model" title="切换模型" aria-label="切换模型" aria-haspopup="listbox" aria-expanded={open}
    ref={anchor} onClick={()=>open?dismiss(true):setOpen(true)}>
    <span>{nameOf(current)}</span><Arrow size={14}/></button>
    {open&&createPortal(<div class="model-popover" ref={panel} onKeyDown={key}>
      <div class="model-search"><input type="search" ref={search} role="combobox" placeholder="搜索模型..." aria-label="搜索模型"
        autoComplete="off" aria-expanded="true" aria-controls="quick-models" aria-activedescendant={focus<0?undefined:'quick-model-'+focus}
        value={query} onInput={e=>{filter(e.currentTarget.value);move(-1)}}/>
        <button type="button" title="模型设置" aria-label="模型设置" onClick={()=>{dismiss();settings()}}><Settings2 size={15}/></button>
      </div>
      <button class="add-provider" type="button" aria-label="添加自定义模型" onClick={()=>{dismiss();add()}}>
        <Plus size={15}/>添加自定义模型<small>OpenAI 兼容 / Anthropic</small>
      </button>
      <div class="model-options" role="listbox" aria-label="可用模型" id="quick-models">
        {rows.map(({m,group,name,selected},i)=><>
          {rows[i-1]?.group!==group&&<div class="model-group" role="presentation">{group}</div>}
          <button type="button" role="option" id={'quick-model-'+i} aria-selected={selected}
            class={focus===i?'highlight':''} title={name+(m.pool?' · '+m.account:'')} tabIndex={-1}
            onClick={()=>select(rows[i])}>
            <span>{name}</span>{modelRate(m)&&<small title="同步时渠道标注的积分倍率">{modelRate(m)}</small>}{m.preset&&<small>预置 · 未验证</small>}{selected&&<Check size={14}/>}
          </button></>)}
        {!rows.length&&<div class="dim">没有匹配的模型</div>}
      </div>
    </div>,document.body)}
  </>
}
