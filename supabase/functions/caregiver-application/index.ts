import { createClient } from 'npm:@supabase/supabase-js@2.118.0';
import { validateApplication, validChallenge } from '../../../prototype/account/rules.js';
import { preflight, readJson, reply } from '../_shared/http.ts';

Deno.serve(async (request: Request) => {
  const early=preflight(request);if(early)return early;
  let body;
  try {body=await readJson(request);} catch {return reply(request,400,{error:'Invalid or oversized request.'});}
  let application;
  try {application=validateApplication(body);} catch(error) {return reply(request,400,{error:(error as Error).message});}
  const secret=Deno.env.get('TURNSTILE_SECRET');
  if(!secret || typeof body.turnstile_token!=='string' || body.turnstile_token.length>2048) return reply(request,403,{error:'Please complete the verification and try again.'});
  try {
    const verification=await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',{method:'POST',body:new URLSearchParams({secret,response:body.turnstile_token}),signal:AbortSignal.timeout(10000)});
    const result=await verification.json();
    if(!verification.ok || !validChallenge(result,['makeatechhomecare.org'])) return reply(request,403,{error:'Verification expired or was not accepted. Please try again.'});
    const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}});
    const {error}=await db.from('caregiver_applications').insert(application);
    // The same response for an existing email prevents application-status enumeration.
    if(error && error.code!=='23505') {console.error('application_insert_failed',{code:error.code});return reply(request,503,{error:'We could not save the application. Please try again.'});}
    return reply(request,202,{message:'Your application has been received. Approved applicants receive an account invitation.'});
  } catch {return reply(request,503,{error:'The application service is temporarily unavailable. Please retry.'});}
});
