import React from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowUpRight, Github, Unplug, Layers, BookOpen, ArrowDownLeft } from 'lucide-react'
import '@fontsource-variable/dm-sans'
import './style.css'

const repository = 'https://github.com/AR-Ballava/LedgerFlow'

function Preview() {
  return (
    <figure>
      <figcaption><BookOpen /> Journal entry <small>Sample data</small></figcaption>
      <div className="payment"><ArrowDownLeft /> Payment received <code>#TX-1042</code></div>
      <table>
        <thead><tr><th>Account</th><th>Debit</th><th>Credit</th></tr></thead>
        <tbody>
          <tr><td>Cash</td><td>₹2,500.00</td><td>—</td></tr>
          <tr><td>Merchant payable</td><td>—</td><td>₹2,500.00</td></tr>
        </tbody>
        <tfoot><tr><th>Total</th><td>₹2,500.00</td><td>₹2,500.00</td></tr></tfoot>
      </table>
    </figure>
  )
}

function App() {
  return (
    <>
      <header>
        <strong><Layers /> LedgerFlow</strong>
        <a href={repository}><Github size={18} /> GitHub <ArrowUpRight size={16} /></a>
      </header>
      <main>
        <section>
          <div className="status">Coming soon</div>
          <h1>Payment ledger<br /><em>& reconciliation.</em></h1>
          <p>A sandbox for recording double-entry payments and checking settlement files for missing, duplicate or mismatched transactions.</p>
          <aside><Unplug size={17} /> Backend connection pending</aside>
        </section>
        <Preview />
      </main>
      <footer>Built by Ballava Tandi <span>Java 21 &nbsp; / &nbsp; Spring Boot &nbsp; / &nbsp; React</span></footer>
    </>
  )
}

createRoot(document.getElementById('root')).render(<App />)
