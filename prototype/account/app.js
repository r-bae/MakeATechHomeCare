import { createClient } from '@supabase/supabase-js';
import { accessDecision, validateApplication, authCallbackState, authEmailRedirect, homeFor } from './rules.js';
import { createRoundsApp } from '../rounds/app.js';
import { CITY_CENTROIDS, haversineMiles } from '../rounds/rules.js';
import { createPreviewClient } from './preview.js';
import { isNetworkFailure } from '../rounds/store.js';

const url=import.meta.env.VITE_SUPABASE_URL;
const key=import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const sitekey=import.meta.env.VITE_TURNSTILE_SITE_KEY;
const escape=(value='')=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const field=(name,label,type='text',value='',extra='')=>`<div class="field"><label for="account-${name}">${label}</label><input id="account-${name}" name="${name}" type="${type}" value="${escape(value)}" ${extra}></div>`;
const submit=label=>`<button class="btn" type="submit">${label}</button>`;
const note=text=>`<p class="small muted">${text}</p>`;
const knownCities = Object.keys(CITY_CENTROIDS).sort();
const otherCity = '__other__';
const option = (value, label, selected = false) =>
  `<option value="${escape(value)}"${selected ? ' selected' : ''}>${escape(label)}</option>`;
const matchCity = value => {
  const city = String(value ?? '').trim().replace(/,\s*(?:CA|California)$/i, '').trim().toLowerCase();
  return knownCities.find(name => name.toLowerCase() === city);
};
const milesFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });

function distanceComparison(applicationCity, profiles, failure) {
  const heading = '<h3>Distance from patient city</h3>';
  if (failure) return heading + note('Saved profile cities could not be loaded.');
  const cities = [...new Set(profiles.map(profile => {
    const city = profile.city.trim();
    return matchCity(city) ?? city;
  }).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  if (!cities.length) return heading + note('Cities saved in My Account will appear here.');
  return `${heading}
    <div class="field">
      <label for="review-patient-city">Patient city</label>
      <select id="review-patient-city" data-application-city="${escape(applicationCity)}" aria-describedby="review-city-method">
        ${option('', 'Choose a saved city')}${cities.map(city => option(city, city)).join('')}
      </select>
      <output for="review-patient-city" id="review-city-distance"></output>
      <span class="small muted" id="review-city-method">Estimates use the straight-line distance between city centers.</span>
    </div>`;
}

function applicationQueueRows(applications) {
  if (!applications.length) return '<p>No caregiver applications have been submitted yet.</p>';
  const rows = applications.map(application => `
    <tr>
      <td>${escape(application.full_name)}<br><span class="small muted">${escape(application.email)}</span></td>
      <td>${escape(application.city)}</td>
      <td><span class="status ${application.status === 'approved' ? 'green' : 'amber'}">${escape(application.status)}</span></td>
      <td><a class="btn secondary small" href="#admin/application/${escape(application.id)}">Review</a></td>
    </tr>`).join('');
  return `<div class="table-wrap"><table>
    <thead><tr><th>Applicant</th><th>City</th><th>Status</th><th></th></tr></thead>
    <tbody>${rows}</tbody>
  </table></div>`;
}

export function createAccountApp({pageShell,onUpdate}) {
  const callback=authCallbackState(location.hash);
  // Dev-server-only fixtures for screenshots; Vite removes this branch from production builds.
  const previewClient=import.meta.env.DEV?createPreviewClient(new URLSearchParams(location.search).get('preview')):null;
  const client=previewClient||(url&&key?createClient(url,key):null);
  let session=null,access=null,onTeam=false,message='',error='',initializing=true;
  let credentialFlow=callback.credentialFlow&&!callback.expired;
  let queueTimer, queueRefreshing = false;
  const rounds=client?createRoundsApp({client,getSession:()=>session,getAccess:()=>access,onUpdate,profileForm}):null;
  const target=()=>homeFor(access,onTeam);
  const navigate=route=>{location.hash=route;};
  // The last known access is cached (and cleared on sign-out) so rounds open offline.
  const accessCache=id=>`mat.rounds.${id}.access`;
  const refreshAccess=async()=>{
    if(!client||!session){access=null;onTeam=false;return;}
    const userId=session.user.id;
    const {data,error:failure}=await client.rpc('get_my_access');
    if(session?.user.id!==userId){access=null;throw new Error('Your session changed. Please retry.');}
    if(failure){
      if(!navigator.onLine||isNetworkFailure(failure)){try{const cached=JSON.parse(localStorage.getItem(accessCache(userId))||'null');if(cached){({access,onTeam}=cached);return;}}catch{}}
      throw new Error('Your account permissions could not be loaded. Please try signing in again.');
    }
    access=data?.[0]||null;
    if(!access)throw new Error('Your account profile is not ready. Please contact the administrator.');
    onTeam=access.role!=='admin'&&rounds?await rounds.hasTeam():false;
    try{localStorage.setItem(accessCache(userId),JSON.stringify({access,onTeam}));}catch{}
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
    const links=role==='admin'?[['admin','Applications'],['admin/teams','Care teams']]:[['client','My account'],...(onTeam?[['rounds','Care Rounds']]:[])];
    return pageShell(`<section class="content"><div class="container"><div class="row" style="justify-content:space-between;margin-bottom:24px"><nav class="row" aria-label="Account navigation">${links.map(([route,label])=>`<a class="btn ${route===active?'':'secondary '}small" href="#${route}"${route===active?' aria-current="page"':''}>${label}</a>`).join('')}</nav><button class="btn secondary small" data-account-action="signout">Sign out</button></div>${notices()}${body}</div></section>`);
  }
  function profileForm() {
    if(!access)return '';
    const savedCity = (access.city ?? '').trim();
    const selectedCity = matchCity(savedCity) ?? (savedCity ? otherCity : '');
    const isOther = selectedCity === otherCity;
    return `<form class="stack" data-account-form="profile">
      ${field('full_name','Full name','text',access.full_name,'required minlength="2" maxlength="120"')}
      <div class="field">
        <label for="account-city">City</label>
        <select id="account-city" name="city">
          ${option('', 'Select your city', !selectedCity)}
          ${knownCities.map(city => option(city, city, city === selectedCity)).join('')}
          ${option(otherCity, 'Other city', isOther)}
        </select>
      </div>
      <div data-custom-city${isOther ? '' : ' hidden'}>
        ${field('custom_city','Other city','text',isOther ? savedCity : '',`autocomplete="address-level2" maxlength="120" required${isOther ? '' : ' disabled'}`)}
      </div>
      ${submit('Save profile')}
    </form>`;
  }
  const fetchApplications = () => client.from('caregiver_applications')
    .select('id,full_name,email,city,status,created_at')
    .order('created_at', { ascending: false })
    .limit(100);

  async function refreshAdminQueue() {
    if (location.hash !== '#admin' || access?.role !== 'admin' || !session || document.hidden || queueRefreshing) return;
    const queue = document.querySelector('[data-application-queue]');
    if (!queue) return;
    const userId = session.user.id;
    queueRefreshing = true;
    try {
      const { data, error } = await fetchApplications();
      if (error || !queue.isConnected || location.hash !== '#admin' || session?.user.id !== userId || access?.role !== 'admin') return;
      const content = document.createElement('template');
      content.innerHTML = applicationQueueRows(data);
      if (queue.innerHTML === content.innerHTML) return;

      const focused = document.activeElement;
      const reviewLink = queue.contains(focused) ? focused.getAttribute('href') : null;
      queue.replaceChildren(content.content);
      if (reviewLink) [...queue.querySelectorAll('a')].find(link => link.getAttribute('href') === reviewLink)?.focus({ preventScroll: true });
    } finally {
      queueRefreshing = false;
    }
  }

  async function adminPage(route) {
    const id=route.split('/')[2];
    if(id){
      if(!/^[0-9a-f-]{36}$/i.test(id))throw new Error('Invalid application.');
      const [application, profiles] = await Promise.all([
        client.from('caregiver_applications').select('*').eq('id',id).single(),
        client.from('profiles').select('city').neq('city','').order('city'),
      ]);
      if(application.error)throw new Error('Application could not be loaded.');
      const a = application.data;
      return workspace('admin',`<a href="#admin">← All applications</a><div class="portal-title"><div><div class="eyebrow">Application review</div><h1>${escape(a.full_name)}</h1><p>${escape(a.email)} · ${escape(a.city)}</p></div><span class="status ${a.status==='approved'?'green':'amber'}">${escape(a.status)}</span></div><div class="dashboard-grid"><div class="panel"><h2>Professional information</h2><dl><dt>License</dt><dd>${escape(a.license_type)} · ${escape(a.license_number)}</dd><dt>Expires</dt><dd>${escape(a.license_expires)}</dd><dt>Experience</dt><dd>${a.experience_years} years</dd><dt>Rate and travel preference</dt><dd>$${a.hourly_rate}/hour · ${a.travel_radius} miles</dd></dl><p style="white-space:pre-wrap">${escape(a.bio)}</p>${note('Independently verify the license with its issuing board before approving. This form does not perform primary-source verification.')}<div class="stack">${distanceComparison(a.city, profiles.data, profiles.error)}</div></div><div class="panel"><h2>Record your decision</h2><form class="stack" data-account-form="review"><input type="hidden" name="application" value="${escape(a.id)}"><div class="field"><label for="account-decision">Decision</label><select id="account-decision" name="decision"><option value="approved">Approve</option><option value="rejected">Reject</option><option value="suspended">Suspend access</option></select></div><div class="field"><label for="account-review-note">Review note</label><textarea id="account-review-note" name="note" required minlength="3" maxlength="2000">${escape(a.review_note)}</textarea></div>${submit('Save decision')}</form>${a.status==='approved'?`<button class="btn secondary" style="margin-top:20px" data-account-action="invite" data-id="${escape(a.id)}">${a.user_id?'Resend access email':'Send invitation'}</button>`:''}${note('A decision is audited immediately. An email invitation is a separate action, and delivery failures do not undo approval.')}</div></div>`);
    }
    const {data:items,error:failure}=await fetchApplications();
    if(failure)throw new Error('The application queue could not be loaded.');
    return workspace('admin',`<div class="portal-title"><div><div class="eyebrow">Administrator</div><h1>Review with confidence.</h1><p>Real applications, with explicit approval before caregiver access.</p></div></div>
      <div class="panel table-panel"><h2>Caregiver applications</h2><div data-application-queue>${applicationQueueRows(items)}</div></div>`);
  }

  async function render(route) {
    if(authCallbackState('#'+route).expired){
      credentialFlow=false;
      error='This email link is invalid or expired. Request a new reset link below, or ask the administrator to resend your invitation.';
      return recover();
    }
    const handled=['signin','register','recover','set-password','pending','invitation','account'].includes(route)||/^(client|caregiver|admin|apply|rounds)(\/|$)/.test(route);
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
      if(route.startsWith('caregiver')){navigate('rounds');return null;}
      if(rounds.handles(route))return await rounds.render(route,{wrap:(body,active)=>workspace(route.startsWith('admin')?'admin':'client',body,active)});
      return await adminPage(route);
    }catch(failure){error=failure.message;return panel('We couldn’t load this workspace.','Please retry, or sign out and sign back in.','<button class="btn" data-account-action="refresh">Retry</button> <button class="btn secondary" data-account-action="signout">Sign out</button>');}
  }
  function afterRender(){
    rounds?.afterRender();
    if (document.querySelector('[data-application-queue]')) {
      queueTimer ??= window.setInterval(refreshAdminQueue, 2000);
    } else if (queueTimer !== undefined) {
      window.clearInterval(queueTimer);
      queueTimer = undefined;
    }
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
  document.addEventListener('change', ({target}) => {
    if (target.id === 'account-city' && target.form?.dataset.accountForm === 'profile') {
      const custom = target.form.elements.custom_city;
      const isOther = target.value === otherCity;
      custom.closest('[data-custom-city]').hidden = !isOther;
      custom.disabled = !isOther;
    }
    if (target.id === 'review-patient-city') {
      const output = document.getElementById('review-city-distance');
      if (!target.value) {
        output.value = '';
        return;
      }
      const patientCity = matchCity(target.value);
      const applicationCity = matchCity(target.dataset.applicationCity);
      output.value = patientCity && applicationCity
        ? `Approximately ${milesFormat.format(haversineMiles(CITY_CENTROIDS[patientCity], CITY_CENTROIDS[applicationCity]))} mi`
        : 'Distance unavailable for this city pair.';
    }
  });

  document.addEventListener('visibilitychange', refreshAdminQueue);
  window.addEventListener('online', refreshAdminQueue);

  document.addEventListener('submit',event=>{
    const form=event.target;if(!form.matches('[data-account-form]'))return;event.preventDefault();
    const data=Object.fromEntries(new FormData(form));
    run(form,async()=>{
      const kind=form.dataset.accountForm;
      if(kind==='signin'){
        const {data:result,error:failure}=await client.auth.signInWithPassword({email:data.email.trim(),password:data.password});if(failure)throw failure;session=result.session;await refreshAccess();navigate(target());
      }else if(kind==='register'){
        const {error:failure}=await client.auth.signUp({email:data.email.trim(),password:data.password,options:{emailRedirectTo:authEmailRedirect(location.origin),data:{full_name:data.full_name.trim()}}});if(failure)throw failure;message='Check your email to confirm your account. If the address already exists, sign in or reset its password.';
      }else if(kind==='recover'){
        const {error:failure}=await client.auth.resetPasswordForEmail(data.email.trim(),{redirectTo:authEmailRedirect(location.origin)});if(failure)throw failure;message='If that address belongs to an account, a reset link is on its way.';
      }else if(kind==='password'){
        if(data.password!==data.confirmation)throw new Error('The passwords do not match.');
        const {error:failure}=await client.auth.updateUser({password:data.password});if(failure)throw failure;credentialFlow=false;message='Password saved.';await refreshAccess();navigate(target());
      }else if(kind==='profile'){
        const city = data.city === otherCity ? (data.custom_city ?? '').trim() : data.city;
        if (data.city === otherCity && !city) throw new Error('Enter your city.');
        const {data:updated,error:failure}=await client.from('profiles').update({full_name:data.full_name.trim(),city}).eq('id',session.user.id).select('id');if(failure||!updated?.length)throw new Error('Profile could not be saved.');await refreshAccess();message='Profile saved.';
      }else if(kind==='application'){
        const application=validateApplication(data);const token=data['cf-turnstile-response'];if(!token)throw new Error('Please complete the verification first.');
        const response=await fetch(url+'/functions/v1/caregiver-application',{method:'POST',headers:{'Content-Type':'application/json',apikey:key},body:JSON.stringify({...application,turnstile_token:token})});const result=await response.json();if(!response.ok)throw new Error(result.error||'Application could not be submitted.');form.reset();navigate('pending');message=result.message;
      }else if(kind==='review'){
        const {error:failure}=await client.rpc('review_application',{application:data.application,decision:data.decision,note:data.note});
        if(failure)throw failure;
        message=data.decision==='approved'?'Approval saved. Send an invitation when ready.':'Decision saved.';
      }
    });
  });
  document.addEventListener('click',event=>{
    const button=event.target.closest('[data-account-action]');if(!button||button.disabled)return;
    run(null,async()=>{
      button.disabled=true;
      try{
        if(button.dataset.accountAction==='signout'){rounds?.signOut();const {error:failure}=await client.auth.signOut();if(failure)throw failure;session=null;access=null;onTeam=false;credentialFlow=false;message='Signed out.';navigate('signin');}
        else if(button.dataset.accountAction==='invite'){const {data,error:failure}=await client.functions.invoke('caregiver-invitation',{body:{application_id:button.dataset.id}});if(failure){let detail;try{detail=await failure.context?.json();}catch{}throw new Error(detail?.error||'Invitation could not be sent.');}message=data.message;}
      }finally{button.disabled=false;}
    });
  });
  ready.then(()=>onUpdate());
  return {render,afterRender,isSignedIn:()=>!!session};
}
