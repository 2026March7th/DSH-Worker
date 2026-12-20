import {check,field} from './util.js'

// The Worker can run bounded operations on the selected attachments. No
// provider-supplied program, shell, filesystem path or regular expression runs.
export function prepareFiles(files,mode,options={}){
  if(mode!=='ptc')return {files}
  const filter=field(options.filter??'',100,true).trim()
  const unique=options.unique===true
  const statsOnly=options.stats===true
  const seen=unique?new Set():null
  let lines=0,kept=0,chars=0
  const result=files.map(file=>{
    const raw=file.content
    const rows=raw?raw.split(/\r?\n/):[]
    lines+=rows.length
    const filtered=[]
    let matches=0
    for(const line of rows){
      if(filter&&!line.includes(filter))continue
      if(seen?.has(line))continue
      seen?.add(line)
      matches++
      if(!statsOnly)filtered.push(line)
    }
    kept+=matches
    const body=filtered.join('\n')
    chars+=body.length
    return {name:file.name,content:'[PTC · '+raw.length+' 字，'+rows.length+' 行，保留 '+matches+' 行]'+(statsOnly?'':('\n'+body))}
  })
  return {files:result,batch:{lines,kept,chars,unique,filtered:!!filter,statsOnly}}
}
export function contextFor(turns,mode){
  const small=mode==='minimal'
  const history=[]
  let chars=0
  for(const t of turns.slice(0,small?4:24)){
    if(chars+t.question.length+t.answer.length>(small?8000:48000))break
    history.unshift({role:'assistant',content:t.answer})
    if(JSON.parse(t.meta).compact)break
    history.unshift({role:'user',content:t.question})
    chars+=t.question.length+t.answer.length
  }
  return history
}
