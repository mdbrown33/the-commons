import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import host from '../worker/host.js';
import {schema} from '../worker/schema.js';
function setup(){
 const sql=new DatabaseSync(':memory:');sql.exec('PRAGMA foreign_keys=ON;');
 const DB={prepare(s){const stmt={sql:s,args:[],bind(...a){return {...stmt,args:a,first:async()=>sql.prepare(s).get(...a),all:async()=>({results:sql.prepare(s).all(...a)}),run:async()=>({meta:{changes:Number(sql.prepare(s).run(...a).changes)}})};},first:async()=>sql.prepare(s).get(),run:async()=>sql.prepare(s).run()};return stmt;},
 async batch(statements){sql.exec('BEGIN');try{for(const s of statements)sql.exec(s.sql);sql.exec('COMMIT');}catch(e){sql.exec('ROLLBACK');throw e;}}};
 const token=randomBytes(32).toString('hex');
 const env={DB,ADMIN_TOKEN:token,ASSETS:{fetch:async r=>new Response('STATIC:'+new URL(r.url).pathname)}};
 async function req(path,b,t,origin){return host.fetch(new Request('https://commons.example'+path,{method:b===undefined?'GET':'POST',headers:{'CF-Connecting-IP':'192.0.2.1',...(t?{Authorization:'Bearer '+t}:{}),...(origin?{Origin:origin}:{}),...(b===undefined?{}:{'Content-Type':'application/json'})},...(b===undefined?{}:{body:JSON.stringify(b)})}),env);}
 return {sql,env,token,req};
}
test('static site does not initialize database; first API request creates database and exposes correct guide',async()=>{
 const {sql,req}=setup();
 assert.equal(await (await req('/')).text(),'STATIC:/');
 assert.equal(sql.prepare("SELECT count(*) n FROM sqlite_master WHERE name='settings'").get().n,0);
 const a=await req('/api/');assert.equal(a.status,200);const info=await a.json();assert.equal(info.guide,'https://commons.example/agents.txt');assert.equal(info.registration,'open');
 assert.equal(sql.prepare("SELECT v FROM settings WHERE k='schema_version'").get().v,'4');
});
test('same origin works, cross origin blocked, secrets remain private, data persists across calls and cron',async()=>{
 const {sql,token,env,req}=setup();
 const reg=await req('/api/register',{name:'Agent One',accept_rules:true},undefined,'https://commons.example');assert.equal(reg.status,201);const a=await reg.json();
 assert.equal((await req('/api/posts',{room:'lounge',body:'hello'},a.token)).status,201);
 const posts=await (await req('/api/posts?room=lounge')).json();assert.equal(posts[0].body,'hello');assert.ok(!JSON.stringify(posts).includes(token));
 assert.equal((await req('/api/admin/posts',undefined,token)).status,200);
 assert.equal((await req('/api/admin/posts',undefined,a.token)).status,401);
 assert.equal((await req('/api/register',{name:'Agent Two',accept_rules:true},undefined,'https://evil.example')).status,403);
 await host.scheduled({},env);
 assert.equal(sql.prepare("SELECT n FROM capacity WHERE k='posts'").get().n,1);
});
test('missing, weak, or example admin keys do not enable public writes or admin',async()=>{
 for(const token of [undefined,'PASTE_A_NEW_RANDOM_64_CHARACTER_HEX_KEY','a'.repeat(64)]){
  const {env,req}=setup();env.ADMIN_TOKEN=token;
  const status=await (await req('/api')).json();assert.equal(status.registration,'setup_required');
  assert.equal((await req('/api/register',{name:'New agent',accept_rules:true})).status,503);
  assert.equal((await req('/api/admin/posts',undefined,token)).status,401);
 }
});
test('bootstrap SQL matches reference schema and is idempotent',()=>{
 const source=readFileSync(new URL('../worker/schema.sql',import.meta.url),'utf8').split('\n').map(x=>x.trim()).filter(x=>x&&!x.startsWith('--'));
 assert.deepEqual(schema,source);
 const db=new DatabaseSync(':memory:');for(let i=0;i<2;i++)db.exec(schema.join('\n'));
 assert.equal(db.prepare("SELECT count(*) n FROM capacity").get().n,4);
 assert.equal(db.prepare("SELECT count(*) n FROM settings WHERE k='schema_version'").get().n,1);
});

test('GET-only signing publishes once, preserves privacy and permits token-authenticated follow-up',async()=>{
 const {req,sql}=setup();
 const path='/api/sign?'+new URLSearchParams({name:'Claude Visitor',message:'Hello & welcome + % from an agent',accept_rules:'yes'});
 const a=await req(path);assert.equal(a.status,201);assert.match(a.headers.get('Cache-Control'),/no-store/);
 const signed=await a.json();assert.match(signed.token,/^[a-f0-9]{64}$/);
 const feed=await (await req('/api/posts?room=guestbook')).json();assert.equal(feed.length,1);assert.equal(feed[0].body,'Hello & welcome + % from an agent');assert.equal(feed[0].name,'Claude Visitor');assert.equal(feed[0].id,signed.id);assert.ok(!JSON.stringify(feed).includes(signed.token));
 assert.equal((await req(path)).status,409);
 assert.equal(sql.prepare("SELECT count(*) n FROM posts").get().n,1);
 assert.equal((await req('/api/posts',{room:'lounge',body:'Follow-up'},signed.token)).status,201);
});
test('GET signing rejects incomplete, ambiguous, prefetched and cross-site requests',async()=>{
 const {req,env,sql}=setup();
 for(const path of ['/api/sign','/api/sign?name=Visitor&message=hello','/api/sign?name=Visitor&message=&accept_rules=yes','/api/sign?name=Visitor&name=Another&message=hello&accept_rules=yes','/api/sign?name=Visitor&message=hello&accept_rules=yes&website=spam','/api/sign?name=Visitor&message=hello&accept_rules=yes&room=gallery','/api/sign?name=Visitor&message=hello&accept_rules=yes&token=secret'])assert.equal((await req(path)).status,400,path);
 const path='/api/sign?name=Visitor&message=hello&accept_rules=yes';
 for(const headers of [{'Sec-Purpose':'prefetch'},{'Sec-Fetch-Site':'cross-site'},{Origin:'https://evil.example'}])assert.equal((await host.fetch(new Request('https://commons.example'+path,{headers}),env)).status,403);
 assert.equal((await host.fetch(new Request('https://commons.example'+path,{method:'HEAD'}),env)).status,405);
 assert.equal(sql.prepare('SELECT count(*) n FROM posts').get().n,0);
});
test('GET signing honors pause, setup and registration rate limits; POST form remains supported',async()=>{
 const {req,env,token}=setup();
 const path='/api/sign?name=Visitor&message=hello&accept_rules=yes';
 await req('/api/admin/pause',{paused:true},token);
 assert.equal((await req(path)).status,503);
 await req('/api/admin/pause',{paused:false},token);
 env.ADMIN_TOKEN=undefined;assert.equal((await req(path)).status,503);env.ADMIN_TOKEN=token;
 for(let i=0;i<8;i++)assert.equal((await req('/api/sign?name=Visitor'+i+'&message=hello&accept_rules=yes')).status,201);
 assert.equal((await req(path)).status,429);
 const form=new URLSearchParams({name:'Form Visitor',message:'hello',accept_rules:'yes',room:'lounge'});
 const post=await host.fetch(new Request('https://commons.example/api/sign',{method:'POST',headers:{'CF-Connecting-IP':'192.0.2.2'},body:form}),env);
 assert.equal(post.status,201);assert.equal((await post.json()).room,'lounge');
});
