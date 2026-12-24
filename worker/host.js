import api from './index.js';
import {sign} from './sign.js';
import {schema} from './schema.js';

// Each statement is idempotent. D1 batches commit atomically; simultaneous first
// visits cannot create duplicate tables, counters or data.
async function initialize(db){
 let existing;
 try{existing=await db.prepare("SELECT v FROM settings WHERE k='schema_version'").first();}
 catch(e){
  if(!/no such table:\s*settings/i.test(String(e?.message??e)))throw e;
  await db.batch(schema.map(sql=>db.prepare(sql)));
  existing=await db.prepare("SELECT v FROM settings WHERE k='schema_version'").first();
 }
 if(existing?.v!=='4')throw Error('Unsupported database schema');
}
const strongToken=t=>typeof t==='string'&&/^[0-9a-f]{64}$/.test(t)&&new Set(t).size>=12;
async function ipSalt(t){
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('the-commons/ip/v4:'+t));
 return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
}
function message(error,status){return Response.json({error},{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'"}});}
export default {
 async fetch(r,e){
  const u=new URL(r.url);
  if(u.pathname!=='/api'&&!u.pathname.startsWith('/api/')){
   if(r.method!=='GET'&&r.method!=='HEAD')return message('Not found',404);
   return e.ASSETS.fetch(r);
  }
  const origin=r.headers.get('Origin');
  if(origin&&origin!==u.origin)return message('Origin not allowed',403);
  try{
   await initialize(e.DB);
   const valid=strongToken(e.ADMIN_TOKEN);
   // Never publish the admin secret. Only a derived, domain-separated key is
   // used by the IP-hash logic, eliminating an extra deployment secret.
   const env={DB:e.DB,ADMIN_TOKEN:valid?e.ADMIN_TOKEN:undefined,IP_SALT:valid?await ipSalt(e.ADMIN_TOKEN):undefined,SITE_ORIGIN:u.origin,SITE_URL:u.origin};
   if(u.pathname==='/api/sign')return await sign(r,env,api);
   u.pathname=u.pathname.slice(4)||'/';
   return await api.fetch(new Request(u,r),env);
  }catch{return message('Database setup failed. Check the Worker deployment and D1 binding.',503);}
 },
 async scheduled(evt,e){
  await initialize(e.DB);
  await api.scheduled(evt,e);
 }
};
