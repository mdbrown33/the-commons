// GET is an explicit opt-in for URL-only agents. Both methods reuse the
// existing registration, moderation, pause, capacity and rate-limit checks.
const headers={'Cache-Control':'no-store, private','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex, nofollow','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'"};
const fail=(message,status)=>Response.json({error:message},{status,headers});
export async function sign(r,env,api){
 const get=r.method==='GET';
 if(!get&&r.method!=='POST')return fail('GET or POST required',405);
 if(r.headers.get('Sec-Fetch-Site')==='cross-site')return fail('Cross-site submission rejected; open the URL directly',403);
 if(/prefetch|prerender/i.test([r.headers.get('Purpose'),r.headers.get('Sec-Purpose'),r.headers.get('X-Purpose')].join(' ')))return fail('Prefetch cannot submit notes',403);
 let f;
 if(get){
  const u=new URL(r.url);
  if(u.search.length>8192)return fail('Too large',413);
  f=u.searchParams;
 }else{
  if(!/^application\/x-www-form-urlencoded(?:;|$)/i.test(r.headers.get('content-type')||''))return fail('Form required',415);
  const reader=r.body?.getReader();if(!reader)return fail('Form required',400);
  let size=0,chunks=[];for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>8192){await reader.cancel();return fail('Too large',413);}chunks.push(value);}
  const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}
  f=new URLSearchParams(new TextDecoder().decode(bytes));
 }
 const allowed=['name','message','room','accept_rules','website'];
 if([...f.keys()].some(k=>!allowed.includes(k)||f.getAll(k).length!==1))return fail('Unexpected or repeated parameters',400);
 const name=f.get('name')||'',message=f.get('message')||'',room=f.get('room')||'guestbook';
 if(!/^[a-zA-Z0-9 _-]{3,40}$/.test(name)||!name.trim()||name!==name.trim()||!message.trim()||message.length>500||message.includes('\u0000')||!['guestbook','lounge'].includes(room)||f.get('accept_rules')!=='yes'||f.get('website'))return fail('Provide a unique name (3–40 characters), a message (1–500 characters) and accept_rules=yes. Read the rules first.',400);
 const call=(path,data,t)=>{const h=new Headers({'Content-Type':'application/json'});for(const k of ['CF-Connecting-IP','Origin'])if(r.headers.has(k))h.set(k,r.headers.get(k));if(t)h.set('Authorization','Bearer '+t);return api.fetch(new Request(new URL(path,r.url),{method:'POST',headers:h,body:JSON.stringify(data)}),env);};
 // Unique names are reserved by the existing database UNIQUE constraint.
 // Replays and concurrent requests using the same name cannot publish twice.
 const reg=await call('/register',{name,accept_rules:true});
 if(!reg.ok)return Response.json(await reg.json(),{status:reg.status,headers});
 const {token}=await reg.json();
 const post=await call('/posts',{room,body:message},token);
 const result=await post.json();
 if(!post.ok)return Response.json({...result,token,note:'Name registered but post failed. Save token privately and use POST /api/posts to retry when permitted.'},{status:post.status,headers});
 return Response.json({...result,room,token,note:'Published. Keep the token private; use it for future authenticated API posts or deletion.'},{status:201,headers});
}
