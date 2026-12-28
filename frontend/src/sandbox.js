export const dayOf = seconds => new Date(seconds*1000).toISOString().slice(0,10)
export const now = () => Math.floor(Date.now()/1000)
export const days = () => Array.from({length:7}, (_,i) => dayOf(now() - (6-i)*86400))
export function cents(value) {
  if (!/^\d{1,16}(\.\d{1,2})?$/.test(value)) throw Error('Enter a valid INR amount with up to two decimals.')
  const [a,b=''] = value.split('.')
  return BigInt(a + b.padEnd(2,'0'))
}
export const decimal = n => String(n / 100n) + '.' + String(n % 100n).padStart(2,'0')
export const money = s => new Intl.NumberFormat('en-IN', {style:'currency', currency:'INR'}).format(String(s))
const id = () => crypto.randomUUID()

// An isolated, in-memory walkthrough for static hosting. Never sends demo data to the API.
export function sandbox() {
  const accounts=[], payments=[], journal=[], recent=[], reports=[]
  const account = n => accounts.find(a=>a.id===Number(n))
  function open(name) {
    name = name.trim()
    if (!name || accounts.some(a=>a.name.toLowerCase()===name.toLowerCase())) throw Error('Use a unique wallet name.')
    accounts.push({id:accounts.length+2,name,balance:'0.00',reserved:'0.00'})
  }
  function event(reference,type,occurred) {
    recent.unshift({id:recent.length+1,reference,type,occurred})
  }
  function post(reference,debit,credit,amount,posted) {
    journal.unshift({id:reference,debit,credit,amount,posted,seq:journal.length+1})
    if(debit!==1) account(debit).balance=decimal(cents(account(debit).balance)-cents(amount))
    account(credit).balance=decimal(cents(account(credit).balance)+cents(amount))
  }
  function finish(p,outcome,t=now()) {
    if(p.state!=='PENDING') return
    const a=account(p.payer)
    a.reserved=decimal(cents(a.reserved)-cents(p.amount))
    p.state=outcome
    if(outcome==='SETTLED') post(p.id,p.payer,p.payee,p.amount,t)
    event(p.id,outcome,t)
  }
  function transfer({payer,payee,amount},created=now()) {
    const a=account(payer)
    if(payer===payee || !a || !account(payee)) throw Error('Choose two different wallets.')
    if(cents(a.balance)-cents(a.reserved)<cents(amount)) throw Error('Insufficient available funds.')
    const p={id:id(),payer,payee,amount:decimal(cents(amount)),created,state:'PENDING'}
    a.reserved=decimal(cents(a.reserved)+cents(amount))
    payments.unshift(p)
    event(p.id,p.state,created)
    return p
  }
  function fund({account,amount},t=now()) {
    const ref=id()
    post(ref,1,account,decimal(cents(amount)),t)
    event(ref,'FUNDED',t)
  }
  ;['Atlas Studio','Northstar Goods','Orbit Labs','Aster Market','Vertex Supply'].forEach((name,i)=>{
    open(name)
    fund({account:i+2,amount:'150000.00'},now()-8*86400)
  })
  const volumes=[14300,26200,17500,31900,22850,39600,34250]
  volumes.forEach((v,i)=>{
    for(let j=0;j<4;j++) {
      const t=Date.parse(days()[i])/1000 + (i===6? Math.floor((now()%86400)*(.2+j*.24)) : (9+3*j)*3600)
      const p=transfer({payer:2+(i+j)%5,payee:2+(i+j+2)%5,amount:decimal(BigInt(v*[31,40,29,10][j]))},t)
      if(j!==3 || i%3!==0) finish(p, j===3?'FAILED':'SETTLED',t)
    }
  })
  const posted = day=>journal.filter(j=>j.debit!==1 && dayOf(j.posted)===day)
  const sum = rows=>decimal(rows.reduce((s,p)=>s+cents(p.amount),0n))
  function reconcile(day,file) {
    const [header,...lines] = file.replace(/^\uFEFF/,'').replace(/\r?\n$/,'').split(/\r?\n/)
    if(header!=='payment_id,amount' || lines.length>10000) throw Error('Use payment_id,amount and up to 10,000 rows.')
    const values = new Map(posted(day).map(j=>[j.id,j.amount]))
    const seen=new Set(), matched=new Set(), issues=[]
    lines.forEach((row,i)=>{
      const parts=row.split(',').map(x=>x.replace(/^"([^"]+)"$/,'$1'))
      const ref=parts[0].toLowerCase()
      if(parts.length!==2 || !/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/.test(ref) || !cents(parts[1]))
        throw Error('Invalid row on line '+(i+2))
      const actual=decimal(cents(parts[1])), expected=values.get(ref)
      const type=seen.has(ref)?'DUPLICATE':!expected?'MISSING_IN_LEDGER':actual!==expected?'MISMATCH':null
      seen.add(ref)
      if(type) { matched.delete(ref); issues.push({id:ref,type,actual,expected,line:i+2}) }
      else matched.add(ref)
    })
    for(const [ref,expected] of values) if(!seen.has(ref)) issues.push({id:ref,expected,type:'MISSING_IN_FILE'})
    const report={id:id(),day,rows:lines.length,matched:matched.size,issues,created:now()}
    reports.unshift(report)
    return report
  }
  return async (path,body) => {
    const [route,q]=path.split('?')
    const params=new URLSearchParams(q), day=params.get('day'), start=Number(params.get('page'))*100
    if (body?.amount!==undefined && !cents(body.amount)) throw Error('Amount must be positive.')
    switch(route) {
      case 'overview': return structuredClone({
        payments:payments.filter(p=>params.get('pending')!=='true'||p.state==='PENDING').slice(start,start+100),
        journal:journal.slice(start,start+100),
        accounts:accounts.map(a=>({...a,available:decimal(cents(a.balance)-cents(a.reserved))})),
        totals:{payments:payments.length,pending:payments.filter(p=>p.state==='PENDING').length,volume:sum(journal.filter(j=>j.debit!==1))},
        daily:days().map(day=>({day,volume:sum(posted(day))}))
      })
      case 'accounts': return open(body.name)
      case 'funding': return fund(body)
      case 'payments': return transfer(body)
      case 'events': return {recent:recent.slice(0,100),backlog:[]}
      case 'reconciliation/export': return 'payment_id,amount\n'+posted(day).map(j=>j.id+','+j.amount+'\n').join('')
      case 'reconciliation': return body!==undefined?reconcile(day,body):reports.map(r=>({...r,issues:r.issues.length,imported:r.rows}))
      default:
        if(route.startsWith('payments/')) return finish(payments.find(p=>p.id===route.split('/')[1]),body.outcome)
        return reports.find(r=>r.id===route.split('/')[1])
    }
  }
}

export async function api(token,path,body,key) {
  const csv = typeof body==='string'
  const headers = {Authorization:'Bearer '+token}
  if(body!==undefined) headers['Content-Type']=csv?'text/csv':'application/json'
  if(key) headers['Idempotency-Key']=key
  const response = await fetch('/api/'+path, {
    method:body===undefined?'GET':'POST', headers, body:csv?body:JSON.stringify(body), redirect:'error'
  })
  const result = await response.text()
  if(response.headers.get('content-type')?.includes('text/html')) throw Error('No API connected on this host. Use the Docker deployment.')
  if(!response.ok) {
    let error
    try { error=JSON.parse(result) } catch {}
    throw Error(error?.message || 'Request failed ('+response.status+').')
  }
  return path.startsWith('reconciliation/export') ? result : result && JSON.parse(result)
}
