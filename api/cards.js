const {randomInt,timingSafeEqual}=require('node:crypto')
// Single Redis hash. All round transitions and submissions are atomic.
const mutate=`
local k=KEYS[1]
local a,t,n,msg=ARGV[1],ARGV[2],tonumber(ARGV[3]),ARGV[4]
local function read(field,default) return redis.call('HGET',k,field) or default end
local round=read('round','1')
local phase=read('phase','write')
if round~=ARGV[5] then return 0 end
if a=='send' and phase=='write' then
  local prev=tonumber(read('n:'..t,'0'))
  if prev+1~=n then return 0 end
  local count=tonumber(read('count','0'))+1
  local people=tonumber(read('people','0'))
  if prev==0 then people=people+1 end
  redis.call('HSET',k,'n:'..t,n,'count',count,'people',people,'c:'..count,t..msg)
elseif a=='open' and phase=='write' and tonumber(read('people','0'))>=2 then
  redis.call('HSET',k,'phase','open')
elseif a=='draw' and phase=='open' then
  for i=6,#ARGV,2 do redis.call('HSET',k,'g:'..ARGV[i],ARGV[i+1]) end
  redis.call('HSET',k,'phase','done')
elseif a=='next' and phase=='done' then
  redis.call('DEL',k)
  redis.call('HSET',k,'round',tonumber(round)+1,'phase','write')
else return 0 end
return 1`
function distribute(rows){
 const box=new Map()
 for(const row of rows){
  const sender=row.slice(0,36)
  if(!box.has(sender))box.set(sender,[])
  box.get(sender).push(row.slice(36))
 }
 const ids=[...box.keys()],n=ids.length
 if(n<2)throw Error('incomplete')
 for(let i=n-1;i>0;i--){const j=randomInt(i+1);[ids[i],ids[j]]=[ids[j],ids[i]]}
 const out=new Map(ids.map(id=>[id,[]]))
 ids.forEach((id,i)=>box.get(id).forEach((body,j)=>{
  const offset=j===0?1:randomInt(1,n)
  out.get(ids[(i+offset)%n]).push(body)
 }))
 return [...out].flatMap(([id,msgs])=>[id,JSON.stringify(msgs)])
}
module.exports=async function handler(req,res){
 res.setHeader('Cache-Control','private, no-store')
 const fail=status=>res.status(status).json({error:status})
 if(req.method!=='POST')return fail(405)
 if(!req.headers['content-type']?.startsWith('application/json'))return fail(415)
 if(req.headers['sec-fetch-site']==='cross-site')return fail(403)
 const {ticket:t,action:a,body,round,num}=req.body||{}
 if(typeof t!=='string'||!/^[-a-f0-9]{36}$/.test(t)||!['read','send','open','draw','next'].includes(a))return fail(400)
 if(a!=='read'&&!Number.isSafeInteger(round))return fail(400)
 if(a==='send'&&(!Number.isSafeInteger(num)||num<1||typeof body!=='string'||body.length>300||!body.trim()))return fail(400)
 const env=process.env,url=env.UPSTASH_REDIS_REST_URL||env.KV_REST_API_URL,token=env.UPSTASH_REDIS_REST_TOKEN||env.KV_REST_API_TOKEN
 if(!url||!token||!env.GIFT_HOST||env.GIFT_HOST.length<8)return fail(503)
 const supplied=Buffer.from(req.headers['x-host']||''),key=Buffer.from(env.GIFT_HOST)
 const host=supplied.length===key.length&&timingSafeEqual(supplied,key)
 if(!host&&!['read','send'].includes(a))return fail(403)
 const k='heartgift:2026:'+(env.VERCEL_ENV||'local')+':'+(env.GIFT_ROOM||'main')
 async function redis(...cmd){
  const r=await fetch(url,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(cmd),signal:AbortSignal.timeout(5000)})
  if(!r.ok)throw Error('storage')
  const data=await r.json()
  if(data.error||!('result' in data))throw Error('storage')
  return data.result
 }
 async function snapshot(){
  const [r,p,c,m,n,g]=await redis('HMGET',k,'round','phase','count','people','n:'+t,'g:'+t)
  const gifts=g?JSON.parse(g):[]
  return {round:Number(r||1),phase:p||'write',count:Number(c),people:Number(m),sent:Number(n),joined:!!n,gifts,gift:gifts[0]||null,host,messages:[]}
 }
 async function rows(s){
  const [r,p,...all]=await redis('HMGET',k,'round','phase',...Array.from({length:s.count},(_,i)=>'c:'+(i+1)))
  if(Number(r||1)!==s.round||p!=='open'||all.some(x=>!x))return null
  return all
 }
 try{
  if(a!=='read'){
   let extra=[]
   if(a==='draw'){
    const s=await snapshot()
    if(s.phase!=='open'||s.round!==round)return fail(409)
    const all=await rows(s)
    if(!all)return fail(409)
    extra=distribute(all)
   }
   if(!await redis('EVAL',mutate,1,k,a,t,String(num||0),a==='send'?body.trim():'',String(round),...extra))return fail(409)
  }
  const s=await snapshot()
  if(host&&s.phase==='open'){
   const all=await rows(s)
   if(!all)return fail(409)
   s.messages=all.map(x=>x.slice(36))
  }
  return res.status(200).json(s)
 }catch{return fail(503)}
}
