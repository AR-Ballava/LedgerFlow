import React, { useState } from 'react'
import { ArrowDownLeft, ArrowRight, ArrowUpRight, Check, ChevronRight, Clock3, Copy, Plus, Search, Wallet } from 'lucide-react'
import { days, money, now, dayOf } from './sandbox'

export const date = seconds => new Date(seconds*1000).toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})
export const state = s => <span className={'badge '+s}>{s.toLowerCase()}</span>
export function Ref({value}) {
  const [copied,set]=useState(false)
  return <button className="ref" title={value} onClick={async()=>{
    try { await navigator.clipboard.writeText(value); set(true); setTimeout(()=>set(false),1500) }
    catch { window.prompt('Payment ID',value) }
  }}>{value.slice(0,8)} {copied?<Check size={13}/>:<Copy size={13}/>}</button>
}
export function Table({titles,rows,empty='No transactions yet'}) {
  return <div className="scroll"><table><thead><tr>{titles.map(t=><th key={t}>{t}</th>)}</tr></thead>
    <tbody>{rows.length?rows.map((row,i)=><tr key={i}>{row.map((cell,j)=><td key={j}>{cell}</td>)}</tr>):
      <tr><td colSpan={titles.length} className="empty">{empty}</td></tr>}</tbody>
  </table></div>
}
export function Summary({data,open,go}) {
  const [hover,set]=useState(null)
  const series=days().map(day=>({day,value:data.daily.find(d=>d.day===day)?.volume || '0.00'}))
  const max=Math.max(...series.map(d=>Number(d.value)),1)
  const active=hover===null?6:hover
  const t=data.totals
  return <div className="metrics">
    <section className="volume">
      <div className="metricText">
        <span>Settled volume</span><strong>{money(t.volume)}</strong>
        <small>All time · INR</small>
        <div className="daily"><span>{active===6?'Today':series[active].day.slice(5)} · UTC</span><b>{money(series[active].value)}</b></div>
      </div>
      <div className="bars" onMouseLeave={()=>set(null)} aria-label="Daily settlements over seven days">
        {series.map(({day,value},i)=><button className={active===i?'hot':''} key={day}
          aria-label={day+' '+money(value)} onMouseEnter={()=>set(i)} onFocus={()=>set(i)} onClick={()=>set(i)} onBlur={()=>set(null)}>
          <i style={{height:Math.max(2,Number(value)/max*96)+'px'}}/>
          {new Date(day).toLocaleDateString('en-GB',{weekday:'short',timeZone:'UTC'})}
        </button>)}
      </div>
    </section>
    <section className="metric">
      <div><span className="tile"><ArrowUpRight/></span> Payments</div>
      <strong>{t.payments}</strong>
      <button onClick={()=>go('Payments',true)}><Clock3 size={15}/> {t.pending} pending <ChevronRight size={15}/></button>
    </section>
    <section className="metric">
      <div><span className="tile blue"><Wallet/></span> Wallets</div>
      <strong>{data.accounts.length}</strong>
      <button onClick={()=>open('Add funds')}><Plus size={16}/> Add funds</button>
    </section>
  </div>
}
export function Payments({data,name,open,go,compact,pending,toggle}) {
  const [query,set]=useState('')
  const filtered=data.payments.filter(p=>[p.id,name(p.payer),name(p.payee),p.state].join(' ').toLowerCase().includes(query.toLowerCase()))
  return <section className="panel">
    <div className="panelHead">
      <h2>{compact?'Recent payments':'Payment history'}</h2>
      {compact?<button onClick={()=>go('Payments')}>View all <ArrowRight size={16}/></button>:
      <div className="controls"><label className="filter"><input type="checkbox" checked={pending} onChange={toggle}/> Pending only</label>
      <label className="search"><Search size={16}/><input aria-label="Search page" placeholder="Search this page" value={query} onChange={e=>set(e.target.value)}/></label></div>}
    </div>
    <Table titles={['Transfer','Payment ID','Created','Status','Amount','']} rows={filtered.slice(0,compact?6:100).map(p=>[
      <div className="route"><span className={'avatar v'+(p.payee%5)}>{name(p.payee).slice(0,1)}</span>
      <div><b>{name(p.payee)}</b><small>From {name(p.payer)}</small></div></div>,
      <Ref value={p.id}/>,date(p.created),state(p.state),<b>{money(p.amount)}</b>,
      <button className="detail" aria-label={'Review '+p.id} onClick={()=>open('Payment details',p)}>{p.state==='PENDING'?'Review':''}<ChevronRight size={17}/></button>
    ])} empty={query?'No matches on this page':'No payments yet. Fund a wallet to get started.'}/>
  </section>
}
export function Wallets({data,open}) {
  return <div className="wallets">{data.accounts.map(a=><section key={a.id}>
    <h2><span className="tile"><Wallet/></span> {a.name}</h2>
    <small>Available</small><strong>{money(a.available)}</strong>
    <p>Reserved <b>{money(a.reserved)}</b></p>
    <p>Balance <b>{money(a.balance)}</b></p>
    <button className="secondary" onClick={()=>open('Add funds',a)}><ArrowDownLeft size={16}/> Add funds</button>
  </section>)}</div>
}
export function Reconciliation({request,reports,execute,busy,open}) {
  const [day,setDay]=useState(dayOf(now()))
  const download=()=>execute(async()=>{
    const csv=await request('reconciliation/export?day='+day)
    const a=document.createElement('a')
    a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}))
    a.download='ledger-'+day+'.csv'
    a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),5000)
  })
  return <>
    <section className="upload"><h2>Compare a settlement file</h2>
      <p>Choose the UTC posting date. Upload a CSV with the columns <code>payment_id,amount</code> (INR). Limit 1 MiB.</p>
      <form className="controls" onSubmit={e=>{
        e.preventDefault()
        const file=e.target.file.files[0]
        execute(async()=>{
          if(file.size>1048576 || !file.size) throw Error('Select a non-empty CSV up to 1 MiB.')
          open('Settlement report',await request('reconciliation?day='+day,await file.text()))
        })
      }}>
        <input type="date" aria-label="Settlement date" value={day} onChange={e=>setDay(e.target.value)} required/>
        <input type="file" name="file" aria-label="CSV file" required accept=".csv,text/csv"/>
        <button className="primary" disabled={busy}>Run comparison</button>
        <button type="button" disabled={busy||!day} onClick={download}>Export ledger CSV</button>
      </form>
    </section>
    <section className="panel"><div className="panelHead"><h2>Report history</h2></div>
      <Table titles={['Posting day','Imported','Rows','Matched','Issues','']} rows={reports.map(r=>[
        r.day,date(r.created),r.imported,r.matched,r.issues,
        <button onClick={()=>execute(async()=>open('Settlement report',await request('reconciliation/'+r.id)))}>View report</button>
      ])} empty="No files compared yet"/>
    </section>
  </>
}
