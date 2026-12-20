import {useLayoutEffect,useRef,useState} from 'preact/hooks'
import {createPortal} from 'preact/compat'
import {Brain,Check,ChevronDown,ChevronUp,RefreshCw} from 'lucide-preact'

const labels=new Map(Object.entries({
  disabled:'关闭',off:'关闭',none:'关闭',minimal:'极低',light:'轻量',low:'低',medium:'中',
  high:'高',extra_high:'超高',xhigh:'超高',max:'最高',auto:'自动'
}))
export const effortName=id=>id?labels.get(id)||id:'默认'
export const effortKey=m=>m.pool&&!m.count?m.pool+':'+m.model:m.id

// Keep the picker out of the composer's clipping and stacking contexts.
export function EffortPicker({model:m,value,select,sync}){
  const [open,toggle]=useState(false),[pending,wait]=useState(false),[message,tell]=useState('')
  const trigger=useRef(),panel=useRef()
  const levels=m.efforts||[],canSync=!!m.pool&&['trae','kilo'].includes(m.source)
  const close=(restore=false)=>{
    toggle(false)
    if(restore)trigger.current?.focus({preventScroll:true})
  }
  useLayoutEffect(()=>{
    if(!open||!panel.current)return
    const anchor=trigger.current,el=panel.current,view=window.visualViewport
    const position=()=>{
      const r=anchor.getBoundingClientRect(),x=view?.offsetLeft||0,y=view?.offsetTop||0
      const w=view?.width||innerWidth,h=view?.height||innerHeight
      const above=r.top-y-18,below=h+y-r.bottom-18
      const width=Math.min(240,w-24),up=above>=Math.min(300,below)
      el.style.width=width+'px'
      el.style.maxHeight=Math.min(380,h-24,Math.max(128,up?above:below))+'px'
      el.style.left=Math.max(x+12,Math.min(x+w-width-12,r.left))+'px'
      el.style.top=Math.max(y+12,Math.min(y+h-el.offsetHeight-12,up?r.top-el.offsetHeight-6:r.bottom+6))+'px'
    }
    const outside=e=>{if(!el.contains(e.target)&&!anchor.contains(e.target))close()}
    const escape=e=>{
      if(e.key==='Escape'&&!e.isComposing){e.preventDefault();e.stopPropagation();close(true)}
    }
    position()
    const current=el.querySelector('[aria-checked="true"]')||el.querySelector('button:enabled')
    current?.focus({preventScroll:true})
    current?.scrollIntoView({block:'nearest'})
    document.addEventListener('pointerdown',outside)
    document.addEventListener('focusin',outside)
    document.addEventListener('keydown',escape,true)
    window.addEventListener('resize',position)
    view?.addEventListener('resize',position)
    return ()=>{
      document.removeEventListener('pointerdown',outside)
      document.removeEventListener('focusin',outside)
      document.removeEventListener('keydown',escape,true)
      window.removeEventListener('resize',position)
      view?.removeEventListener('resize',position)
    }
  },[open,levels.length,pending,message])
  function navigate(e){
    if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return
    const options=Array.from(panel.current.querySelectorAll('[role=radio]'))
    if(!options.length)return
    e.preventDefault()
    const i=options.indexOf(document.activeElement),n=options.length
    options[e.key==='Home'?0:e.key==='End'?n-1:(i+(e.key==='ArrowDown'?1:n-1))%n].focus()
  }
  async function update(){
    if(pending)return
    wait(true);tell('')
    try{await sync(m)}
    catch(e){tell(e.message||'同步失败，请稍后重试')}
    finally{wait(false)}
  }
  if(!levels.length&&!canSync)return null
  const Arrow=open?ChevronUp:ChevronDown
  const declared=m.source==='trae'&&levels.includes(m.effortDefault)?m.effortDefault:''
  return <><button type="button" class={'effort-trigger'+(value?' blue':'')} title={'思考强度 · '+effortName(value)}
    aria-label="思考强度" aria-haspopup="dialog" aria-expanded={open} ref={trigger}
    onClick={()=>{tell('');toggle(!open)}}>
    <Brain/><span><span class="effort-prefix">思考 · </span>{effortName(value)}</span><Arrow/>
  </button>
  {open&&createPortal(<div class="effort-panel" role="dialog" aria-label="思考强度" ref={panel} onKeyDown={navigate}>
    <div class="effort-heading">思考强度</div>
    {levels.length>0?<div role="radiogroup" aria-label="选择档位">
      {['',...levels].map(id=><button type="button" key={id} role="radio" aria-checked={value===id}
        onClick={()=>{select(m,id);close(true)}}>
        <span>{effortName(id)}</span>
        {!id?<small>{declared?'跟随模型（'+effortName(declared)+'）':'由模型决定'}</small>:labels.has(id)&&<small>{id}</small>}
        {value===id&&<Check size={15}/>}
      </button>)}
    </div>:<>
      <p>{m.preset?'预置模型还没有档位信息。':m.efforts?'当前模型未提供可调档位，使用模型默认设置。':'同步当前账号的模型后，就能查看可选档位。'}</p>
      <button class="blue" type="button" disabled={pending} onClick={update}>
        <RefreshCw size={14} class={pending?'spin':''}/>{pending?'同步中…':'同步模型'}</button>
      {message&&<p class="error" role="alert">{message}</p>}
    </>}
  </div>,document.body)}
  </>
}
