import { Miniflare,Response,convertV4MiniflareOptions } from 'miniflare'
import { readFile } from 'node:fs/promises'
import { hash } from '../src/util.js'
export const password='local-test-'+crypto.randomUUID()
export async function simulator(intercept){
  const mf=new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1',port:0,workers:[{name:'dsh-next',modules:true,scriptPath:'dist/worker.mjs',
    compatibilityDate:'2026-12-16',compatibilityFlags:['global_fetch_strictly_public'],
    d1Databases:['DB'],bindings:{PASSWORD_HASH:await hash(password),POOL_KEY:await hash(crypto.randomUUID())},
    outboundService:async req=>{
      const url=new URL(req.url)
      const replacement=intercept&&await intercept(url,req)
      if(replacement)return replacement
      if(url.host==='uts.kiloapps.io'&&url.pathname==='/token')return Response.json({access_token:'fake-kilo',refresh_token:'fake-rt',expires_in:600})
      if(url.host==='openrouter.ai'&&url.pathname==='/api/v1/auth/keys')return Response.json({key:'fake-openrouter'})
      if(url.host==='api.trae.com.cn'&&url.pathname.endsWith('/ExchangeToken')){
        const payload=await req.json()
        if(payload.RefreshToken!=='fake-rt')return new Response('',{status:401})
        return Response.json({Result:{Token:'fake-new',RefreshToken:'fake-rotated',TokenExpireDuration:7200}})
      }
      if(['trae-api-cn.mchost.guru','api.trae.cn'].includes(url.host)){
        if(req.headers.get('authorization')!=='Cloud-IDE-JWT fake-new')return new Response('',{status:401})
        if(url.pathname.endsWith('/batch_get_detail_param'))return Response.json({data:{function_configs:[{function:'solo_agent',config_info_list:[
          {config_name:'a',display_config:{display_name:'测试模型'}},{config_name:'b',is_invisible_to_user:true},
          {config_name:'c',config_switch:false},{config_name:'d'},{config_name:'e',display_contact_config:'{"access":{"data":{"identity_list":[1]}}}'}
        ]}]}})
        if(url.pathname.endsWith('/ide_user_ent_usage'))return Response.json({data:{user_entitlement_pack_list:[{entitlement_base_info:{quota:{credits_limit:30}},usage:{credits_amount:5}}]}})
        if(url.pathname.endsWith('/llm_utils_chat')){
          const body=await req.json()
          if(body.function!=='solo_agent'||body.config_name!=='a'||body.messages[0].content[0].type!=='text')return new Response('',{status:400})
          return new Response('event: output\ndata: {"response":"模拟回复"}\n\nevent: token_usage\ndata: {"total_tokens":42}\n\nevent: done\ndata: {"finish_reason":"stop"}\n\n',{headers:{'Content-Type':'text/event-stream'}})
        }
        return new Response('',{status:404})
      }
      if(url.pathname.endsWith('/models'))return Response.json({data:[{id:'test-free',name:'免费',isFree:true},{id:'paid',name:'收费',isFree:false}]})
      const data=await req.json(),question=data.messages.at(-1).content
      if(question==='failure')return new Response('quota',{status:429})
      const answer=question==='file'?data.messages[0].content:'测试回答：**你好**\n\n\u0060\u0060\u0060js\nlet x=1\n\u0060\u0060\u0060'
      const rows=[{choices:[{delta:{content:answer}}]},{choices:[{finish_reason:'stop'}],usage:{total_tokens:23,prompt_tokens:15,completion_tokens:8}}]
      return new Response(rows.map(row=>'data: '+JSON.stringify(row)+'\n\n').join('')+'data: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}})
    }
  }]}))
  const db=await mf.getD1Database('DB')
  for(const query of (await readFile('schema.sql','utf8')).split(';').filter(v=>v.trim()))await db.prepare(query).run()
  return mf
}
