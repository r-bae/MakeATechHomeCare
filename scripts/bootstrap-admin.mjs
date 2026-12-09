// Operator-only bootstrap. Never import this file into the frontend.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';
import { authEmailRedirect } from '../prototype/account/rules.js';

const email=process.argv[2]?.trim().toLowerCase();
if(!email||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw new Error('Provide the intended administrator email.');
const env=Object.fromEntries(fs.readFileSync('.env.supabase.local','utf8').trim().split('\n').map(line=>{const i=line.indexOf('=');return [line.slice(0,i),line.slice(i+1)];}));
const client=createClient(env.SUPABASE_URL,env.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}});
const redirectTo=authEmailRedirect('https://makeatechhomecare.org');
let user, delivered=false, actionLink;
const {data:existing,error:listError}=await client.auth.admin.listUsers({page:1,perPage:100});
if(listError)throw listError;
user=existing.users.find(user=>user.email?.toLowerCase()===email);
if(!user){
  const invitation=await client.auth.admin.inviteUserByEmail(email,{data:{full_name:'Ryan Bae'},redirectTo});
  if(!invitation.error){user=invitation.data.user;delivered=true;}
  else {
    // The default Supabase email service may reject non-team recipient addresses.
    // A generated one-time invitation lets the operator finish account setup locally.
    console.log('Email delivery unavailable:',invitation.error.code||invitation.error.status);
    const generated=await client.auth.admin.generateLink({type:'invite',email,options:{data:{full_name:'Ryan Bae'},redirectTo}});
    if(generated.error)throw generated.error;
    user=generated.data.user;actionLink=generated.data.properties.action_link;
  }
}
if(!user||!/^[0-9a-f-]{36}$/i.test(user.id))throw new Error('No administrator identity was returned.');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'matc-admin-'));
try{
  const file=path.join(dir,'bootstrap.sql');
  fs.writeFileSync(file,`insert into private.account_roles(user_id,role) values ('${user.id}','admin') on conflict(user_id) do update set role='admin';`);
  const result=spawnSync('supabase',['db','query','--linked','--project-ref',new URL(env.SUPABASE_URL).hostname.split('.')[0],'--file',file,'--output','json'],{encoding:'utf8'});
  if(result.status!==0)throw new Error(result.stderr);
}finally{fs.rmSync(dir,{recursive:true});}
if(actionLink)fs.writeFileSync('.env.admin-invite',actionLink,{mode:0o600});
console.log(JSON.stringify({email,user_id:user.id,role:'admin',invitation_delivered:delivered,local_invitation_ready:!!actionLink}));
