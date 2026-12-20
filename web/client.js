import MarkdownIt from 'markdown-it'
import {maskSecrets} from '../vendor/dsh/mask-secrets.ts'
export const md=new MarkdownIt({html:false,breaks:true,linkify:false,typographer:false})
md.disable('image')
md.renderer.rules.link_open=(tokens,idx,options,env,self)=>{
  const t=tokens[idx]
  if(!/^https?:\/\//i.test(t.attrGet('href')||''))t.attrSet('href','#')
  t.attrSet('target','_blank')
  t.attrSet('rel','noopener noreferrer nofollow')
  return self.renderToken(tokens,idx,options)
}
export async function api(op,p={},signal){
  const r=await fetch('./api',{method:'POST',credentials:'same-origin',cache:'no-store',signal,
    headers:{'Content-Type':'application/json','X-DSH-Client':'web-v1',...(op==='login'||op==='passwordInfo'?{'X-DSH-Login':'1'}:{})},
    body:JSON.stringify({...p,op})})
  if(!r.ok){
    if(r.status===401&&op!=='login')window.dispatchEvent(new Event('signedout'))
    let err
    try{err=await r.json()}catch{}
    const problem=Error(err?.error||'服务器暂时无法访问（'+r.status+'）')
    if(r.status===429&&Number.isSafeInteger(err?.waitUntil)){
      problem.waitUntil=err.waitUntil
      problem.serverNow=err.serverNow
    }
    throw problem
  }
  if(op==='send')return r
  return r.json()
}
export async function stream(r,fn){
  const reader=r.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer='',done=false
  try{
    for(;;){
      const step=await reader.read()
      if(step.done)break
      buffer+=step.value
      const rows=buffer.split('\n')
      buffer=rows.pop()
      for(const row of rows){
        if(!row.trim())continue
        const data=JSON.parse(row)
        fn(data)
        if(data.end)done=true
      }
    }
    if(!done)throw Error('连接中断，请重新打开会话检查进度')
  }finally{reader.releaseLock()}
}
export function download(name,text){
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}))
  a.download=name.replace(/[\\/:*?"<>|]/g,'_')
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)
}
export function relative(t){
  const d=Date.now()-t
  if(d<60000)return '刚刚'
  if(d<3600000)return Math.floor(d/60000)+' 分钟'
  if(d<86400000)return Math.floor(d/3600000)+' 小时'
  return new Date(t).toLocaleDateString('zh-CN',{month:'numeric',day:'numeric'})
}
export function selectFile(accept,run){
  const el=document.createElement('input')
  el.type='file';el.accept=accept
  el.onchange=()=>{if(el.files[0])run(el.files[0])}
  el.click()
}
export function imageURL(file){
  return new Promise((ok,fail)=>{
    const reader=new FileReader()
    reader.onload=()=>ok(reader.result)
    reader.onerror=()=>fail(Error('图片读取失败'))
    reader.readAsDataURL(file)
  })
}
export function exportMarkdown(chat,turns){
  return '# '+chat.title+'\n\n'+turns.map(t=>'## 我\n\n'+t.question+'\n\n## '+t.model+'\n\n'+t.answer).join('\n\n')
}
export function exportTrace(chat,turns){
  return maskSecrets(JSON.stringify({title:chat.title,turns:turns.map(t=>({seq:t.seq,model:t.model,created:t.created,state:t.state,meta:t.meta}))},null,2))
}
function plain(blocks){
  if(typeof blocks==='string')return blocks
  if(!Array.isArray(blocks))return ''
  return blocks.filter(b=>b.type==='text').map(b=>b.text).join('\n')
}
export function readHistory(raw,title){
  let rows
  try{rows=JSON.parse(raw)}catch{rows=raw.split(/\r?\n/).filter(Boolean).map(s=>JSON.parse(s))}
  if(Array.isArray(rows.turns))return {title:rows.title||title,turns:rows.turns}
  const turns=[]
  for(const event of rows.messages||rows){
    const e=event.event||event
    const msg=e.data?.message||e.data||e.message||e
    const text=plain(msg.content)
    if(!text)continue
    if((e.type==='user/message'&&(!msg.source||['human','user'].includes(msg.source?.type||msg.source)))||(!e.type&&msg.role==='user')){
      turns.push({question:text,answer:'',created:e.time})
    }else if((e.type==='assistant/message'||(!e.type&&msg.role==='assistant'))&&turns.length){
      turns.at(-1).answer+=text
      turns.at(-1).model=msg.model?.id||msg.modelId||'DSH'
    }
  }
  if(!turns.length)throw Error('找不到对话，请使用会话 JSON 或未压缩的 DSH JSONL')
  return {title,turns}
}
