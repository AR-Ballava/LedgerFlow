import assert from 'node:assert/strict'
import {randomUUID,createHmac} from 'node:crypto'
import {setTimeout as wait} from 'node:timers/promises'

const base = new URL('http://127.0.0.1:'+Number(process.env.APP_PORT||8180))
const auth={Authorization:'Bearer '+process.env.OPERATOR_TOKEN}
const suffix=randomUUID().slice(0,8)

async function call(path,body,headers=auth,content='application/json') {
  const response=await fetch(new URL('/api/'+path,base),{
    method:body===undefined?'GET':'POST',
    headers:{...headers,'Content-Type':content},
    body:typeof body==='string'?body:JSON.stringify(body)
  })
  const text=await response.text()
  assert.equal(response.status,200,path+' '+response.status+' '+text.slice(0,140))
  return text && (response.headers.get('content-type')?.includes('json')?JSON.parse(text):text)
}

assert.match(await (await fetch(base)).text(),/LedgerFlow/)
assert.equal((await fetch(new URL('/api/overview',base))).status,401)
const names=['Buyer '+suffix,'Merchant '+suffix]
for(const name of names) await call('accounts',{name})
const wallets=(await call('overview')).accounts
const [payer,payee]=names.map(n=>wallets.find(a=>a.name===n).id)
await call('funding',{account:payer,amount:'50.00'},{...auth,'Idempotency-Key':randomUUID()})
const key={...auth,'Idempotency-Key':randomUUID()}
const payment={payer,payee,amount:'49.95'}
const {id}=await call('payments',payment,key)
assert.equal((await call('payments',payment,key)).id,id)
const raw=JSON.stringify({id,outcome:'SETTLED'})
const time=String(Math.floor(Date.now()/1000))
const signature=createHmac('sha256',process.env.WEBHOOK_SECRET).update(time+'.'+raw).digest('hex')
await call('webhooks',raw,{'X-Timestamp':time,'X-Signature':signature})
const data=await call('overview')
assert.equal(data.accounts.find(a=>a.id===payer).available,'0.05')
assert.equal(data.accounts.find(a=>a.id===payee).available,'49.95')
const posting=data.journal.find(j=>j.id===id)
const day=new Date(posting.posted*1000).toISOString().slice(0,10)
const csv=await call('reconciliation/export?day='+day)
assert.ok(csv.includes(id+',49.95'))
assert.deepEqual((await call('reconciliation?day='+day,csv,auth,'text/csv')).issues,[])
for(let i=0;i<30;i++){
  const events=await call('events')
  if(events.recent.some(e=>e.reference===id && e.type==='SETTLED')) break
  assert.ok(i<29,'Outbox failed to publish settlement')
  await wait(500)
}
console.log('PASS · UI, authentication, funding, retries, webhook, journal, CSV and worker')
