// Consume only provider-published plain text. Opaque signatures, redacted
// blocks, tool arguments and arbitrary event payloads are never rendered.
const firstText=(...parts)=>parts.find(s=>typeof s==='string'&&s.length)
export function outputParts(data){
  const choice=data.choices?.[0],part=choice?.delta??choice?.message
  const block=data.type==='content_block_start'?data.content_block:data.delta
  const blocks=Array.isArray(data.content)?data.content:[]
  const reasoning=firstText(part?.reasoning_content,part?.reasoning,part?.reasoning_summary,
    Array.isArray(part?.reasoning_details)?part.reasoning_details
      .filter(v=>v?.type==='reasoning.summary'&&typeof v.summary==='string').map(v=>v.summary).join(''):undefined,
    ['thinking_delta','thinking'].includes(block?.type)?block.thinking:undefined,
    blocks.filter(v=>v?.type==='thinking'&&typeof v.thinking==='string').map(v=>v.thinking).join(''))
  const delta=firstText(part?.content,block?.type==='text_delta'||block?.type==='text'||!block?.type?block?.text:undefined,
    blocks.filter(v=>v?.type==='text'&&typeof v.text==='string').map(v=>v.text).join(''))
  return {reasoning,delta,hasTools:!!(data.hasTools||part?.tool_calls?.length||block?.type==='tool_use')}
}
