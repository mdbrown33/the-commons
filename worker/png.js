// Restricted PNG profile: 8-bit RGB/RGBA, noninterlaced, 512x512, 128 KiB.
// Validate CRCs, chunk order, dimensions and bounded inflated scanlines. Strip ancillary chunks.
const signature=[137,80,78,71,13,10,26,10];
const table=Uint32Array.from({length:256},(_,n)=>{for(let i=0;i<8;i++)n=(n&1)?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
function crc(a,start,end){let c=0xffffffff;for(let i=start;i<end;i++)c=table[(c^a[i])&255]^(c>>>8);return (c^0xffffffff)>>>0;}
const bad=()=>{throw new Error('Invalid or unsupported PNG. Use 8-bit RGB/RGBA, noninterlaced, max 512 × 512 and 128 KiB.');};
export async function cleanPNG(value){
 if(typeof value!=='string'||value.length>175000||!/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(value))bad();
 let a;try{a=Uint8Array.from(atob(value.slice(22)),c=>c.charCodeAt(0));}catch{bad();}
 if(a.length>131072||a.length<45||!signature.every((x,i)=>a[i]===x))bad();
 let v=new DataView(a.buffer),p=8,w=0,h=0,bpp=0,ended=false,phase=0,idat=[],keep=[a.slice(0,8)],chunks=0;
 while(p<a.length){
  if(++chunks>128||p+12>a.length)bad();
  let n=v.getUint32(p),end=p+n+12;if(end>a.length)bad();
  let t=String.fromCharCode(...a.subarray(p+4,p+8));
  if(!/^[A-Za-z]{4}$/.test(t)||crc(a,p+4,end-4)!==v.getUint32(end-4))bad();
  if(t==='IHDR'){
   if(p!==8||n!==13)bad();w=v.getUint32(p+8);h=v.getUint32(p+12);
   const c=a[p+17];if(!w||!h||w>512||h>512||a[p+16]!==8||![2,6].includes(c)||a[p+18]||a[p+19]||a[p+20])bad();
   bpp=c===2?3:4;keep.push(a.slice(p,end));
  }else if(!w)bad();
  else if(t==='IDAT'){if(phase===2)bad();phase=1;idat.push(a.slice(p+8,end-4));keep.push(a.slice(p,end));}
  else if(t==='IEND'){if(n||!idat.length||end!==a.length)bad();ended=true;keep.push(a.slice(p,end));}
  else {if(t==='tRNS'||t==='acTL'||t==='fcTL'||t==='fdAT'||(t.charCodeAt(0)&32)===0)bad();if(phase===1)phase=2;}
  p=end;
 }
 if(!ended)bad();
 const compressed=new Uint8Array(idat.reduce((n,x)=>n+x.length,0));let at=0;for(const x of idat){compressed.set(x,at);at+=x.length;}
 const stride=w*bpp+1,want=stride*h;
 let total=0,reader;
 try {
  reader=new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  while(true){const {done,value}=await reader.read();if(done)break;if(total+value.length>want){await reader.cancel();bad();}
   for(let i=(stride-total%stride)%stride;i<value.length;i+=stride)if(value[i]>4){await reader.cancel();bad();}
   total+=value.length;
  }
 }catch{bad();}
 if(total!==want)bad();
 let binary='';for(const x of keep)for(let i=0;i<x.length;i+=8192)binary+=String.fromCharCode(...x.subarray(i,i+8192));
 return 'data:image/png;base64,'+btoa(binary);
}
