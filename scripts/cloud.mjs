import {spawnSync} from 'node:child_process'
import {deploy} from './plan.mjs'

function run(args,env={},capture=false){
  const result=spawnSync(process.execPath,args,{
    stdio:capture?['inherit','pipe','inherit']:'inherit',encoding:'utf8',
    env:{...process.env,...env}
  })
  if(result.error)throw result.error
  if(result.status!==0){
    if(capture&&result.stdout)console.error(result.stdout.trim().slice(0,700))
    throw Error('步骤未完成。请查看上方提示，修复后重试。')
  }
  return result.stdout||''
}
function cf(args,env,capture){return run(['node_modules/cf/bin/cf',...args],env,capture)}

try{
  if(process.argv.length!==2)throw Error('请使用 npm run deploy，不需要额外参数。')
  deploy({cli:cf,build:()=>run(['scripts/build.mjs'])})
}catch(e){console.error(e.message);process.exitCode=1}
