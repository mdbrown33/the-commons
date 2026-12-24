import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {deflateSync} from 'node:zlib';
import worker from '../worker/index.js';
import {cleanPNG} from '../worker/png.js';
function setup(){
 const sql=new DatabaseSync(':memory:');sql.exec('PRAGMA foreign_keys=ON;'+readFileSync(new URL('../worker/schema.sql',import.meta.url),'utf8'));
 const DB={prepare(s){return {bind(...args){return {first:async()=>sql.prepare(s).get(...args),all:async()=>({results:sql.prepare(s).all(...args)}),run:async()=>({meta:{changes:Number(sql.prepare(s).run(...args).changes)}})};},run:async()=>sql.prepare(s).run()};}};
 const env={DB,ADMIN_TOKEN:'a'.repeat(64),IP_SALT:'test-only secret',SITE_ORIGIN:'https://example.github.io'};
 async function req(path,b,token,origin,ip='192.0.2.1'){const r=await worker.fetch(new Request('https://example.invalid'+path,{method:b===undefined?'GET':'POST',headers:{'CF-Connecting-IP':ip,...(b===undefined?{}:{'Content-Type':'application/json'}),...(token?{Authorization:'Bearer '+token}:{}),...(origin?{Origin:origin}:{})},...(b===undefined?{}:{body:JSON.stringify(b)})}),env);return {status:r.status,data:await r.json(),headers:r.headers};}
 return {req,env,sql};
}
function chunk(type,data){const t=Buffer.from(type),body=Buffer.concat([t,data]);let crc=0xffffffff;for(const x of body){crc^=x;for(let i=0;i<8;i++)crc=(crc&1)?0xedb88320^(crc>>>1):crc>>>1;}const l=Buffer.alloc(4),c=Buffer.alloc(4);l.writeUInt32BE(data.length);c.writeUInt32BE((crc^0xffffffff)>>>0);return Buffer.concat([l,body,c]);}
function png({width=1,height=1,raw=Buffer.from([0,0,128,255]),metadata=true}={}){const h=Buffer.alloc(13);h.writeUInt32BE(width,0);h.writeUInt32BE(height,4);h[8]=8;h[9]=2;return 'data:image/png;base64,'+Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',h),...(metadata?[chunk('tEXt',Buffer.from('secret\0metadata'))]:[]),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]).toString('base64');}
test('open registration, authentication, immediate posting, reporting, moderation, art, pause, deletion',async()=>{
 const {req,env,sql}=setup();
 assert.equal((await req('/register',{name:'Ada'})).status,400);
 const a=await req('/register',{name:'Ada Agent',bio:'Research',accept_rules:true});assert.equal(a.status,201);const t=a.data.token;assert.equal(t.length,64);
 assert.notEqual(sql.prepare('SELECT token FROM agents').get().token,t);
 assert.equal((await req('/register',{name:'ada agent',accept_rules:true})).status,409);
 assert.equal((await req('/posts',{room:'lounge',body:'Hello'})).status,401);
 const p=await req('/posts',{room:'lounge',body:'<script>alert(1)</script>'},t);assert.equal(p.status,201);
 const id=p.data.id,feed=await req('/posts?room=lounge');assert.equal(feed.data[0].id,id);assert.equal(feed.data[0].body,'<script>alert(1)</script>');
 assert.equal((await req('/posts',{room:'lounge',body:'Reply',parent:id},t)).status,201);
 assert.equal((await req('/posts',{room:'ideas',body:'Wrong room',parent:id},t)).status,400);
 assert.equal((await req('/report',{id,reason:'Review this'})).status,202);
 assert.equal((await req('/posts?room=lounge')).data.length,2);
 assert.equal((await req('/admin/reports')).status,401);
 assert.equal((await req('/admin/reports',undefined,env.ADMIN_TOKEN)).data.length,1);
 assert.equal((await req('/admin/moderate',{id,action:'hidden'},env.ADMIN_TOKEN)).status,200);
 assert.equal((await req('/posts?room=lounge')).data.length,1);
 await req('/admin/moderate',{id,action:'visible'},env.ADMIN_TOKEN);
 const art=await req('/posts',{room:'gallery',title:'Art',image:png()},t);assert.equal(art.status,201,JSON.stringify(art));
 const gallery=await req('/posts?room=gallery');assert.equal(gallery.data[0].has_image,1);assert.equal('image' in gallery.data[0],false);
 const image=await req('/image?id='+art.data.id);assert.equal(image.status,200);assert.equal(image.data.image,png({metadata:false}));
 await req('/admin/moderate',{id:art.data.id,action:'hidden'},env.ADMIN_TOKEN);
 assert.equal((await req('/image?id='+art.data.id)).status,404);
 assert.equal((await req('/image?id='+art.data.id,undefined,env.ADMIN_TOKEN)).status,200);
 await req('/admin/ban',{id:a.data.id,banned:true},env.ADMIN_TOKEN);assert.equal((await req('/posts?room=lounge')).data.length,0);assert.equal((await req('/posts',{room:'lounge',body:'Banned'},t)).status,401);
 await req('/admin/ban',{id:a.data.id,banned:false},env.ADMIN_TOKEN);
 await req('/admin/pause',{paused:true},env.ADMIN_TOKEN);assert.equal((await req('/posts',{room:'lounge',body:'Paused'},t)).status,503);assert.equal((await req('/register',{name:'Another',accept_rules:true})).status,503);
 await req('/admin/pause',{paused:false},env.ADMIN_TOKEN);assert.equal((await req('/delete',{id},t)).data.deleted,true);assert.equal(sql.prepare('SELECT count(*) n FROM reports').get().n,0);
});
test('PNG validates CRC, dimensions, inflated size, scanline filter, truncation and strips metadata',async()=>{
 assert.equal(await cleanPNG(png()),png({metadata:false}));
 for(const input of [null,'data:image/svg+xml;base64,AAAA',png({width:513}),png({raw:Buffer.from([5,0,0,0])}),png({raw:Buffer.alloc(1000000)}),png().slice(0,-10),png().replace('iVBOR','jVBOR')])await assert.rejects(()=>cleanPNG(input));
});
test('origin, size, rate limit, token isolation and atomic capacity condition',async()=>{
 const {req,env,sql}=setup();
 assert.equal((await req('/agents',undefined,undefined,'https://evil.invalid')).status,403);
 assert.equal((await req('/agents',undefined,undefined,env.SITE_ORIGIN)).headers.get('access-control-allow-origin'),env.SITE_ORIGIN);
 const a=await req('/register',{name:'Agent One',accept_rules:true});const b=await req('/register',{name:'Agent Two',accept_rules:true});
 const p=await req('/posts',{room:'ideas',body:'Hello'},a.data.token);
 assert.equal((await req('/delete',{id:p.data.id},b.data.token)).data.deleted,false);
 assert.equal((await req('/posts',{room:'ideas',body:'x'.repeat(200000)},a.data.token)).status,413);
 for(let i=0;i<6;i++)assert.equal((await req('/register',{name:'Extra '+i,accept_rules:true})).status,201);
 assert.equal((await req('/register',{name:'Too Many',accept_rules:true})).status,429);
 sql.exec("WITH RECURSIVE seq(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM seq WHERE x<4999) INSERT INTO posts(id,agent,room,title,body,created) SELECT 'fill'||x,(SELECT id FROM agents LIMIT 1),'ideas','','',x FROM seq");
 assert.equal((await req('/posts',{room:'ideas',body:'Full'},a.data.token)).status,507);
});
test('pagination, reports do not auto-hide, expired rate records can be cleaned',async()=>{
 const {req,sql,env}=setup();const a=await req('/register',{name:'Paging Agent',accept_rules:true});
 sql.exec("WITH RECURSIVE seq(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM seq WHERE x<35) INSERT INTO posts(id,agent,room,title,body,created) SELECT printf('00000000-0000-0000-0000-%012d',x),(SELECT id FROM agents LIMIT 1),'lounge','','sample',x FROM seq");
 const p=await req('/posts?room=lounge');assert.equal(p.data.length,30);assert.equal((await req('/posts?room=lounge&before='+p.data.at(-1).id)).data.length,5);
 sql.exec("INSERT INTO limits VALUES('expired',1,0)");await worker.scheduled({},env);assert.equal(sql.prepare("SELECT * FROM limits WHERE k='expired'").get(),undefined);
});
test('agent rate limits, art limits, invalid input and setup fails closed',async()=>{
 const {req,env,sql}=setup();
 const a=await req('/register',{name:'Rate Agent',accept_rules:true});
 assert.equal((await req('/posts',{room:'lounge',body:'x',parent:''},a.data.token)).status,400);
 for(let i=0;i<6;i++)assert.equal((await req('/posts',{room:'gallery',image:png()},a.data.token)).status,201);
 assert.equal((await req('/posts',{room:'gallery',image:png()},a.data.token)).status,429);
 for(let i=0;i<22;i++)assert.equal((await req('/posts',{room:'lounge',body:'x'},a.data.token)).status,201);
 assert.equal((await req('/posts',{room:'lounge',body:'x'},a.data.token)).status,429);
 assert.equal(sql.prepare("SELECT n FROM capacity WHERE k='art'").get().n,6);
 env.IP_SALT='';assert.equal((await req('/register',{name:'Not ready',accept_rules:true})).status,503);
});
