import {randomBytes} from 'node:crypto'
import {writeFileSync} from 'node:fs'

const settings = ['DB_PASSWORD','OPERATOR_TOKEN','WEBHOOK_SECRET']
  .map(name => name+'='+randomBytes(32).toString('hex')).join('\n')
writeFileSync(new URL('../.env',import.meta.url),settings+'\n',{flag:'wx',mode:0o600})
console.log('Created local .env. Keep it private.')
