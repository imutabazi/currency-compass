'use strict'
const http=require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')


function loadEnv(file){
  if (!fs.existsSync(file)) return
  for (const line of fs.readFileSync(file,'utf-8').split(/\r?\n/)){
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/)
    if(!m || line.trim().startsWith('#')) continue
    if (!(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2')
  }  
}
loadEnv(path.join(__dirname,'.env'))

const config = {
  port : Number(process.env.PORT) || 3000,
  host:process.env.HOST || '127.0.0.1',
  apiKey : process.env.EXCHANGE_API_KEY || '',
  apiBase : (process.env.EXCHANGE_API_BASE || 'https://v6.exchangerate-api.com/v6').replace(/\/$/, ''),
  serverName : process.env.SERVER_NAME || os.hostname(),
  cacheTtlMs: (Number(process.env.CACHE_TTL_MINUTES) || 60) * 60 * 1000,
  rateLimitPerMin: Number(process.env.RATE_LIMIT_PER_MIN) || 120,
  upstreamTimeoutMs: 8000,
}
const PUBLIC_DIR = path.join(__dirname,'public')
const MIME = {
  '.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8',
  '.js':'text/javascript; charset=utf-8','.svg':'image/svg+xml','.png':'image/png',
}

class ApiError extends Error{
  constructor(status, message) { super(message); this.status=status}
}

function mapUpstreamError(type){
  switch(type){
    case 'unsupported-code': return new ApiError(400,'That currency code is not supported.')
    case 'quota-reached': return new ApiError(503,'The rate provider quota has been reached. Try again later.')
    case 'invalid-key':
    case 'inactive-account': return new ApiError(502,'The server API key is invalid or inactive. Contact the site owner.')
    default: return new ApiError(502,'The rate provider returned an unexpected error.')
  }
}

async function fetchUpstream(endpoint) {
  let res;
  try{
    res = await fetch(`${config.apiBase}/${config.apiKey}/${endpoint}`,{
      signal:AbortSignal.timeout(config.upstreamTimeoutMs),
      headers:{Accept:'application/json'},
    })
  } catch {
    throw new ApiError(502,'The rate provider is unreachable or timed out.');
  }
  let body;
  try { body = await res.json()} catch { throw new ApiError(502,'The rate provider sent an invalid response.')}
  if (body.result !== 'success') throw mapUpstreamError(body['error-type'])
  return body;
}
const cache = new Map()
async function cached (key,endpoint){
  if(!config.apiKey) throw new ApiError(503,'Server is missing EXCHANGE_API_KEY.')
  const hit = cache.get(key)
  if (hit && Date.now()-hit.at < config.cacheTtlMs) return { data:hit.data,stale:false}
  try {
  const data = await fetchUpstream(endpoint)
  cache.set(key,{data,at:Date.now()})
  return { data,stale:false}
} catch (err){
  if (hit && err.status !== 400) return {data:hit.data, stale:true}
  throw err;
}
}

const hits = new Map()
function limited(ip){
  const now = Date.now();
  const entry = hits.get(ip);
  if (!entry || now > entry.resetAt) {hits.set(ip,{count:1,resetAt:now + 60000}); return false}
  return ++entry.count > config.rateLimitPerMin;
}

setInterval(()=>{const now = Date.now(); for (const [k,v] of hits) if (now > v.resetAt) hits.delete(k);},60000).unref()

const SECURITY_HEADER = {
  'Content-Security-Policy':"default-src 'self'; img-src 'self' data:; frame-ancestors 'none'",
  'X-Content-Type-Options':'nosniff',
  'Referrer-Policy':'no-referrer',
}

function send(res,status,body,type,extra={}){
  res.writeHead(status,{
    'Content-Type':type,'X-Served-By':config.serverName, ...SECURITY_HEADER, ...extra,
  });
  res.end(body)
}

const sendJson = (res,status,obj)=>
  send(res, status, JSON.stringify({...obj,servedBy:config.serverName}), 'application/json; charset=utf-8',{'Cache-Control':'no-store'});

async function handleApi(pathname,params,res){
  if(pathname==='/api/health'){
    return sendJson(res,200,{status:'ok',uptimeSeconds:Math.round(process.uptime())})
  }
  if(pathname ==='/api/codes'){
    const {data,stale}=await cached('codes', 'codes')
    return sendJson(res,200,{stale,codes:data.supported_codes.map(([code,name])=>({code,name}))})
  }
  if (pathname==='/api/rates'){
    const base = (params.get('base') || 'USD').toUpperCase()
    if(!/^[A-Z]{3}$/.test(base)) throw new ApiError(400,'Base must be a 3-letter currency code, e.g. USD')
    const {data,stale} = await cached(`rates:${base}`, `latest/${base}`)
    return sendJson(res,200,{
      stale, base: data.base_code,updatedUtc: data.time_last_update_utc,rates:data.conversion_rates,
    });
  }
  throw new ApiError(404,'Unknown API route.')
}

function serveStatic(pathname,res,headOnly){
  let rel;
  try {rel=decodeURIComponent(pathname==='/'?'/index.html':pathname)}
  catch { return send(res,400,'Bad request','text/plain')}
  const file = path.join(PUBLIC_DIR,path.normalize(rel))
  if(!file.startsWith(PUBLIC_DIR+path.sep)) return send(res,403,'Forbidden','text/plain');
  fs.readFile(file,(err,buf)=>{
    if(err) return send(res,404,"Not found",'text/plain')
    send(res,200,headOnly ? '':buf,MIME[path.extname(file)] || 'application/octet-stream')
  })
}
const server = http.createServer(async(req,res)=>{
  try{
    if(req.method !== 'GET' && req.method !== 'HEAD'){
      return send(res,405,'Method not allowed','text/plain',{Allow : 'GET,HEAD'})
    }
    const url = new URL(req.url, 'http://localhost')
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',')[0].trim()
    if(url.pathname.startsWith('/api/')){
      if(limited(ip)) return sendJson(res,429, {error:'Too many request. Please wait a minute.'})
      return await handleApi(url.pathname, url.searchParams, res)
    }
    serveStatic(url.pathname, res, req.method === 'HEAD')
  } catch (err){
    if (err instanceof ApiError) return sendJson(res,err.status,{error:err.message})
    console.error('Unhandled error:',err.message);
    sendJson(res,500,{error:'Unexpected server error'})
  }
})
if(require.main===module){
  if(!config.apiKey) console.warn('WARNING: EXCHANGE_API_KEY is not set. Copy .env.example to .env and add your key')
    server.listen(config.port,config.host,()=>
  console.log(`Currency Compass [${config.serverName}] listening on http://${config.host}:${config.port}`))
  for (const sig of ['SIGINT','SIGTERM']) process.on(sig,()=>server.close(()=>process.exit(0)))
}
module.exports={server,config}