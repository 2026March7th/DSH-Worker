import {chromium} from 'playwright-core'
import {simulator,password} from './runtime.mjs'
import assert from 'node:assert/strict'

const mf=await simulator()
const browser=await chromium.launch({channel:'chrome',headless:true})
try{
  const host='https://dsh.example.org'
  for(const name of ['Kilo.ai','OpenRouter']){
    const kilo=name==='Kilo.ai'
    const page=await browser.newPage()
    page.setDefaultTimeout(6000)
    const click=title=>page.getByRole('button',{name:title,exact:true}).first().click()
    page.on('dialog',d=>d.accept())
    let redirect
    await page.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url())
      if(url.origin===host){
        const result=await mf.dispatchFetch(req.url(),{method:req.method(),headers:await req.allHeaders(),body:req.postData()||undefined})
        const headers=Object.fromEntries(result.headers)
        delete headers['content-encoding']
        delete headers['content-length']
        return route.fulfill({status:result.status,headers,body:Buffer.from(await result.arrayBuffer())})
      }
      if(url.origin===(kilo?'https://uts.kiloapps.io':'https://openrouter.ai')){
        const q=url.searchParams
        assert.equal(q.get('code_challenge_method'),'S256')
        assert.equal(q.get('code_challenge').length,43)
        const callback=new URL(q.get(kilo?'redirect_uri':'callback_url'))
        assert.equal(callback.origin,host)
        if(kilo){
          callback.searchParams.set('iss',url.origin)
          callback.searchParams.set('state',q.get('state'))
        }
        callback.searchParams.set('code','simulated')
        redirect=callback.href
        return route.fulfill({status:200,contentType:'text/html',body:'<html>mock consent</html>'})
      }
      return route.abort()
    })
    await page.goto(host)
    await page.locator('input[name=password]').fill(password)
    await click('进入工作区')
    await click('账号池')
    await page.locator('.accounts nav button').filter({hasText:name}).click()
    await click('登录 '+name)
    await page.waitForURL(kilo?'https://uts.kiloapps.io/**':'https://openrouter.ai/**')
    await page.goto(redirect)
    await page.getByText('已完成授权，账号已保存').first().waitFor()
    assert.equal(page.url(),host+'/')
    assert.equal(await page.evaluate(()=>sessionStorage.getItem('dsh.oauth')),null)
    await page.goto(redirect)
    await page.getByText('授权未完成或已过期，请重新登录').first().waitFor()
    console.log(name,'simulated browser grant + replay rejection passed')
    await page.close()
  }
}finally{await browser.close();await mf.dispose()}
