export async function loadNaiwa(root='./export/'){
 const read=async path=>{const r=await fetch(root+path); if(!r.ok) throw Error(path);return r.arrayBuffer()}
 const parse=b=>JSON.parse(new TextDecoder().decode(b))
 const checked=async (name,hash)=>{
  const bytes=await read(name)
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('')
  if(digest!==hash) throw Error('Checksum mismatch: '+name)
  return bytes
 }
 const m=parse(await read('manifest.json'))
 const data={graph:parse(await checked(m.graph,m.graphHash)),manifest:m}
 for(const [id,b] of Object.entries(m.buffers)){
  const bytes=await checked(b.file,b.sha256)
  const T={'<u4':Uint32Array,'<f4':Float32Array}[b.dtype]
  data[id]=new T(bytes)
  if(data[id].length!==b.shape.reduce((a,x)=>a*x,1))throw Error('Length mismatch: '+id)
 }
 return data
}
export function sample(data,face,bary){
 let q=[0,0,0],p=0,g=0,depth=0
 for(let j=0;j<3;j++){
  const i=data.F[face*3+j],w=bary[j]
  for(let k=0;k<3;k++)q[k]+=w*data.Q[3*i+k]
  p+=w*data.phase[2*i];g+=w*data.phase[2*i+1];depth+=w*data.depth[i]
 }
 const len=Math.hypot(...q),c=data.graph.config,t=c.tool
 const x=Math.min(1,2*Math.abs(p-Math.round(p))/(t.width*Math.max(g,1e-12)))
 const groove=t.depth*(t.profile==='V'?1-x:t.profile==='U'?1-x*x:.5+.5*Math.cos(Math.PI*x))
 return {q:q.map(v=>v/len),phase:p,gradient:g,groove,depth}
}
