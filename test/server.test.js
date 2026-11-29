'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')

let upstreamCalls = 0
const mock = http.createServer((req,res)=>{
  upstreamCalls++;
  const [, , , endpoint ,arg]= req.url.split('/')
  const json = (status,body) => {res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(body))}
  if (endpoint === 'codes') return json(200, {result: 'success',supported_codes:[['USD','United States Dollar'],['RWF','Rwandan Franc']]});
  if (arg === 'ZZZ') return json(400,{result:'error','error-type':'unsupported-code'})
  if (arg === 'BAD') {res.writeHead(500); return res.end('boom')}
  json(200,{result:'success',base_code:arg,time_last_update_utc:'Tue 24 Nov 2026 00:00:01 +0000',conversion_rates:{USD:1,RWF:1450}})
})

let base,server;
test.before(async()=>{
  await new Promise((r)=>mock.listen(0,'127.0.0.1',r))
  process.env.EXCHANGE_API_KEY='test-key';
  process.env.SERVER_NAME='test-node';
  process.env.EXCHANGE_API_BASE = `http://127.0.0.1:${mock.address().port}/v6`;
  ({server}= require('../server.js'))
  await new Promise ((r)=>server.listen(0,'127.0.0.1',r))
  base = `http://127.0.0.1:${server.address().port}`
})

test.after(()=>{server.close();mock.close()})
const get = async (p,opts) => {const r = await fetch (base+p,opts); return {r,text:await r.text()}}
test ('health reports which server answer',async()=>{
  const {r , text} = await get ('/api/health')
  assert.equal(r.status,200)
  assert.equal(JSON.parse(text).servedBy,'test-node')
  assert.equal(r.headers.get('x-served-by'),'test-node')
})
test('rates are returned and cached',async()=>{
  const before=upstreamCalls
  const a = JSON.parse((await get('/api/rates?base=usd')).text)
  await get('/api/rates?base=USD')
  assert.equal(a.base,'USD')
  assert.equal(a.rates.RWF,1450)
  assert.equal(upstreamCalls-before,1,'second request should come from cache')
})
test('codes endpoints maps names',async ()=>{
  const body = JSON.parse((await get('/api/codes')).text)
  assert.deepEqual(body.codes[1],{code:'RWF',name:'Rwandan Franc'})
})
test('Invalid input is rejected with 400',async ()=>{
  assert.equal((await get('/api/rates?base=12')).r.status,400);
  assert.equal((await get('/api/rates?base=ZZZ')).r.status,400)
})

test('provider outage with a clean 502',async ()=>{
  const {r,text}=await get ('/api/rates?base=BAD')
  assert.equal(r.status,502)
  assert.match(JSON.parse(text).error,/provider/i)
})

test('static files , traversal and methods', async ()=>{
assert.equal((await get('/')).r.status,200)
assert.notEqual((await get('/..%2f..%2fetc/passwd')).r.status,200)
assert.equal((await get('/api/health',{method:'POST'})).r.status,405)
})