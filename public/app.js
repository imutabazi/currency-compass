'use strict'
const $ =(id)=>document.getElementById(id)
const els ={
  amount : $('amount'),from: $('from'),to: $('to'), swap: $('swap'),
  fromLine: $('from-line'), result:$('result'),rateLine : $('rate-line'),
  banner : $('banner'),bannerText: $('banner-text'),retry:$('retry'),
  search: $('search'),filter:$('filter'),refresh:$('refresh'),
  rows:$('rows'), count:$('count') ,baseLabel:$('base-label'),
  updated:$('updated'),servedBy:$('served-by'),
}

const state ={
  codes:[],names:{},base:'USD',rates:{},updated:'',
  sort:{key:'code',dir:'asc'}, favs:loadFavs()
};

function loadFavs(){
  try{
    return new Set(JSON.parse(localStorage.getItem('cc:favs') || '[]')) 
  } catch {
    return new Set()
  }
}

function saveFavs(){
  try{
    localStorage.setItem('cc:favs', JSON.stringify([...state.favs]))
  } catch {

  }
}

const fmtBig = new Intl.NumberFormat(undefined,{maximumFractionDigits:2})
const fmtSmall = new Intl.NumberFormat(undefined,{maximumSignificantDigits:4})
const fmtRate = new Intl.NumberFormat(undefined,{maximumSignificantDigits:6})
const money = (n) => (n >= 1 ? fmtBig: fmtSmall).format(n)

async function api(path){
  let res;
  try{
    res = await fetch(path,{cache:'no-store',signal:AbortSignal.timeout(12000)})
  } catch{
    throw new Error('Cannot reach the server. Check your connection and try again')
  }
  let data = null;
  try {
    data = await res.json()
  } catch {

  }
  if (!res.ok) throw new Error ((data && data.error) || `The server returned an error (${res.status})`)
  if(!data) throw new Error ('The server sent a response that could not be read.')
  if (data.servedBy) els.servedBy.textContent = `Served by ${data.servedBy}`
  return data
}

function showBanner(message,kind = 'error'){
  els.banner.hidden = !message
  els.banner.classList.toggle('warn',kind==='warn')
  els.bannerText.textContent = message || ''
}

function fillSelects(){
  for (const select of [els.from , els.to]){
    select.replaceChildren(...state.codes.map(({code,name})=>{
      const o = document.createElement('option')
      o.value=code
      o.textContent = name === code? code: `${code} - ${name}`
      return o
    }))
    select.disabled = false 
  }
  els.from.value = state.base
  els.to.value = state.codes.some((c)=>c.code === 'RWF') ? 'RWF':'EUR'
}

async function loadCodes(rates){
  try{
    const data = await api('/api/codes')
    state.codes = data.codes
  } catch {
    state.codes = Object.keys(rates).map((code)=>({code,name:code}))
  }
  state.names = Object.fromEntries(state.codes.map((c)=>[c.code , c.name]))
  fillSelects()
}

async function load(base = state.base){
  els.refresh.disabled = true ;
  els.refresh.textContent= 'Refreshing...'
  try{
    const data = await api(`/api/rates?base=${encodeURIComponent(base)}`)
    if (!data.rates || typeof data.rates !== 'object') throw new Error('Rate data was missing from the response.')
    state.base = data.base
    state.rates = data.rates
    state.updated = data.updatedUtc || ''
    if(!state.codes.length) await loadCodes(data.rates);
    els.from.value=state.base;
    showBanner(data.stale ? 'The rate provider is unavailable , so these are the last saved rates.':'','warn')
  } catch(err){
    showBanner(err.message)
    if(state.codes.length) els.from.value = state.base
    if(!Object.keys(state.rates).length) els.fromLine.textContent = 'Rates are not available yet'
  } finally{
    els.refresh.disabled = false
    els.refresh.textContent ='Refresh rates'
    render()
  }
}

function amountValue(){
  const n = Number(els.amount.value)
  return els.amount.value.trim() !== '' && Number.isFinite(n) && n >= 0 ? n: NaN
}

function renderConverter (){
  const to = els.to.value, rate = state.rates [to], amount = amountValue()
  if(!rate) return;
  if ( Number.isNaN(amount)){
    els.fromLine.textContent = 'Enter an amount of 0 or more'
    els.result.textContent = '-'
  } else {
    els.fromLine.textContent = `${fmtBig.format(amount)} ${state.base} equals`
    els.result.textContent = `${money(amount * rate)} ${to}`
  }
  els.rateLine.textContent = `1 ${state.base} = ${fmtRate.format(rate)} ${to}, and 1 ${to} = ${fmtRate.format(1/rate)} ${state.base}`
}

function visibleRows(){
  const q = els.search.value.trim().toLowerCase()
  const mode = els.filter.value;
  const {key,dir} = state.sort
  const rows = state.codes
  .filter((c)=>c.code in state.rates)
  .filter((c)=> !q || c.code.toLowerCase().includes(q) || c.name.toLowerCase().includes(q))
  .filter((c)=>{
    const r = state.rates[c.code]
    return mode === 'all' || (mode === 'favs' && state.favs.has(c.code))
    || (mode === 'stronger' && r <1) || (mode === 'weaker' && r > 1)
  })
  rows.sort((a,b)=>{
    const cmp = key === 'rate' ? state.rates[a.code] - state.rates[b.code] : a[key].localeCompare(b[key])
    return dir === 'asc' ? cmp : -cmp
  })
  return rows
}

function renderTable(){
  const amount =amountValue()
  const rows = visibleRows()
  const frag = document.createDocumentFragment()
  for (const {code,name} of rows){
    const tr = document.createElement('tr')
    const favTd = document.createElement('td')
    const star = document.createElement('button')
    star.type = 'button'
    star.className ='fav'
    star.dataset.code = code
    const on = state.favs.has(code)
    star.setAttribute('aria-pressed', String(on))
    star.setAttribute('aria-label', `Favorite ${code}`)
    star.textContent = on ? '\u2605' : '\u2606'
    favTd.append(star)
    const cells = [
      [code,'code'],[name,''],
      [fmtRate.format(state.rates[code]),'num'],
      [Number.isNaN(amount) ? '-' : money(amount * state.rates[code]),'num'],
    ].map(([text,cls])=>{
      const td = document.createElement('td')
      td.textContent = text
      if(cls) td.className = cls
      return td
    })
    tr.append(favTd,...cells)
    frag.append(tr)
  }
  if(!rows.length){
    const tr = document.createElement('tr')
    const td = document.createElement('td')
    td.colSpan=5
    td.className = 'empty'
    td.textContent = Object.keys(state.rates).length
      ?'No currencies match. Clear the search or pick a different filter.'
      : 'No rates loaded yet. Use "Refresh rates" to try again'
    tr.append(td)
    frag.append(tr)
  }
  els.rows.replaceChildren(frag)
  els.count.textContent = Object.keys(state.rates).length ? `Showing ${rows.length} of ${Object.keys(state.rates).length} currencies` : '';
}

function render(){
  els.baseLabel.textContent = state.base
  document.querySelectorAll('.base-unit').forEach((n)=>{n.textContent = state.base})
  if(state.updated){
    const d = new Date(state.updated);
    els.updated.textContent = `Rates last updated ${Number.isNaN(d.getTime()) ? state.updated : d.toLocaleString()}`
  }
  renderConverter()
  renderTable()
}

els.amount.addEventListener('input', render)
els.to.addEventListener('change', render)
els.from.addEventListener('change', ()=>load(els.from.value))
els.swap.addEventListener('click', ()=>{
  const [f,t] = [els.from.value,els.to.value]
  if(!f || f ===t) return
  els.to.value = f
  load(t)
})
els.search.addEventListener('input', renderTable)
els.filter.addEventListener('change', renderTable)
els.refresh.addEventListener('click', ()=> load())
els.retry.addEventListener('click', ()=>load())
els.rows.addEventListener('click', (e)=>{
  const btn = e.target.closest('.fav')
  if(!btn) return 
  const code = btn.dataset.code;
  state.favs.has(code) ? state.favs.delete(code) : state.favs.add(code)
  saveFavs()
  renderTable()
})
document.querySelectorAll('th[data-sort]').forEach((th)=>{
  th.querySelector('button').addEventListener('click', ()=>{
    const key = th.dataset.sort
    state.sort = {key,dir:state.sort.key === key && state.sort.dir === 'asc' ? 'desc' : 'asc'}
    document.querySelectorAll('th[data-sort]').forEach((h)=>h.removeAttribute('aria-sort'))
    th.setAttribute('aria-sort', state.sort.dir === 'asc' ? 'ascending' : 'descending')
    renderTable()
  })
})
load()