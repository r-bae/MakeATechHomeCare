# Planning intake and decision checklist

Updated: October 26, 2026 (America/Los_Angeles).

Status and decisions: [Planning intake issue #1](https://github.com/r-bae/MakeATechHomeCare/issues/1), assigned to `r-bae`.

This checklist tracks preparation for the project PRD and individual task plan. **Do not draft the PRD until Ryan directly approves drafting and supplies the scope to use.** Ryan will attach sponsor material to the repository when ready; do not request that material again before organizing the prerequisite inputs below. No implementation assignments have been approved.

## Repository and access

- [x] Verify GitHub connector and CLI account: `r-bae`.
- [x] Create private repository: [r-bae/MakeATechHomeCare](https://github.com/r-bae/MakeATechHomeCare).
- [x] Push existing project history to `main`; configure local `origin` and upstream tracking.
- [x] Verify repository visibility is private.
- [x] Send write-access invitations to `leim0tif` and `AustinnC`.
- [ ] Liam and Austin accept their invitations; verify accepted access afterward.
- [ ] Ryan provides Hrishikesh's GitHub username when available.
- [ ] Ryan provides Leonel's GitHub username, or completes an email-based invitation through GitHub's signed-in interface.
- [ ] Invite the remaining confirmed accounts and verify their access.
- [ ] If connector access is desired, Ryan adds this new private repository to the GitHub connection's allowed repositories, then verifies connector access. The connector returned 404 for this repository; the authenticated CLI works.

GitHub Free supports private repositories with unlimited collaborators ([GitHub plans](https://docs.github.com/en/get-started/learning-about-github/githubs-plans)). No paid upgrade or billing change was made. The account's current subscription tier was not returned by the API; the requested collaboration does not require a paid tier.

| Person | GitHub identity | Current access status |
| --- | --- | --- |
| Ryan T. Bae | `r-bae` | Repository owner |
| Liam Patrick Walsh | `leim0tif` | Write invitation sent; acceptance pending |
| Hrishikesh Kini | Awaiting username from Ryan | Pending identity |
| Leonel Alejandro Munoz Ruiz | Email supplied privately in chat; username unresolved | Pending identity or signed-in email invitation |
| Austin Chung | `AustinnC` (supplied as `austinnc`) | Write invitation sent; acceptance pending |

Leonel's supplied email returned no public GitHub user-search match. This does not establish whether he has an account. The in-app browser was signed out, so an email invitation was not sent. Contact email is intentionally not duplicated here.

## Inputs needed from Ryan before scope intake

Complete these in order where practical; a field may be marked unknown with an owner and follow-up date. Nothing below requires writing the sponsor's new scope yet.

### 1. Confirm the team and decision process

- [ ] Confirm the five-person roster above. An older local Sprint Presentation also names Maneet Shah; specify whether that roster is obsolete or an additional teammate is involved.
- [ ] Identify the team's day-to-day coordinator and who reviews technical changes, class submissions, and sponsor-facing deliverables. Ryan controls approval to begin this PRD.
- [ ] Confirm the preferred task tracker and working cadence. Recommended starting point: GitHub Issues for tasks, pull requests for review, and the team's existing Discord for discussion.
- [ ] Identify any course rules for individual contribution evidence, peer evaluation, and AI-use disclosure that affect how work must be recorded.

### 2. Capture strengths, interests, and capacity

For each person, supply two or three strongest skills, a brief example of relevant experience, preferred responsibilities, a learning goal, hours available per week, and schedule constraints. Self-reported information is sufficient; do not infer ability from usernames or repository activity.

| Person | Strongest skills and relevant experience | Preferred work / learning goal | Weekly capacity and constraints |
| --- | --- | --- | --- |
| Ryan | Pending | Pending | Pending |
| Liam | Pending | Pending | Pending |
| Hrishikesh | Pending | Pending | Pending |
| Leonel | Pending | Pending | Pending |
| Austin | Pending | Pending | Pending |

- [ ] Complete the table, including Git/GitHub familiarity and ability to run the existing project locally.
- [ ] Record any fixed responsibilities already agreed by the team.
- [ ] Confirm how to balance strongest-skill ownership with learning opportunities and equitable workload. Recommended: one accountable owner and a reviewer per task, with task size adjusted to availability.

### 3. Confirm the current class requirements

- [ ] Identify the current authoritative assignment/rubric version; confirm whether the locally available handouts remain current.
- [ ] Record upcoming sprint presentation dates, submission deadlines, final delivery date, and applicable timezone from Canvas or the instructor.
- [ ] Confirm required artifacts: PRD/SRS naming, personas, actor/use-case diagram, user stories or use cases, acceptance criteria, architecture/design material, testing evidence, presentation, and individual contribution records.
- [ ] Identify required technology, deployment, repository-access, or instructor/TA submission constraints.
- [ ] Confirm grading priorities and any limits on how much scope can be changed this term.

Existing evidence to recheck: the local knowledge graph cites `Sprint Deliverable.pdf`, page 2, for detailed and verifiable requirements, a 10–20-page / 2,000–3,000-word expectation, an overall actor/use-case diagram, user-story or use-case format, and personas with scenarios. These are historical inputs, not newly confirmed deadlines or current rubric decisions.

### 4. Establish the demo baseline and operating constraints

- [ ] Confirm that [makeatechhomecare.org](https://makeatechhomecare.org) is the demo to compare and identify any other demo version that matters.
- [ ] Confirm whether the review should use current `main`, the deployed version, or both. Recommended: both, recording the commit and deployed review date.
- [ ] Identify existing flows the sponsor has already seen and any feedback already resolved, without treating demo features as approved requirements.
- [ ] Identify who can provide test-only client/caregiver/admin access for later verification through an appropriate private channel; do not put credentials in issues or documents.
- [ ] Confirm budget limits, required platforms, mobile/browser expectations, accessibility targets, and whether the class deliverable is a prototype or intended for real operational use.
- [ ] Identify any restrictions on sharing sponsor materials with repository collaborators and which materials need redaction before upload.

The README describes accounts and caregiver approval as implemented and booking/search as fictional demonstrations. This is a source-code documentation baseline, not a fresh end-to-end verification of the deployed site. The repository uses Cloudflare Worker `makeatechhomecare-demo`; deployment is a separate action from pushing to GitHub.

### 5. Prepare the material handoff

- [ ] Ryan chooses where to attach the updated materials: a private issue attachment, or explicitly added files under `docs/context/`. Record source date, author, and which earlier material each item supersedes.
- [ ] For committed files, verify they appear in the Git diff. Existing `.gitignore` rules exclude root-level PDFs, presentations, recordings, screenshots, graph exports, and generated output; copying a file into the project folder does not necessarily upload it.
- [ ] Record links or paths in the tracking issue when Ryan uploads the materials. Keep older evidence clearly marked as historical.
- [ ] Ryan supplies the intended scope and directly approves PRD drafting. Until then, status stays **waiting for Ryan's scope and explicit approval**.

## Work to perform after the approval gate

These steps are queued, not authorized for execution yet:

1. Read the supplied sponsor update and current class requirements; identify conflicts, changes, and unresolved questions.
2. Inspect the HTML/JavaScript demo and deployed experience; distinguish working capabilities, simulated flows, missing behavior, and deployment differences.
3. Build a traceability table: source and date → requirement ID → class criterion → demo evidence → gap → acceptance criteria.
4. Draft the PRD with goals, users, in/out of scope, functional and nonfunctional requirements, priorities, assumptions, risks, and measurable acceptance criteria.
5. Propose milestones and tasks using the confirmed skills and capacity table. Include an owner, reviewer, dependencies, estimate, deliverable, acceptance criteria, and linked requirement for each task.
6. Have Ryan review scope and proposed assignments; then create or update the agreed execution issues without duplicating the intake checklist.

## Maintenance

Use one GitHub tracking issue for checklist status and decisions, linked to this guide. Mark a task complete only when the evidence exists; an invitation sent is not an invitation accepted. Record each unresolved item with its owner and next step. Update the roster and this guide when decisions change. Do not automatically message teammates, request sponsor scope again, or draft the PRD while waiting for Ryan.
