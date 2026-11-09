import { createClient } from '@supabase/supabase-js';
import { accessDecision, validateApplication, authCallbackState, clientTab } from './rules.js';
import { createPreviewClient } from './preview.js';

const url=import.meta.env.VITE_SUPABASE_URL;
const key=import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const sitekey=import.meta.env.VITE_TURNSTILE_SITE_KEY;
const escape=(value='')=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const field=(name,label,type='text',value='',extra='')=>`<div class="field"><label for="account-${name}">${label}</label><input id="account-${name}" name="${name}" type="${type}" value="${escape(value)}" ${extra}></div>`;
const submit=label=>`<button class="btn" type="submit">${label}</button>`;
const note=text=>`<p class="small muted">${text}</p>`;

export function createAccountApp({pageShell,onUpdate,clientDemo}) {
  const callback=authCallbackState(location.hash);
  // Dev-server-only fixtures for screenshots; Vite removes this branch from production builds.
  const previewClient=import.meta.env.DEV?createPreviewClient(new URLSearchParams(location.search).get('preview')):null;
  const client=previewClient||(url&&key?createClient(url,key):null);
  let session=null,access=null,message='',error='',initializing=true;
  let credentialFlow=callback.credentialFlow&&!callback.expired;
  const target=()=>access?.role==='admin'?'admin':access?.role==='caregiver'&&access.approval==='approved'?'caregiver':'client';
  const navigate=route=>{location.hash=route;};
  const refreshAccess=async()=>{
    if(!client||!session){access=null;return;}
    const userId=session.user.id;
    const {data,error:failure}=await client.rpc('get_my_access');
    if(session?.user.id!==userId){access=null;throw new Error('Your session changed. Please retry.');}
    if(failure)throw new Error('Your account permissions could not be loaded. Please try signing in again.');
    access=data?.[0]||null;
    if(!access)throw new Error('Your account profile is not ready. Please contact the administrator.');
  };
  if(client)client.auth.onAuthStateChange((event,newSession)=>{
    session=newSession;
    if(event==='PASSWORD_RECOVERY')credentialFlow=true;
    if(!session)access=null;
    // Never await another Supabase call inside the auth callback.
    setTimeout(()=>{if(!initializing){if(credentialFlow&&session)navigate('set-password');else onUpdate();}},0);
  });
  const ready=(async()=>{
    if(!client){initializing=false;return;}
    try {const {data,error:failure}=await client.auth.getSession();if(failure)throw failure;session=data.session;if(session)await refreshAccess();}
    catch {error='We could not restore your session. Please sign in again.';}
    initializing=false;
    if(callback.expired){error='This email link is invalid or expired. Request a new reset link below, or ask the administrator to resend your invitation.';navigate('recover');}
    else if(credentialFlow&&session)navigate('set-password');
  })();

  const notices=()=>`${previewClient?'<p class="small muted" role="note">Local preview · fictional sample data · not connected to Supabase</p>':''}${error?`<div class="alert" role="alert">${escape(error)}</div>`:''}${message?`<div class="review-box" role="status">${escape(message)}</div>`:''}`;
  const panel=(title,description,body)=>pageShell(`<section class="content"><div class="container center-panel"><div class="panel"><div class="eyebrow">Make A Tech account</div><h1 style="font-size:36px">${title}</h1><p>${description}</p>${notices()}${body}</div></div></section>`);
  const signIn=()=>panel('Welcome back.','Sign in with your email and password. Your account determines which workspace you can access.',`<form class="stack" data-account-form="signin">${field('email','Email','email','','required autocomplete="email" maxlength="254"')}${field('password','Password','password','','required autocomplete="current-password"')}${submit('Sign in')}<a href="#recover">Forgot your password?</a><a href="#register">Create a client account</a><a href="#apply/1">Apply as a caregiver</a></form>`);
  const register=()=>panel('Start your care account.','Create your client account, then confirm your email.',`<form class="stack" data-account-form="register">${field('full_name','Full name','text','','required autocomplete="name" minlength="2" maxlength="120"')}${field('email','Email','email','','required autocomplete="email" maxlength="254"')}${field('password','Password (at least 12 characters)','password','','required autocomplete="new-password" minlength="12"')}${submit('Create client account')}${note('Caregivers use the application process. Administrator access cannot be selected during signup.')}<a href="#signin">Already have an account? Sign in</a></form>`);
  const recover=()=>panel('Reset your password.','We’ll email a secure link if the address belongs to an account.',`<form class="stack" data-account-form="recover">${field('email','Email','email','','required autocomplete="email"')}${submit('Send reset link')}<a href="#signin">Back to sign in</a></form>`);
  const setPassword=()=>panel('Choose your password.','Finish your invitation or password recovery.',session?`<form class="stack" data-account-form="password">${field('password','New password (at least 12 characters)','password','','required autocomplete="new-password" minlength="12"')}${field('confirmation','Confirm password','password','','required autocomplete="new-password" minlength="12"')}${submit('Save password')}</form>`:`<p>This link has expired or has already been used.</p><a class="btn" href="#recover">Request a new reset link</a>`);

  function application() {
    return pageShell(`<section class="content"><div class="container profile-layout"><div class="panel"><div class="eyebrow">Caregiver application</div><h1 style="font-size:36px">Your next opportunity starts here.</h1><p>Submit your professional profile for an administrator to review. You receive an account invitation only after approval.</p>${notices()}<form class="stack" data-account-form="application"><div class="form-grid">
    ${field('full_name','Full name','text','','required minlength="2" maxlength="120" autocomplete="name"')}
    ${field('email','Email','email','','required maxlength="254" autocomplete="email"')}
    ${field('city','Primary service city','text','','required minlength="2" maxlength="120" autocomplete="address-level2"')}
    <div class="field"><label for="account-license-type">License type</label><select id="account-license-type" name="license_type"><option value="RN">Registered Nurse (RN)</option><option value="LVN">Licensed Vocational Nurse (LVN)</option></select></div>
    ${field('license_number','Nursing license number','text','','required minlength="2" maxlength="80"')}
    ${field('license_expires','License expiration','date','','required')}
    ${field('experience_years','Years of experience','number','','required min="0" max="80" step="1"')}
    ${field('hourly_rate','Hourly rate ($)','number','','required min="1" max="1000" step="0.01"')}
    ${field('travel_radius','Preferred travel radius (miles)','number','20','required min="1" max="100" step="1"')}
    </div><div class="field"><label for="account-bio">Professional experience</label><textarea id="account-bio" name="bio" required minlength="20" maxlength="4000"></textarea></div>
    ${note('Provide professional information only. Do not upload patient records, government ID, or other clinical documents. Submission does not mean your credentials have been verified.')}
    <label class="choice"><input name="consent" type="checkbox" required><span>I understand that an administrator must approve my application before I can access a caregiver workspace.</span></label>
    <div id="application-verification"></div>${submit('Submit application')}</form></div><aside class="panel"><h2>A considered review.</h2><ol><li>Submit your application.</li><li>An administrator checks the information.</li><li>If approved, receive an invitation.</li><li>Set a password and sign in.</li></ol>${note('Clinical services and verification policies are still being finalized for this student project. No care is arranged through this application.')}</aside></div></section>`);
  }
  function workspace(role,body,active='') {
    const links=role==='admin'?[['admin','Applications']]:role==='caregiver'?[['caregiver','My workspace']]:[['client','My care'],['client/bookings','Bookings'],['client/context','Care context'],['client/messages','Messages'],['client/profile','Profile']];
    return pageShell(`<section class="content"><div class="container"><div class="row" style="justify-content:space-between;margin-bottom:24px"><nav class="row" aria-label="Account navigation">${links.map(([route,label])=>`<a class="btn ${route===active?'':'secondary '}small" href="#${route}"${route===active?' aria-current="page"':''}>${label}</a>`).join('')}</nav><button class="btn secondary small" data-account-action="signout">Sign out</button></div>${notices()}${body}</div></section>`);
  }
  function profileForm() {
    return `<form class="stack" data-account-form="profile">${field('full_name','Full name','text',access.full_name,'required minlength="2" maxlength="120"')}${field('city','City','text',access.city,'maxlength="120"')}${submit('Save profile')}</form>`;
  }
  async function clientPage(route) {
    const tab=clientTab(route);
    if(tab==='client/profile')return workspace('client',`<div class="portal-title"><div><div class="eyebrow">Client account</div><h1>Your profile.</h1><p>Your account is connected and your profile is saved securely.</p></div></div><div class="dashboard-grid"><div class="panel"><h2>Profile details</h2>${profileForm()}</div><aside class="panel"><h2>What’s available</h2><p>You can sign in, update your profile, and manage your password.</p><p>Bookings, payments, messaging, and medical records are not connected yet.</p><a href="#recover">Request a password reset</a></aside></div>`,tab);
    const banner=`<div class="review-box" role="note"><strong>Sample data.</strong> My Care shows a fictional example of upcoming visits, care context, and messages. Nothing here is stored or sent, and no care is arranged. Do not enter patient information. Your real account details are under <a href="#client/profile">Profile</a>.</div>`;
    const body=clientDemo?clientDemo(tab,access.full_name||'there'):'<p>My Care is unavailable in this build.</p>';
    return workspace('client',banner+body,tab);
  }
  async function caregiverPage() {
    const {data:record,error:failure}=await client.from('caregiver_workspaces').select('city,hourly_rate,availability').eq('user_id',session.user.id).single();
    if(failure)throw new Error('Your caregiver workspace could not be loaded. Approval may have changed; refresh to check.');
    return workspace('caregiver',`<div class="portal-title"><div><div class="eyebrow">Approved caregiver</div><h1>Hello, ${escape(access.full_name||'there')}.</h1><p>Your application is approved. Manage your service profile here.</p></div></div><div class="dashboard-grid"><div class="panel"><h2>Service preferences</h2><form class="stack" data-account-form="workspace">${field('city','Service city','text',record.city,'required minlength="2" maxlength="120"')}${field('hourly_rate','Hourly rate ($)','number',record.hourly_rate,'required min="1" max="1000" step="0.01"')}${submit('Save preferences')}</form></div><aside class="panel"><h2>Your work</h2><p>No sessions or earnings yet.</p>${note('Scheduling, payments, and session records are not enabled in this increment. Approval grants platform access; it does not itself authorize a clinical service.')}</aside></div>`);
  }
  async function adminPage(route) {
    const id=route.split('/')[2];
    if(id){
      if(!/^[0-9a-f-]{36}$/i.test(id))throw new Error('Invalid application.');
      const {data:a,error:failure}=await client.from('caregiver_applications').select('*').eq('id',id).single();
      if(failure)throw new Error('Application could not be loaded.');
      return workspace('admin',`<a href="#admin">← All applications</a><div class="portal-title"><div><div class="eyebrow">Application review</div><h1>${escape(a.full_name)}</h1><p>${escape(a.email)} · ${escape(a.city)}</p></div><span class="status ${a.status==='approved'?'green':'amber'}">${escape(a.status)}</span></div><div class="dashboard-grid"><div class="panel"><h2>Professional information</h2><dl><dt>License</dt><dd>${escape(a.license_type)} · ${escape(a.license_number)}</dd><dt>Expires</dt><dd>${escape(a.license_expires)}</dd><dt>Experience</dt><dd>${a.experience_years} years</dd><dt>Rate and travel preference</dt><dd>$${a.hourly_rate}/hour · ${a.travel_radius} miles</dd></dl><p style="white-space:pre-wrap">${escape(a.bio)}</p>${note('Independently verify the license with its issuing board before approving. This form does not perform primary-source verification.')}</div><div class="panel"><h2>Record your decision</h2><form class="stack" data-account-form="review"><input type="hidden" name="application" value="${escape(a.id)}"><div class="field"><label for="account-decision">Decision</label><select id="account-decision" name="decision"><option value="approved">Approve</option><option value="rejected">Reject</option><option value="suspended">Suspend access</option></select></div><div class="field"><label for="account-review-note">Review note</label><textarea id="account-review-note" name="note" required minlength="3" maxlength="2000">${escape(a.review_note)}</textarea></div>${submit('Save decision')}</form>${a.status==='approved'?`<button class="btn secondary" style="margin-top:20px" data-account-action="invite" data-id="${escape(a.id)}">${a.user_id?'Resend access email':'Send invitation'}</button>`:''}${note('A decision is audited immediately. An email invitation is a separate action, and delivery failures do not undo approval.')}</div></div>`);
    }
    const {data:items,error:failure}=await client.from('caregiver_applications').select('id,full_name,email,city,status,created_at').order('created_at',{ascending:false}).limit(100);
    if(failure)throw new Error('The application queue could not be loaded.');
    return workspace('admin',`<div class="portal-title"><div><div class="eyebrow">Administrator</div><h1>Review with confidence.</h1><p>Real applications, with explicit approval before caregiver access.</p></div></div><div class="panel table-panel"><h2>Caregiver applications</h2>${items.length?`<div class="table-wrap"><table><thead><tr><th>Applicant</th><th>City</th><th>Status</th><th></th></tr></thead><tbody>${items.map(a=>`<tr><td>${escape(a.full_name)}<br><span class="small muted">${escape(a.email)}</span></td><td>${escape(a.city)}</td><td><span class="status ${a.status==='approved'?'green':'amber'}">${escape(a.status)}</span></td><td><a class="btn secondary small" href="#admin/application/${escape(a.id)}">Review</a></td></tr>`).join('')}</tbody></table></div>`:'<p>No caregiver applications have been submitted yet.</p>'}</div>`);
  }

  async function render(route) {
    if(authCallbackState('#'+route).expired){
      credentialFlow=false;
      error='This email link is invalid or expired. Request a new reset link below, or ask the administrator to resend your invitation.';
      return recover();
    }
    const handled=['signin','register','recover','set-password','pending','invitation','account'].includes(route)||/^(client|caregiver|admin|apply)(\/|$)/.test(route);
    if(!handled)return null;
    await ready;
    if(!client)return panel('Account service unavailable.','This environment has no Supabase configuration.','<a href="#home">Return home</a>');
    if(route==='pending')return panel('Your application is in review.','Approved applicants receive an email invitation to set up their caregiver account.','<a class="btn secondary" href="#home">Return home</a>');
    if(route.startsWith('apply'))return application();
    if(route==='recover')return recover();
    if(route==='set-password'||route==='invitation')return setPassword();
    if(route==='register')return session?panel('You’re already signed in.','Use your existing account.',`<a class="btn" href="#${target()}">Open workspace</a>`):register();
    if(route==='signin'&&!session)return signIn();
    try{
      await refreshAccess();
      if(route==='account'||route==='signin'){if(session){navigate(target());return null;}return signIn();}
      const decision=accessDecision(route,session?access:null);
      if(decision==='signin')return signIn();
      if(decision==='forbidden')return panel('This workspace is restricted.','Your account does not have access to this workspace.',`<a class="btn" href="#${target()}">Open my account</a><p><a href="#apply/1">Caregiver application</a></p>`);
      if(route.startsWith('admin'))return await adminPage(route);
      if(route.startsWith('caregiver'))return await caregiverPage();
      return await clientPage(route);
    }catch(failure){error=failure.message;return panel('We couldn’t load this workspace.','Please retry, or sign out and sign back in.','<button class="btn" data-account-action="refresh">Retry</button> <button class="btn secondary" data-account-action="signout">Sign out</button>');}
  }
  function afterRender(){
    const container=document.getElementById('application-verification');
    if(!container||container.dataset.mounted)return;
    const mount=()=>{if(!container.isConnected||container.dataset.mounted)return;if(!sitekey){container.textContent='Application verification is not configured.';return;}container.dataset.mounted='true';window.turnstile.render(container,{sitekey,action:'caregiver_application'});};
    if(window.turnstile)mount();else if(!document.getElementById('turnstile-script')){const script=document.createElement('script');script.id='turnstile-script';script.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';script.async=true;script.onload=mount;document.head.append(script);}else{const timer=setInterval(()=>{if(window.turnstile){clearInterval(timer);mount();}else if(!container.isConnected)clearInterval(timer);},200);setTimeout(()=>clearInterval(timer),15000);}
  }
  async function run(form,action){
    if(!client)return;
    const button=form?.querySelector('[type="submit"]');if(button?.disabled)return;
    if(button)button.disabled=true;
    error='';message='';
    try{await action();}catch(failure){error=failure.message||'Something went wrong. Please try again.';}
    finally{if(button)button.disabled=false;onUpdate();}
  }
  document.addEventListener('submit',event=>{
    const form=event.target;if(!form.matches('[data-account-form]'))return;event.preventDefault();
    const data=Object.fromEntries(new FormData(form));
    run(form,async()=>{
      const kind=form.dataset.accountForm;
      if(kind==='signin'){
        const {data:result,error:failure}=await client.auth.signInWithPassword({email:data.email.trim(),password:data.password});if(failure)throw failure;session=result.session;await refreshAccess();navigate(target());
      }else if(kind==='register'){
        const {error:failure}=await client.auth.signUp({email:data.email.trim(),password:data.password,options:{emailRedirectTo:location.origin+'/',data:{full_name:data.full_name.trim()}}});if(failure)throw failure;message='Check your email to confirm your account. If the address already exists, sign in or reset its password.';
      }else if(kind==='recover'){
        const {error:failure}=await client.auth.resetPasswordForEmail(data.email.trim(),{redirectTo:location.origin+'/#set-password'});if(failure)throw failure;message='If that address belongs to an account, a reset link is on its way.';
      }else if(kind==='password'){
        if(data.password!==data.confirmation)throw new Error('The passwords do not match.');
        const {error:failure}=await client.auth.updateUser({password:data.password});if(failure)throw failure;credentialFlow=false;message='Password saved.';await refreshAccess();navigate(target());
      }else if(kind==='profile'){
        const {data:updated,error:failure}=await client.from('profiles').update({full_name:data.full_name.trim(),city:data.city.trim()}).eq('id',session.user.id).select('id');if(failure||!updated?.length)throw new Error('Profile could not be saved.');await refreshAccess();message='Profile saved.';
      }else if(kind==='workspace'){
        const {data:updated,error:failure}=await client.from('caregiver_workspaces').update({city:data.city.trim(),hourly_rate:Number(data.hourly_rate)}).eq('user_id',session.user.id).select('user_id');if(failure||!updated?.length)throw new Error('Preferences could not be saved. Check that your approval is still active.');message='Service preferences saved.';
      }else if(kind==='application'){
        const application=validateApplication(data);const token=data['cf-turnstile-response'];if(!token)throw new Error('Please complete the verification first.');
        const response=await fetch(url+'/functions/v1/caregiver-application',{method:'POST',headers:{'Content-Type':'application/json',apikey:key},body:JSON.stringify({...application,turnstile_token:token})});const result=await response.json();if(!response.ok)throw new Error(result.error||'Application could not be submitted.');form.reset();navigate('pending');message=result.message;
      }else if(kind==='review'){
        const {error:failure}=await client.rpc('review_application',{application:data.application,decision:data.decision,note:data.note});if(failure)throw failure;message='Decision saved. Approval is recorded; send an invitation when ready.';
      }
    });
  });
  document.addEventListener('click',event=>{
    const button=event.target.closest('[data-account-action]');if(!button||button.disabled)return;
    run(null,async()=>{
      button.disabled=true;
      try{
        if(button.dataset.accountAction==='signout'){const {error:failure}=await client.auth.signOut();if(failure)throw failure;session=null;access=null;credentialFlow=false;message='Signed out.';navigate('signin');}
        else if(button.dataset.accountAction==='invite'){const {data,error:failure}=await client.functions.invoke('caregiver-invitation',{body:{application_id:button.dataset.id}});if(failure){let detail;try{detail=await failure.context?.json();}catch{}throw new Error(detail?.error||'Invitation could not be sent.');}message=data.message;}
      }finally{button.disabled=false;}
    });
  });
  ready.then(()=>onUpdate());
  return {render,afterRender,isSignedIn:()=>!!session};
}
