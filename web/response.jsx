import {useEffect,useRef,useState} from 'preact/hooks'
import {Brain,ChevronRight,ArrowRightLeft,LoaderCircle} from 'lucide-preact'

export function Reasoning({text,active,truncated}){
  const [expanded,setExpanded]=useState(null)
  const open=expanded??active
  const scroll=useRef(),follow=useRef(true)
  useEffect(()=>{
    const el=scroll.current
    if(el&&open&&active&&follow.current)el.scrollTop=el.scrollHeight
  },[text,open,active])
  return <div class="reasoning">
    <button type="button" aria-expanded={open} onClick={()=>setExpanded(!open)}>
      {active?<LoaderCircle class="spin" size={15}/>:<Brain size={15}/>}
      {active?'正在思考…':'思考过程'}{truncated&&<small>已截断</small>}<ChevronRight size={14}/>
    </button>
    {open&&<div class="reasoning-body" ref={scroll} tabIndex={0} onScroll={e=>{
      const el=e.currentTarget
      follow.current=el.scrollHeight-el.scrollTop-el.clientHeight<30
    }}>{text}</div>}
  </div>
}

export function AccountNotice({codes}){
  if(!codes?.length)return null
  const reason=code=>code===4008?'额度不足（4008）':code===4011?'请求受限（4011）':'余额为零'
  return <div class="account-notice">
    <ArrowRightLeft size={13}/><span>{[...new Set(codes.map(reason))].join('、')}，已自动换号 · 第 {codes.length+1} 个账号</span>
  </div>
}
