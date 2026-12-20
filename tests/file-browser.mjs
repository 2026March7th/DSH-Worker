import {chromium} from 'playwright-core'
import {simulator,password} from './runtime.mjs'
import {readFile,mkdir} from 'node:fs/promises'
import assert from 'node:assert/strict'
const mf=await simulator()
const browser=await chromium.launch({channel:'chrome',headless:true})
await mkdir('.local',{recursive:true})
try{
  const base=(await mf.ready).href,db=await mf.getD1Database('DB')
  for(const mobile of [false,true]){
    const tag=mobile?'mobile':'desktop'
    const page=await browser.newPage({viewport:mobile?{width:390,height:844}:{width:1360,height:850},colorScheme:mobile?'light':'dark'})
    const errors=[]
    page.on('pageerror',e=>{errors.push(e.message);console.log(e.message.slice(0,140))})
    page.on('dialog',d=>d.accept())
    page.setDefaultTimeout(8000)
    const btn=name=>page.getByRole('button',{name,exact:true}).first()
    const click=name=>btn(name).click()
    const shot=name=>page.screenshot({path:'.local/'+tag+'-'+name+'.png'})
    const checkFit=async()=>{
      for(const el of ['dialog.fm-dialog','.fm-main','.fm-toolbar','.fm-bottom']){
        const size=await page.locator(el).evaluate(v=>[v.scrollWidth,v.clientWidth])
        assert(size[0]<=size[1]+1,el+':'+size.join('/'))
      }
    }
    try{
      await page.goto(base)
      await page.locator('[name=password]').fill(password)
      await click('进入工作区')
      await page.locator('#draft').waitFor()
      await click('文件')
      await page.locator('.fm').waitFor()
      await checkFit()
      if(!mobile){
        await click('新建文件夹')
        await page.locator('input[name=path]').fill('设计素材')
        await click('创建')
        await btn('打开 设计素材').waitFor()
        await click('打开 设计素材')
        await btn('上一级').waitFor()
        await page.locator('.fm input[type=file]').setInputFiles([{name:'logo.png',mimeType:'image/png',buffer:await readFile('web/default.png')}])
        await btn('打开 设计素材/logo.png').waitFor()
        await click('打开 设计素材/logo.png')
        await page.locator('.fm-preview img').waitFor()
        await click('返回文件列表')
        await click('上一级')
        await page.locator('.fm input[type=file]').setInputFiles([
          {name:'开发笔记.md',mimeType:'text/plain',buffer:Buffer.from('这里是项目记录')},
          {name:'main.ts',mimeType:'text/plain',buffer:Buffer.from('let a=123')},
          {name:'原始资料.zip',mimeType:'application/zip',buffer:Buffer.alloc(2200001,237)},
          {name:'测试记录.csv',mimeType:'text/csv',buffer:Buffer.from('示例数据\n'.repeat(57000))},
          {name:'应用图标.png',mimeType:'image/png',buffer:await readFile('web/default.png')},
          {name:'配置.json',mimeType:'application/json',buffer:Buffer.from('{"name":"DSH"}')}])
        await btn('打开 配置.json').waitFor()
        await click('管理 配置.json')
        await click('管理 原始资料.zip')
        const wait=page.waitForEvent('download')
        await click('下载')
        const dl=await wait
        assert((await readFile(await dl.path())).equals(Buffer.alloc(2200001,237)))
        await click('取消选择')
      }
      await btn('打开 main.ts').waitFor()
      await click('引用 开发笔记.md')
      await checkFit()
      await shot('files')
      await page.getByTitle('列表视图').click()
      await checkFit()
      await shot('file-list')
      await page.locator('.fm-search input').fill('测试记录')
      assert.equal(await page.locator('.fm-item').count(),1)
      await click('管理 测试记录.csv')
      await click('移动或改名')
      await page.locator('input[name=path]').fill('设计素材/表格.csv')
      await click('保存路径')
      await page.locator('.fm-edit').waitFor({state:'hidden'})
      await page.locator('.fm-search input').fill('')
      await click('打开 设计素材')
      await click('管理 设计素材/表格.csv')
      await click('移动或改名')
      await page.locator('input[name=path]').fill('测试记录.csv')
      await click('保存路径')
      await page.locator('.fm-edit').waitFor({state:'hidden'})
      await click('上一级')
      await click('打开 开发笔记.md')
      await page.locator('textarea[name=content]').fill('重新编辑并且保存')
      await click('保存')
      await page.locator('.fm-dialog').waitFor({state:'hidden'})
      await click('文件')
      await click('打开 开发笔记.md')
      assert.equal(await page.locator('textarea[name=content]').inputValue(),'重新编辑并且保存')
      await click('返回')
      if(mobile){
        await db.prepare("UPDATE file_upload SET bytes=395000000 WHERE name='原始资料.zip'").run()
        await page.getByTitle('刷新文件').click()
        await page.locator('.fm-alert').waitFor()
        assert(await btn('上传文件').isDisabled())
        await click('管理 原始资料.zip')
        assert(await btn('下载').isDisabled())
        assert(await btn('删除').isEnabled())
        await shot('file-locked')
        await click('删除')
        await page.locator('.fm-alert').waitFor({state:'hidden'})
        assert(await btn('上传文件').isEnabled())
      }
      assert.deepEqual(errors,[])
      console.log(tag+' file manager passed')
    }catch(e){await shot('file-error');throw e}
    finally{await page.close()}
  }
}finally{await browser.close();await mf.dispose()}
