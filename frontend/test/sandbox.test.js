import {test} from 'node:test'
import assert from 'node:assert/strict'
import { sandbox,dayOf,now,cents } from '../src/sandbox.js'

test('demo reservations, settlement and reconciliation agree to the paise',async()=>{
  const call=sandbox()
  const before=await call('overview')
  const p=await call('payments',{payer:2,payee:3,amount:'10.01'})
  const held=await call('overview')
  assert.equal(cents(before.accounts[0].available)-cents(held.accounts[0].available),1001n)
  await call('payments/'+p.id+'/simulate',{outcome:'SETTLED'})
  const after=await call('overview')
  assert.equal(cents(after.accounts[1].balance)-cents(before.accounts[1].balance),1001n)
  const q='?day='+dayOf(now())
  const csv=await call('reconciliation/export'+q)
  assert.equal((await call('reconciliation'+q,csv)).issues.length,0)
  assert.equal((await call('reconciliation'+q,csv+p.id+',10.01')).issues[0].type,'DUPLICATE')
})

test('demo rejects overspending and excess precision',async()=>{
  const call=sandbox()
  for(const amount of ['0','1000000','1.234','-1']) {
    await assert.rejects(call('payments',{payer:2,payee:3,amount}))
  }
})
