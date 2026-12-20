export function modelRate(m,now=Date.now()){
  const cost=m.cost
  if(!cost||!Number.isFinite(cost.rate)||cost.rate<0||cost.until&&cost.until<=now)return ''
  return cost.rate===0?'标注免费':'×'+cost.rate
}
export function held(a,now=Date.now()){
  const r=a.checkin
  if(!r)return false
  if(r.state==='refused')return r.started+300000>now
  const day=new Date(now+8*3600000).toISOString().slice(0,10)
  return r.day===day&&['device','unconfirmed'].includes(r.state)
}
