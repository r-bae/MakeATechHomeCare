import { createAccountApp } from './account/app.js';
import careHero from './assets/care-at-home.png';

// Public pages (UC-01). Accounts, applications, admin review and Care Rounds
// are rendered by account/app.js and rounds/app.js.
let accountApp;
let renderVersion = 0;
const svgPaths = {
  pin: '<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  shield: '<path d="m12 2 8 3v6c0 5-8 11-8 11S4 16 4 11V5Z"/><path d="m8 11 3 3 5-6"/>',
  arrow: '<path d="M4 12h16m-6-6 6 6-6 6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
  bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-11 12a2 2 0 0 0 4 0"/>',
  users: '<circle cx="9" cy="8" r="4"/><path d="M2 21v-2a7 7 0 0 1 14 0v2m1-18a4 4 0 0 1 0 8m5 10v-2a7 7 0 0 0-4-6"/>',
  mail: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m2 5 10 8L22 5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-11v1"/>',
  menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
  lock: '<rect x="4" y="10" width="16" height="12" rx="2"/><path d="M8 10V6a4 4 0 0 1 8 0v4"/>',
};
function icon(name) { return `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${svgPaths[name] || svgPaths.info}</svg>`; }
function brand() { return `<a class="brand" href="#home" aria-label="Make A Tech Home Care home"><span class="brand-mark"><svg viewBox="0 0 40 42" fill="none" aria-hidden="true"><path d="m3 18 17-14 17 14v20H25V26H15v12H3Z" stroke="currentColor" stroke-width="2.7" stroke-linejoin="round"/><path d="M15 18h10m-5-5v10" stroke="currentColor" stroke-width="2.7" stroke-linecap="round"/></svg></span><span>Make A Tech<small>HOME CARE</small></span></a>`; }
function header() {
  return `<header class="site-header"><div class="container header-row">${brand()}<nav class="top-nav" aria-label="Main navigation"><a href="#how">How Care Rounds works</a><a href="#trust">Our review process</a></nav><div class="actions"><a class="btn header-apply ghost" style="color:white;border-color:#ffffff55" href="#apply/1">Join as a clinician</a><a href="#account" class="btn header small">${accountApp?.isSignedIn() ? 'My account' : 'Sign in'}</a><button class="mobile-menu" aria-label="Open navigation" aria-expanded="false" data-action="menu">${icon('menu')}</button></div></div></header>`;
}
function footer() {
  return `<footer class="site-footer"><div class="container"><div class="footer-row">${brand()}<nav class="footer-links" aria-label="Footer"><a href="#how">How it works</a><a href="#apply/1">Join as a clinician</a><a href="#trust">Review process</a><a href="#register">Family account</a></nav></div><div class="footer-bottom"><span>Make A Tech Home Care · A SWE 117 project</span><span>Care Rounds is not an emergency service. If anyone is in danger, call 911. Use fictional patient data only.</span></div></div></footer>`;
}
function pageShell(body) { return header() + `<main id="main">${body}</main>` + footer(); }
function heading(title, text = '', crumb = '') { return `<section class="page-heading"><div class="container">${crumb ? `<div class="breadcrumb"><a href="#home">Home</a><span>/</span>${crumb}</div>` : ''}<h1>${title}</h1>${text ? `<p>${text}</p>` : ''}</div></section>`; }

function home() {
  return pageShell(`<section class="hero"><div class="container hero-grid"><div class="hero-copy"><div class="eyebrow">Care Rounds for home care teams</div><h1>Every home.<br>Every task. On time.</h1><p>Care Rounds gives small home care teams one ordered list of who to see next, recurring care tasks with reminders, team chat, and a one-tap emergency alert that finds the nearest caregiver on shift.</p><div class="row" style="margin-top:28px"><a class="btn" href="#account">Sign in to Care Rounds ${icon('arrow')}</a><a class="btn secondary" href="#apply/1">Join as a clinician</a></div><p class="search-help">${icon('lock')} Teams are set up by an administrator. Caregivers are reviewed before they are invited.</p></div><div class="hero-visual"><img src="${careHero}" alt="Illustration of a caregiver talking with an older adult at home" width="1536" height="1024"><span class="image-note">AI-generated concept image</span><div class="hero-badge"><div class="badge-icon">${icon('clock')}</div><div><strong>Know who needs you next.</strong><span>Overdue first. Then what’s due. Then the shortest drive.</span></div></div></div></div></section>
  <div class="container proof-strip"><div>${icon('users')}<div><strong>Solo, Shared or Led</strong><span>One caregiver, a team that claims work, or a lead who assigns it.</span></div></div><div>${icon('bell')}<div><strong>Reminders that don’t overshare</strong><span>First name and task only. Never notes.</span></div></div><div>${icon('pin')}<div><strong>Works between homes</strong><span>Complete tasks offline; they sync when you reconnect.</span></div></div></div>
  <section class="section" id="how-section"><div class="container"><div class="eyebrow">How Care Rounds works</div><h2>A shift, from first stop to last.</h2><div class="process"><div><div class="process-number">01</div><h3>Set up the team</h3><p>An administrator creates a care team, chooses how it works and names its lead. The lead adds patients and recurring tasks: medication, meals, personal care and check-ins, each with a time window.</p></div><div><div class="process-number">02</div><h3>Follow your rounds</h3><p>Start your shift and Care Rounds orders your stops: overdue tasks, overdue check-ins, open windows by priority, then what’s due in the next two hours. Navigate to the next home and tell the team you’re on the way.</p></div><div><div class="process-number">03</div><h3>Stay coordinated</h3><p>Mark tasks done, skip with a reason, or hand off. Reminders go out before windows open and when work is overdue. If something goes wrong, raise an alert and the nearest caregiver on shift is asked to respond.</p></div></div></div></section>
  <section class="section tinted"><div class="container"><div class="grid2"><div><div class="eyebrow">For families</div><h2>Request help in one tap.</h2><p>A care team can link a family member’s account to a patient. Family members can then raise an emergency alert and see when a caregiver has accepted. They don’t see clinical notes.</p><a class="link-btn" href="#register">Create a family account ${icon('arrow')}</a></div><div class="alert">${icon('info')}<p><strong>Care Rounds is not an emergency service.</strong> If anyone is in danger, call 911 first. This student project uses fictional patient data only.</p></div></div></div></section>
  <section class="section"><div class="container"><div class="join-band"><div><div class="eyebrow light">For the people who care</div><h2>Licensed nurses, reviewed by people.</h2><p>Apply with your professional details. An administrator reviews every application before an account invitation is sent.</p></div><a href="#apply/1" class="btn header">Apply as a clinician ${icon('arrow')}</a></div></div></section>`);
}
function trust() {
  return pageShell(heading('Trust starts with clarity.', 'How clinicians are reviewed before they can join a care team.', 'Our review process') + `<section class="section"><div class="container"><div class="grid3"><div><div class="eyebrow">01 · Application</div><h2 style="font-size:28px">Know the person.</h2><p>Applicants provide their name, contact details, nursing license type and number, expiration date, experience and service city. No identity documents or patient records are uploaded.</p></div><div><div class="eyebrow">02 · Human review</div><h2 style="font-size:28px">Check the right evidence.</h2><p>An administrator checks the license with its issuing board and records a decision with a note. Every decision is kept in an audit log.</p></div><div><div class="eyebrow">03 · Invitation</div><h2 style="font-size:28px">Grant access deliberately.</h2><p>Approved clinicians receive an email invitation to set a password. Access to patients comes only from being added to a care team, and is limited to that team.</p></div></div><div class="alert" style="margin-top:40px">${icon('info')}<p>Approval grants access to the platform; it does not itself authorize a clinical service. This is a student project; use fictional data only.</p></div><div class="row" style="margin-top:28px"><a href="#apply/1" class="btn">Start an application</a><a href="#how" class="btn secondary">How Care Rounds works</a></div></div></section>`);
}

let toastTimer;
function toast(message) { clearTimeout(toastTimer); document.getElementById('announcement').textContent = message; toastTimer = setTimeout(() => { document.getElementById('announcement').textContent = ''; }, 4500); }
function route() { return location.hash.replace(/^#/, '') || 'home'; }
async function render(options) {
  const quiet = options?.quiet === true;
  const version = ++renderVersion;
  const r = route();
  let html = accountApp ? await accountApp.render(r) : null;
  if (version !== renderVersion) return;
  if (html === null) html = r === 'trust' ? trust() : home();
  const scroll = window.scrollY;
  document.getElementById('app').innerHTML = html;
  document.title = (document.querySelector('h1')?.innerText.replace(/\s+/g, ' ') || 'Make A Tech Home Care') + ' | Make A Tech Home Care';
  if (quiet) window.scrollTo(0, scroll);
  else { window.scrollTo(0, 0); if (r === 'how') document.getElementById('how-section')?.scrollIntoView(); }
  accountApp?.afterRender();
}
accountApp = createAccountApp({ pageShell, onUpdate: render, toast });
window.addEventListener('hashchange', () => render());
document.addEventListener('click', e => {
  if (e.target.closest('a[href="#main"]')) { e.preventDefault(); const main = document.getElementById('main'); main.setAttribute('tabindex', '-1'); main.focus(); return; }
  const el = e.target.closest('[data-action="menu"]');
  if (el) { const nav = document.querySelector('.top-nav'); nav.classList.toggle('mobile-open'); el.setAttribute('aria-expanded', nav.classList.contains('mobile-open')); }
});
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}
render();
