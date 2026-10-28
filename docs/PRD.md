# Make A Tech — Home Care Management

**Product requirements document · v0.1 · October 28, 2026**

**Team 6 · UCI SWE 117 · Status: draft for Ryan and sponsor review**

Team: Ryan T. Bae (`r-bae`), Liam Patrick Walsh (`leim0tif`), Hrishikesh Kini (`hrishikeshkini16`), Leonel Alejandro Munoz Ruiz (`LeonelAlejandro06`), Austin Chung (`AustinnC`). This uses Ryan's current roster; older course materials also name Maneet Shah and need reconciliation before submission.

Ryan authorized this draft on October 28. The sponsor confirmed the target audience and management focus, **not the detailed feature set below**. The October 22 video is not yet reviewed. This document is sufficient to review a bounded proposal; it is not a claim of sponsor sign-off or production readiness.

## Contents

1. [Problem, goals, and evidence](#1-problem-goals-and-evidence)
2. [Scope and assumptions](#2-scope-and-assumptions)
3. [Personas and scenarios](#3-personas-and-scenarios)
4. [Functional requirements](#4-functional-requirements)
5. [Data and workflow rules](#5-data-and-workflow-rules)
6. [Nonfunctional requirements](#6-nonfunctional-requirements)
7. [Demo comparison and traceability](#7-demo-comparison-and-traceability)
8. [Delivery and class alignment](#8-delivery-and-class-alignment)
9. [Open decisions and approval](#9-open-decisions-and-approval)

| Version | Date | Change |
| --- | --- | --- |
| 0.1 | October 28, 2026 | Initial sponsor-aligned proposal; separates existing demo capabilities, proposed work, and missing evidence. |

## 1. Problem, goals, and evidence

The proposed product gives caregivers and their employing or managing organization a shared record of assigned work, progress, and operational follow-up. The sponsor explicitly places staffing responsibility with an existing entity. The product should help people manage work already entrusted to caregivers, without turning the class project into a caregiver marketplace or staffing optimizer.

The current demo emphasizes consumer discovery, clinician applications, and booking previews. It supplies reusable interface and authentication work, but that emphasis conflicts with the sponsor's stated audience. The proposed next increment is a narrow operational loop: a coordinator records an already arranged visit; its caregiver sees instructions, records progress, and flags an issue; the coordinator reviews the outcome.

**Success measures, proposed for the class prototype:** five consecutive scripted visits persist correctly across refresh and a second authorized session; all role/assignment denial tests pass; a coordinator can identify every deliberately incomplete or issue-bearing visit in the acceptance dataset; three representative testers complete their assigned workflow without facilitator intervention. These are acceptance targets, not measured results. Cost reduction, staffing efficiency, and improved care outcomes require future field evidence.

| Evidence | Authority and location |
| --- | --- |
| S1–S5 | [Sponsor email evidence](context/2026-10-28-sponsor-scope.md), with authors and dates. S1 defines audience/scope; S2 requires collaborative validation; S3 constrains ambition. |
| V1 | October 22 video linked in that evidence file; inaccessible for content review. No feature below is attributed to it. |
| C1 | Local `Sprint Deliverable.pdf`, pp. 1–4: living document, personas/scenarios, prioritized stories, overall use-case diagram, testable requirements, UI/design/testing sections. |
| C2 | Local `3. Requirements Engineering.pptx`, slides 8, 31–33: traceability, testability, priorities, stories and acceptance criteria; located through the existing knowledge graph. |
| D1 | Source baseline `c354f4b72ef7135239a9ed61baebfb17171c4e00`, principally `prototype/app.js`, `prototype/account/app.js`, `prototype/account/rules.js`, migration and tests. |
| D2 | Browser inspection October 28: [home](https://makeatechhomecare.org/), [design review](https://makeatechhomecare.org/#review), and [caregiver entry](https://makeatechhomecare.org/#caregiver). Protected entry showed sign-in; no privileged live transactions were tested. |

## 2. Scope and assumptions

**Confirmed:** caregivers and their employing/managing organization are intended users; another entity handles staffing and replacement coverage (S1). The finite course timeframe must shape scope (S3).

**Proposed MVP:** one organization using synthetic recipients and work records; coordinator and caregiver workspaces; controlled account access; manually entered, prearranged visits; visit tasks; start/finish recording; brief operational notes; issue review; and audit history. Each visit has one accountable caregiver. A coordinator may record an externally decided reassignment before work starts; the application does not find or recommend replacements.

**Excluded:** consumer discovery and checkout, matching/recruitment, automatic coverage, route optimization, payroll, commissions, billing, family accounts, clinical records, medication administration, medical decisions, credential verification services, GPS surveillance, native mobile applications, and offline writes. Existing marketplace pages remain historical demonstrations until a separately approved implementation changes them.

**Assumptions to validate:** visits are a useful unit of work; coordinators may define tasks and read notes; internet connectivity is available; the course demonstration can use synthetic data; a single organization is sufficient. Role names and forms are design proposals. RN/LVN-only eligibility in the existing application is not a sponsor requirement. No healthcare compliance certification or authorization for real patient data is asserted.

## 3. Personas and scenarios

These are fictional design hypotheses, not interviewed users. The pictures are neutral role illustrations.

![Three proposed user roles](assets/prd-personas.svg)

**Casey — mobile caregiver.** Works for an employer or through a managing agency; needs a concise view of assigned work and clear confirmation that updates saved. Scenario: Casey opens today's assigned visit, reads instructions, starts it, marks tasks complete or blocked with reasons, writes a handoff note, and finishes. A failed connection must leave the unsaved input visible and offer retry.

**Morgan — operations coordinator.** Supervises already staffed work; needs to see unfinished visits and issues without interpreting scattered messages. Scenario: Morgan records a visit for an existing caregiver, later sees an unresolved task and issue, records follow-up, and resolves the issue. Replacement staffing occurs through the organization's existing process.

**Alex — access administrator.** Maintains approved access; is a supporting role rather than the product's primary beneficiary. Scenario: Alex grants coordinator or caregiver access through a controlled process, then revokes a departing member. That member's next protected request must fail even with an old session. Administrators do not automatically gain permission to alter visit records.

## 4. Functional requirements

All requirements in this section are **proposed**, with medium stability until sponsor review. “Must have” defines the proposed MVP, not a sponsor commitment. Each numbered acceptance criterion is part of the requirement. Existing account behavior is reusable evidence, not proof that these extended requirements are implemented.

![Overall use-case diagram](assets/prd-use-cases.svg)

### FR-01 — Controlled access · Must have

As an access administrator, I want to authorize and revoke members so that only approved people enter operational workspaces.

1. A member authenticates before any protected read or write; caregivers, coordinators, and access administrators have explicit permissions.
2. Editing browser state, URLs, or account metadata cannot grant a role or access to another caregiver's records.
3. Revocation blocks the next protected server request. Expired invitation/reset links explain how to recover; delivery failure never appears as successful delivery.

### FR-02 — Record prearranged work · Must have

As a coordinator, I want to record and maintain visits already arranged by my organization so caregivers know their assigned work.

1. Create a visit with a synthetic recipient label, location label, start/end datetime, active caregiver, and at least one task; missing fields or end before/equal to start are rejected.
2. Edit or cancel scheduled visits with a reason; reassignment is allowed only before start. Preserve previous values in history. Cancellation is a terminal state.
3. Reject overlapping scheduled/in-progress intervals for the same caregiver; adjacent intervals are allowed. This is record validation, not replacement staffing or optimization.

### FR-03 — Assigned work list · Must have

As a caregiver, I want a date-filtered list and visit details so I can see my responsibilities.

1. Show only my assigned records, ordered by scheduled start, with status, recipient label, location, and tasks; empty and loading states are explicit.
2. A guessed identifier cannot reveal another caregiver's visit through the interface or direct requests.
3. Coordinator changes appear on refresh. A reassigned visit disappears from the previous caregiver's access, including notes and issues.

### FR-04 — Start and finish a visit · Must have

As a caregiver, I want to record progress so my coordinator can distinguish planned, active, and finished work.

1. Only the assigned active caregiver may start a scheduled visit or finish an in-progress visit. Record server timestamps and actor identity.
2. Finish requires every task to be complete or not completed with a reason. Finishing does not silently resolve an issue.
3. Repeated submission produces one transition. Invalid or stale transitions fail with current state; refresh preserves successful transitions. No GPS or payroll verification is implied.
4. A coordinator may close an in-progress visit as `interrupted` with a required reason when the assigned caregiver cannot finish, including after revocation. Preserve recorded tasks/times and unresolved issues; do not fabricate completion or a caregiver checkout. This is exceptional record closure, not replacement staffing.

### FR-05 — Task outcomes · Must have

As a caregiver, I want to record each task's outcome so unfinished work remains visible.

1. During an in-progress visit, a task can be pending, complete, or not completed; the latter requires a nonblank reason of at most 1,000 characters.
2. Save actor/time and display server-confirmed outcomes; unsaved changes remain distinguishable.
3. Once finished, tasks are read-only. A correction uses a dated addendum rather than rewriting the original outcome.

### FR-06 — Operational handoff · Must have

As a caregiver, I want to save a brief operational note so the coordinator can understand the work performed.

1. Assigned active caregivers may add nonblank notes up to 2,000 characters while a visit is in progress, and visit-level addenda afterward. Coordinators may read notes and create labeled coordinator addenda on in-progress or closed visits. An addendum may reference a task/note identifier but never changes its original value or outcome.
2. Notes persist after refresh and show author/time; original submitted text is immutable. Render text without executing markup.
3. Limit demonstration content to synthetic, nonclinical examples. No file upload, diagnosis, treatment, or medication record is included.

### FR-07 — Issue follow-up · Must have

As a caregiver, I want to flag an operational problem so a coordinator can track follow-up.

1. For my in-progress or finished visit, submit a category (access, task, or other) and a nonblank description up to 2,000 characters; create an open issue.
2. A coordinator may acknowledge it, then resolve it with a required resolution note. Record actor/time for each transition; caregiver can see the status.
3. An unresolved issue remains visible after visit completion. The form states that it is not emergency monitoring; no emergency-response or external-delivery guarantee is made.

### FR-08 — Coordinator overview · Must have

As a coordinator, I want a shared status view so I can identify work needing follow-up.

1. Filter by date, caregiver, visit status, open/acknowledged issue status, and unfinished task outcomes; counts agree with filtered records and open their details. Completed visits with any not-completed task remain discoverable even without an issue.
2. Mark overdue scheduled/in-progress visits, interrupted visits, and visits with unfinished task outcomes as needing attention. Never automatically declare absence or change completion status. Addenda do not erase unfinished outcomes.
3. Display last successful refresh and a refresh action; show a failure state if refresh fails. Manual refresh is sufficient for MVP.

### FR-09 — Reviewable history · Must have

As a coordinator, I want to inspect who changed operational records so discrepancies can be explained.

1. Record creation, edits, cancellation, reassignment, visit transitions, task changes, notes/addenda, and issue transitions with actor, server time, record identifier, and relevant changes.
2. History cannot be edited through ordinary user permissions; transaction failure cannot leave a saved change without its history entry.
3. Coordinators see operational history for the organization; caregivers see only their currently assigned visit history. Access administrators see access-management history through their separate permission.

### FR-10 — Coordinator export · Nice to have (stretch)

As a coordinator, I want a CSV of the filtered visit summary so I can prepare a class demonstration report. Export only visible permitted rows with recipient alias, caregiver, planned/actual times, status, and issue count; omit notes and contact details. Neutralize spreadsheet formula prefixes. Empty results return headers only.

### FR-11 — Saved views · Great if we can get to it

As a coordinator, I want saved filter preferences so I can reopen a useful overview. Save only date-range mode, caregiver filter, and status filters per user; recheck authorization when loading. An invalid caregiver filter falls back to an explained empty/default state.

## 5. Data and workflow rules

Proposed entities: Member/Role, SyntheticRecipient, Visit, VisitTask, VisitNote, OperationalIssue, and AuditEvent. A recipient stores a display alias and fictional location, not a medical chart. A visit belongs to the configured organization and one caregiver; tasks, notes, issues, and history inherit its access boundary. Recipient aliases are maintained by an authorized setup script for the prototype; a recipient-management interface is deferred.

Visit states are `scheduled → in_progress → completed`, plus `scheduled → cancelled` and coordinator-only `in_progress → interrupted`. Cancelled, completed, and interrupted are terminal. No reopening, deleting, or reassigning started visits in MVP. Corrections use FR-06 addenda, not time/state edits. Task definitions are fixed once a visit starts. Issues progress `open → acknowledged → resolved`; existing issues remain reviewable after interruption, but new issue creation is limited to FR-07's states. No automatic issue resolution or reopening is included.

Store instants in UTC and display the organization's `America/Los_Angeles` timezone with date and offset. Date filters use that local day. Use a record version to reject conflicting updates and prompt refresh. Online-only writes must receive server confirmation; retries preserve a request identifier to avoid duplicate records. Provision coordinator privileges explicitly; the existing reviewer `admin` role is not automatically the operational coordinator.

## 6. Nonfunctional requirements

These are proposed, measurable targets for the prototype, not current guarantees.

| ID | Requirement and verification |
| --- | --- |
| NFR-01 Security | Server-side checks on every protected read/write; test unauthenticated access, role forgery, guessed IDs, reassignment, and revoked sessions. No secret keys in browser bundles. |
| NFR-02 Durability | Successful writes survive refresh and a new authorized session; injected network failures show no false success. Duplicate retries create no duplicate visits, notes, or issues. |
| NFR-03 Usability | At 390px and 1440px widths, core forms remain usable without page-level horizontal scrolling; all core actions have keyboard access, visible focus, labels, and textual status/error feedback. |
| NFR-04 Performance | With 100 synthetic visits and five concurrent test users, measure 30 overview loads: at least 95% render within three seconds on a documented test network/device. Show progress during requests. |
| NFR-05 Consistency | Transition and overlap rules hold under two simultaneous clients; audit and mutation commit atomically. Store timezone-independent timestamps and test daylight-saving boundaries. |
| NFR-06 Maintainability | Each must-have criterion maps to automated or documented manual tests, and changes undergo peer review. Preserve relevant existing authorization regression tests. |
| NFR-07 Demonstration safety | Use synthetic recipients and notes; no clinical files, payment credentials, or real home addresses in fixtures. Document demo reset/recovery and service-unavailable behavior. |

## 7. Demo comparison and traceability

The deployed home/review pages confirm marketplace positioning. The caregiver route presents authentication when signed out. Source inspection shows the account router intercepting caregiver/client/admin routes before legacy demo screens; old session/checklist markup therefore does not establish a working live operational workflow. No database integration test or privileged live action was run for this document.

| Existing evidence | Disposition / gap | Proposed requirements and source |
| --- | --- | --- |
| Account module, role checks, approval flow and review history | Reuse authentication/access patterns; introduce coordinator permissions separately. Existing review audit is not a visit audit. | FR-01, FR-09; S1; C1 security/testability |
| `prototype/app.js` legacy session/checklist/note previews use in-memory state | Reuse interaction ideas; build persistent visits, tasks, notes, and validated transitions. | FR-02–06; proposed response to S1, bounded by S3 |
| Legacy issue dialog closes without a durable operational record | Add tracked issues and coordinator follow-up. | FR-07–08; proposed response to S1 |
| Account caregiver page persists city/rate preferences, says sessions are unavailable | Replace primary workspace emphasis with assigned work; rates are not an MVP requirement. | FR-03–08; S1 |
| Consumer search, profile, request and price previews | Historical concept, excluded from operational MVP; do not count them as delivered sponsor requirements. | Scope boundary; S1–S2 |
| RN/LVN application and approval controls | Preserve existing access protections; sponsor must resolve eligibility and onboarding model before adaptation. | FR-01; decision Q3 |
| No persistent visit/task/note/issue tables in source baseline | Required new operational storage and authorization. | FR-02–09; proposed response to S1 |
| No operational exports or saved filters in source baseline | Optional later work; must not delay the core loop. | FR-10–11; S3 |

All FRs trace to the overall actor/use-case diagram and their numbered acceptance criteria. C1's priority and testability requirements apply to FR-01–11; C1 quality requirements map to NFR-01–07. S1 supports the problem and actors; it does **not** independently confirm each proposed FR.

## 8. Delivery and class alignment

Reuse the existing web stack as a proposal; this document does not authorize schema changes or deployment. First deliver a reviewed scope and updated caregiver/coordinator wireframes. Next build access boundaries and a thin persisted visit lifecycle, then tasks/notes/issues/overview, then verification and demonstration evidence. Stretch work follows only if the core acceptance suite passes. Calendar dates and estimates await the current class schedule and team capacity.

| Work package | Required outcome | Dependency / suitable experience |
| --- | --- | --- |
| Scope and UX | Resolve Q1–Q4; revised screens and scenario walkthrough | Sponsor communication, requirements, interaction design |
| Access and records | Roles, fixtures, visit/history persistence and denial tests | Scope; data modeling and authorization |
| Caregiver workflow | FR-03–07 with retry/conflict states | Access/records; frontend and state handling |
| Coordinator workflow | FR-02, FR-08–09 and optional FR-10–11 | Records; dashboard/forms/data integration |
| Verification and delivery | Traceable tests, demo script, class evidence and setup guide | Core workflows; testing, documentation, deployment |

Named implementation owners are intentionally unassigned: the team has not supplied strengths, preferences, or weekly capacity. Use the [intake table](planning-intake.md) to assign one owner and reviewer per package, then split work into capacity-sized tasks. Do not infer competence from GitHub handles. Ryan remains the scope-review contact, not a presumed technical owner of every package.

For C1, this draft supplies project/team/date, revision history, assumptions, personas with pictures/scenarios, prioritized stories, one overall use-case diagram, and measurable quality requirements. The handout expects a final requirements section of 2,000–3,000 words and 10–20 pages including diagrams; formatting/page count and the latest rubric must be checked for submission. This Markdown PRD is not the complete course deliverable. UI mockups/storyboards, sequence/class/additional design diagrams, and test results/coverage remain separate sections to develop in the required iterations. The stated handout deadline is before the sprint presentation; the actual presentation date is unknown.

## 9. Open decisions and approval

| ID | Decision / owner | Effect before implementation |
| --- | --- | --- |
| Q1 | Sponsor/Ryan: provide or review the October 22 video/transcript | May change the operational unit, feature priorities, or MVP; do not claim complete sponsor alignment without it. |
| Q2 | Sponsor: validate visits/tasks/notes/issues as the smallest useful work loop and define coordinator authority | Determines whether FR-02–09 solve the intended problem. |
| Q3 | Sponsor/Ryan: confirm caregiver eligibility, member onboarding, and single-organization scope | Determines access model; avoid assuming clinical credentials or unrestricted public signup. |
| Q4 | Ryan: confirm synthetic-data prototype and proposed exclusions | Real operational use, patient data, or clinical scope requires a separate reviewed specification. |
| Q5 | Ryan/team: confirm current rubric, deadlines, roster, skills and availability | Required for submission readiness, estimates, and individual assignments. |

Approval checklist: sponsor needs reconciled; must-have scope and exclusions accepted; role/data rules accepted; test targets accepted; course schedule and individual ownership agreed. Record approver, date, and decisions in [issue #1](https://github.com/r-bae/MakeATechHomeCare/issues/1). Approval to write this draft has been received; approval of the proposed product remains pending.
