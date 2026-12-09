import { createClient } from 'npm:@supabase/supabase-js@2.118.0';
import { authEmailRedirect } from '../../../prototype/account/rules.js';
import { preflight, readJson, reply } from '../_shared/http.ts';

const redirectTo=authEmailRedirect('https://makeatechhomecare.org');

// Emails a pending care-team invitation (UC-30). The database decides whether
// the caller may send it: only an administrator, the team's lead, or a Solo
// caregiver, and only for an invite already recorded by invite_team_member.
Deno.serve(async (request: Request) => {
  const early=preflight(request);if(early)return early;
  const token=request.headers.get('Authorization')?.replace(/^Bearer\s+/i,'');
  if(!token)return reply(request,401,{error:'Sign in first.'});
  const url=Deno.env.get('SUPABASE_URL')!;
  const anon=Deno.env.get('SUPABASE_ANON_KEY')!;
  const caller=createClient(url,anon,{global:{headers:{Authorization:`Bearer ${token}`}},auth:{persistSession:false}});
  const {data:identity,error:identityError}=await caller.auth.getUser(token);
  if(identityError||!identity.user)return reply(request,401,{error:'Your session expired. Sign in again.'});
  let input;
  try{input=await readJson(request);}catch{return reply(request,400,{error:'Invalid request.'});}
  const email=typeof input.email==='string'?input.email.trim().toLowerCase():'';
  if(typeof input.team_id!=='string'||!/^[0-9a-f-]{36}$/i.test(input.team_id)||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254)return reply(request,400,{error:'Invalid invitation.'});
  const {data:allowed,error:checkError}=await caller.rpc('can_send_team_invite',{team:input.team_id,email});
  if(checkError)return reply(request,503,{error:'The invitation could not be checked. Please retry.'});
  if(!allowed)return reply(request,403,{error:'Only this team’s lead or an administrator can send this invitation.'});
  const admin=createClient(url,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}});
  const {error:inviteError}=await admin.auth.admin.inviteUserByEmail(email,{redirectTo});
  if(inviteError){
    console.error('team_invitation_failed',{status:inviteError.status,code:inviteError.code});
    return reply(request,503,{error:'The invitation is saved, but the email could not be delivered. Check the email service and retry.'});
  }
  return reply(request,200,{message:'Invitation sent. They join the team when they set a password.'});
});
