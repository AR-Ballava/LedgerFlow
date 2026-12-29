import React,{useEffect,useRef,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {Layers, Plus, RefreshCw, X, ArrowRight, Github, Cable, LogOut} from 'lucide-react'
import '@fontsource-variable/dm-sans'
import './style.css'
import {api,sandbox,money} from './sandbox'
import {Payments,Summary,Wallets,Reconciliation,Table,Ref,date,state} from './Dashboard'

const demo=sandbox()
const pages=['Overview','Payments','Wallets','Journal','Reconciliation','Events']
function Dialog({title,close,children,busy}) {
  const ref=useRef()
  useEffect(()=>{ref.current.showModal()},[])
  return <dialog ref={ref} aria-label={title} onCancel={e=>{e.preventDefault();if(!busy)close()}}>
    <div className="panelHead"><h2>{title}</h2><button aria-label="Close" onClick={close} disabled={busy}><X size={20}/></button></div>
    {children}
  </dialog>
}

function App(){
  const [ready,setReady]=useState(null)
  const [tab,setTab]=useState('Overview'), [page,setPage]=useState(0), [pending,setPending]=useState(false)
  const [data,setData]=useState(null), [extra,setExtra]=useState(null), [token,setToken]=useState('')
  const [modal,setModal]=useState(null), [busy,setBusy]=useState(false), [error,setError]=useState('')
  const [revision,refresh]=useState(0)
  const request=(...args)=>token?api(token,...args):demo(...args)
  const name=id=>id===1?'Sandbox cash':data.accounts.find(a=>a.id===id)?.name || 'Unknown'
  const open=(title,item)=>{setError('');setModal({title,item,key:crypto.randomUUID()})}
  const close=()=>{setModal(null);setError('')}
  function go(t,filter=false){
    setTab(t);setPage(0);setPending(filter);setExtra(null);setError('');refresh(v=>v+1)
  }
  useEffect(()=>{
    let active=true
    const more=tab==='Events'?'events':tab==='Reconciliation'?'reconciliation':null
    Promise.all([request('overview?page='+page+'&pending='+pending),more?request(more):null])
      .then(([d,x])=>{if(active){setData(d);setExtra(x)}})
      .catch(e=>{if(active)setError(e.message)})
    return ()=>{active=false}
  },[token,tab,page,pending,revision])

  async function execute(action){
    setError(''); setBusy(true)
    try {await action();refresh(v=>v+1)}
    catch(e){setError(e.message)}
    finally{setBusy(false)}
  }
  function switchMode(value){
    setData(null);setToken(value);go('Overview');close()
  }
  function submit(e){
    e.preventDefault()
    const form=Object.fromEntries(new FormData(e.target))
    execute(async()=>{
      if(form.token){
        const value=form.token.trim()
        if(!value) throw Error('Enter an operator token.')
        await api(value,'overview')
        switchMode(value)
        return
      }
      for(const key of ['account','payer','payee']) if(form[key]) form[key]=Number(form[key])
      if(form.name) await request('accounts',form)
      else await request(form.account?'funding':'payments',form,modal.key)
      close()
      go(form.payer?'Payments':'Wallets')
    })
  }
  function finish(outcome){
    execute(async()=>{await request('payments/'+modal.item.id+'/simulate',{outcome});close()})
  }
  const alert=error&&<p className="error" role="alert">{error}</p>
  const props={data,name,open,go}
  const title=modal?.title, item=modal?.item, wallets=data?.accounts||[]
  useEffect(()=>{
    if(title!=='Connect API') return
    const controller=new AbortController()
    setReady(null)
    fetch('/actuator/health/readiness',{cache:'no-store',signal:controller.signal})
      .then(async response=>response.ok && (await response.json()).status==='UP')
      .then(up=>{ if(!controller.signal.aborted) setReady(up) })
      .catch(()=>{ if(!controller.signal.aborted) setReady(false) })
    return ()=>controller.abort()
  },[title])
  const select=(field,label,defaultValue)=><label>{label}<select name={field} required defaultValue={defaultValue}>
    {wallets.map(a=><option key={a.id} value={a.id}>{a.name} · {money(a.available)}</option>)}
  </select></label>
  const newWallet=()=>open('New wallet')
  const confirm=title==='New payment'?'Reserve payment':title==='New wallet'?'Create wallet':title==='Connect API'?'Connect':'Add funds'
  const rows=tab==='Journal'?data?.journal:data?.payments
  return <>
    <header><div className="wrap">
      <button className="logo" onClick={()=>go('Overview')}><Layers/>LedgerFlow</button>
      <nav>{pages.map(t=><button key={t} className={tab===t?'active':''} onClick={()=>go(t)}>{t}</button>)}</nav>
      <div className="mode"><span>{token?'API connected':'Demo mode'}</span>
        <button onClick={()=>token?switchMode(''):open('Connect API')} title={token?'Disconnect':'Connect API'}>
          {token?<LogOut size={18}/>:<Cable size={18}/>} {token?'Disconnect':'Connect'}</button>
      </div>
    </div></header>
    <main className="wrap">
      <div className="heading"><h1>{tab}</h1>
        <div className="controls">
          <button className="secondary square" title="Refresh" aria-label="Refresh" onClick={()=>{setError('');refresh(v=>v+1)}}><RefreshCw size={17}/></button>
          {tab==='Wallets'?<button className="primary" onClick={newWallet}><Plus size={18}/>New wallet</button>:
            <button className="primary" onClick={()=>wallets.length<2?newWallet():open('New payment')}><Plus size={18}/>{wallets.length<2?'New wallet':'New payment'}</button>}
        </div>
      </div>
      {!modal&&alert}
      {data?<>
        {tab==='Overview'&&<Summary {...props}/>}
        {(tab==='Overview'||tab==='Payments')&&<Payments key={tab} {...props} compact={tab==='Overview'} pending={pending} toggle={()=>{setPending(!pending);setPage(0)}}/>}
        {tab==='Wallets'&&(!wallets.length?<section className="empty">Create a wallet, add sandbox funds and then create a recipient.</section>:<Wallets {...props}/>)}
        {tab==='Journal'&&<section className="panel"><div className="panelHead"><h2>Double-entry postings</h2></div>
          <Table titles={['Reference','Posted','Debit','Credit','Amount']} rows={data.journal.map(j=>[
            <Ref value={j.id}/>,date(j.posted),name(j.debit),name(j.credit),money(j.amount)
          ])}/></section>}
        {['Payments','Journal'].includes(tab)&&(page>0||rows.length===100)&&<div className="pager">
          <button disabled={!page} onClick={()=>setPage(page-1)}>Previous</button> Page {page+1}
          <button disabled={rows.length<100} onClick={()=>setPage(page+1)}>Next</button>
        </div>}
        {tab==='Reconciliation'&&extra&&<Reconciliation {...{request,execute,busy,open}} reports={extra}/>}
        {tab==='Events'&&extra&&<>
          <section className="panel"><div className="panelHead"><h2>Outbox</h2></div>
            <Table titles={['Reference','Event','Status','Attempts','']} rows={extra.backlog.map(e=>[
              <Ref value={e.reference}/>,e.type,e.status,e.attempts,e.status==='DEAD'&&<button disabled={busy} onClick={()=>execute(()=>request('events/'+e.id+'/replay',{}))}>Replay</button>
            ])} empty="All events published"/></section>
          <section className="panel"><div className="panelHead"><h2>Published activity</h2></div>
            <Table titles={['Event','Reference','Occurred','Type']} rows={extra.recent.map(e=>[
              '#'+e.id,<Ref value={e.reference}/>,date(e.occurred),state(e.type)
            ])}/></section>
        </>}
      </>:!error&&<p>Loading wallets…</p>}
      <footer><span>{token?'Connected sandbox · INR':'Sample data · Changes reset on reload'}</span>
        <a href="https://github.com/AR-Ballava/LedgerFlow"><Github size={16}/> GitHub</a></footer>
    </main>
    {modal&&<Dialog key={modal.key} {...{title,close,busy}}>
      {alert}
      {title==='Payment details'?<>
        <div className="controls">{state(item.state)}<Ref value={item.id}/></div>
        <strong>{money(item.amount)}</strong>
        <p>{name(item.payer)} → {name(item.payee)}</p>
        <small>Created {date(item.created)}</small>
        {item.state==='PENDING'&&<><p>Simulate the provider response. The outcome is final.</p><div className="controls">
          <button disabled={busy} className="secondary" onClick={()=>finish('FAILED')}>Fail & release</button>
          <button disabled={busy} className="primary" onClick={()=>finish('SETTLED')}>Settle payment</button>
        </div></>}
      </>:title==='Settlement report'?<>
        <p>{item.day} · {item.rows} rows · {item.matched} matched · {item.issues.length} issues</p>
        <Table titles={['Payment','Issue','Line','Expected','Actual']} rows={item.issues.map(i=>[
          <Ref value={i.id}/>,i.type.replaceAll('_',' '),i.line||'—',i.expected||'—',i.actual||'—'
        ])} empty="All payments match"/>
      </>:title==='Add funds'&&!wallets.length?<button onClick={newWallet}>Create a wallet first <ArrowRight size={15}/></button>:
      <form className="stack" onSubmit={submit}>
        {title==='Connect API'?<>
          <p role="status">{ready===null?'Checking the API…':ready?'API ready. Use your operator token for persistent wallets. Your session ends on disconnect or reload.':'The persistent API is unavailable. You can still explore the demo. Close and reopen this dialog to retry.'}</p>
          {ready&&<label>Operator token<input type="password" name="token" autoComplete="off" required/></label>}
        </>:title==='New wallet'?<label>Wallet name<input name="name" maxLength={80} required/></label>:<>
          {title==='Add funds'?select('account','Wallet',item?.id):<>
            {select('payer','From wallet',wallets[0]?.id)}
            {select('payee','To wallet',wallets[1]?.id)}
          </>}
          <label>Amount (INR)<input required name="amount" inputMode="decimal" placeholder="0.00" maxLength={19}/></label>
          {title==='New payment'&&<small>Funds stay reserved until the payment settles or fails.</small>}
        </>}
        <button disabled={busy||(title==='Connect API'&&!ready)} className="primary">{busy?'Saving…':confirm}</button>
      </form>}
    </Dialog>}
  </>
}

createRoot(document.getElementById('root')).render(<App/>)
