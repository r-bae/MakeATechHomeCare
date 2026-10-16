export const origins = new Set(['https://makeatechhomecare.org','http://127.0.0.1:5173','http://localhost:5173']);
export function headers(request: Request) {
  const origin=request.headers.get('Origin') || '';
  return {'Content-Type':'application/json','Access-Control-Allow-Origin':origins.has(origin)?origin:'https://makeatechhomecare.org','Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info','Access-Control-Allow-Methods':'POST, OPTIONS','Vary':'Origin','Cache-Control':'no-store'};
}
export function reply(request: Request, status: number, body: unknown) {
  return new Response(JSON.stringify(body),{status,headers:headers(request)});
}
export async function readJson(request: Request) {
  if (!request.headers.get('Content-Type')?.includes('application/json')) throw new Error('Send JSON.');
  const reader=request.body?.getReader();
  if(!reader) throw new Error('Missing request body.');
  let size=0; const chunks: Uint8Array[]=[];
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>16384){await reader.cancel();throw new Error('Request too large.');}chunks.push(value);}
  const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
  return JSON.parse(new TextDecoder().decode(bytes));
}
export function preflight(request: Request) {
  if(request.headers.has('Origin') && !origins.has(request.headers.get('Origin')!)) return reply(request,403,{error:'Origin is not allowed.'});
  if(request.method==='OPTIONS') return new Response(null,{status:204,headers:headers(request)});
  if(request.method!=='POST') return reply(request,405,{error:'Use POST.'});
  return null;
}
