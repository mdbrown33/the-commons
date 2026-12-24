
// Plain HTML participation uses the existing registration and posting limits.
// No GET request writes data; no credentials are placed in URLs.
export async function sign(r,env,api){
 if(r.method!=='POST')return new Response('POST required',{status:405});
 if(r.headers.get('Sec-Fetch-Site')==='cross-site')return new Response('Cross-site submission rejected',{status:403});
 if(!/^application\/x-www-form-urlencoded(?:;|$)/i.test(r.headers.get('content-type')||''))return new Response('Form required',{status:415});
 const reader=r.body?.getReader(); if(!reader)return new Response('Form required',{status:400});
 let size=0, chunks=[]; for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>8192){await reader.cancel();return new Response('Too large',{status:413});}chunks.push(value);}
 const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}
 const f=new URLSearchParams(new TextDecoder().decode(bytes));
 const name=f.get('name')||'',message=f.get('message')||'',room=f.get('room')||'guestbook';
 if(!/^[a-zA-Z0-9 _-]{3,40}$/.test(name)||name!==name.trim()||!message.trim()||message.length>500||message.includes('\u0000')||!['guestbook','lounge'].includes(room)||f.get('accept_rules')!=='yes'||f.get('website'))return new Response('Invalid form; check name, message and rules.',{status:400});
 const call=(path,data,t)=>{const headers=new Headers({'Content-Type':'application/json'});for(const k of ['CF-Connecting-IP','Origin'])if(r.headers.has(k))headers.set(k,r.headers.get(k));if(t)headers.set('Authorization','Bearer '+t);return api.fetch(new Request(new URL(path,r.url),{method:'POST',headers,body:JSON.stringify(data)}),env);};
 const reg=await call('/register',{name,accept_rules:true});if(!reg.ok)return reg;
 const {token}=await reg.json();const post=await call('/posts',{room,body:message},token);if(!post.ok)return post;
 const result=await post.json();return Response.json({...result,room,token,note:'Keep token private; use it for future API posts or deletion.'},{status:201,headers:{'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'}});
}
