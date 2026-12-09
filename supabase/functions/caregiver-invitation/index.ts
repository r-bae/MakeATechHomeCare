import { createClient } from 'npm:@supabase/supabase-js@2.118.0';
import { authEmailRedirect } from '../../../prototype/account/rules.js';
import { preflight, readJson, reply } from '../_shared/http.ts';

const redirectTo=authEmailRedirect('https://makeatechhomecare.org');

Deno.serve(async (request: Request) => {
  const early=preflight(request);if(early)return early;
  const token=request.headers.get('Authorization')?.replace(/^Bearer\s+/i,'');
  if(!token)return reply(request,401,{error:'Sign in first.'});
  const url=Deno.env.get('SUPABASE_URL')!;
  const anon=Deno.env.get('SUPABASE_ANON_KEY')!;
  const caller=createClient(url,anon,{global:{headers:{Authorization:`Bearer ${token}`}},auth:{persistSession:false}});
  const {data:identity,error:identityError}=await caller.auth.getUser(token);
  if(identityError || !identity.user) return reply(request,401,{error:'Your session expired. Sign in again.'});
  const {data:access,error:accessError}=await caller.rpc('get_my_access');
  if(accessError || access?.[0]?.role!=='admin')return reply(request,403,{error:'Administrator access required.'});
  let input;
  try {input=await readJson(request);}catch{return reply(request,400,{error:'Invalid request.'});}
  if(typeof input.application_id!=='string' || !/^[0-9a-f-]{36}$/i.test(input.application_id))return reply(request,400,{error:'Invalid application.'});
  const {data:application,error}=await caller.from('caregiver_applications').select('id,status,email,full_name,user_id').eq('id',input.application_id).single();
  if(error || !application)return reply(request,404,{error:'Application not found.'});
  if(application.status!=='approved')return reply(request,409,{error:'Approve the application before sending an invitation.'});
  const admin=createClient(url,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}});
  if(application.user_id){
    const {data:linked,error:lookupError}=await admin.auth.admin.getUserById(application.user_id);
    if(lookupError||!linked.user)return reply(request,503,{error:'The linked account could not be checked. Please retry.'});
    if(linked.user.email_confirmed_at){
      const {error:recoveryError}=await admin.auth.resetPasswordForEmail(application.email,{redirectTo});
      if(recoveryError)return reply(request,503,{error:'The access email could not be delivered. Check the email service and retry.'});
      return reply(request,200,{message:'Access email sent. The caregiver can reset their password or sign in with their existing password.'});
    }
  }
  const {error:inviteError}=await admin.auth.admin.inviteUserByEmail(application.email,{data:{full_name:application.full_name},redirectTo});
  if(inviteError){console.error('invitation_failed',{status:inviteError.status,code:inviteError.code});return reply(request,503,{error:'Approval was saved, but the invitation could not be delivered. Check the email service and retry.'});}
  return reply(request,200,{message:'Invitation sent. The caregiver can use it to set a password.'});
});
