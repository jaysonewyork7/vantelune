# DND Basketball SG — Master Specification, System White Paper & Bounded CTO Flow

**Document status:** Planning specification. Not an operating service, production system, legal opinion, or public offer.  
**Business:** DND Basketball SG, a Singapore youth basketball academy network.  
**Owner and final authority:** Founder / business owner (Jay).  
**Parent product context:** Vantelune — evidence-gated company operating system.  
**Data classification:** Child and family information is sensitive operational data. Use synthetic records in development and tests only.

## 1. Executive summary

DND Basketball SG is designed as a parent-first youth basketball academy network, initially serving two age-banded programmes:

- **U8 Little Ballers:** approximately ages 5–8.
- **U10 Rising Stars:** approximately ages 8–10.

The business experience must make it easy for parents and guardians to discover a suitable programme, understand the session and its terms, request a trial or booking, provide required consent, attend safely, and review bookings, receipts and a child's progress.

The system is intended to support safe coaching, school and community partnerships, coach and venue operations, memberships and packages, camps, tournaments, merchandise (including the Silent Ball shop concept), sponsorships, and AI-assisted administration. These are business capabilities to be validated and delivered in phases; this document does not claim they are currently live.

**Core operating principle:** child safety and parent trust outrank growth, automation, convenience and revenue. AI may prepare, organise, analyse and recommend. Named humans remain accountable for children, coaching, safeguarding, pricing, partnerships, payments, public communications and operational decisions.

## 2. Business objectives and non-goals

### Objectives

1. Make programme discovery and first contact mobile-first and parent-friendly.
2. Clearly distinguish U8 and U10 programme fit, session expectations and prerequisites.
3. Support free-trial requests and paid-session bookings without double-booking.
4. Give parents a secure view of consent, bookings, memberships, receipts, attendance and progress.
5. Give authorised coaches and administrators the minimum information needed to run safe sessions.
6. Support repeatable operations across venues and school/community partners.
7. Use AI to reduce administration while keeping human accountability and an auditable record.
8. Measure retention, attendance, safety, service quality and unit economics using real records.

### Non-goals

- No claim that DND is already deployed, accepting bookings, processing payments or operating at scale.
- No autonomous coaching, child supervision, safeguarding judgement or emergency response by AI.
- No unverified claims about coach qualifications, venue availability, school endorsements, partnerships, insurance, outcomes or testimonials.
- No use of real children's data in development fixtures, public demonstrations or automated tests.
- No automatic publication, price change, partnership commitment, payment, refund or customer broadcast.

## 3. Customers and stakeholders

| Stakeholder | Primary needs | Access principle |
|---|---|---|
| Parent / guardian | Programme fit, schedule, trial, booking, transparent price, consent, receipts, progress | Own family records only |
| Child / participant | Safe, age-appropriate, inclusive coaching and clear session expectations | No independent commercial account assumed |
| Coach | Approved roster, emergency-relevant information, attendance, session plan and progress notes | Minimum necessary assigned-session access |
| Administrator | Enquiries, availability, bookings, payments reconciliation, communications and records | Role-scoped operational access |
| School / community partner | Clear programme proposal, safeguarding, logistics, reporting and accountable contact | Contract- and purpose-limited access |
| Sponsor / investor | Approved programme information and truthful impact / financial reporting | No child-level personal data |
| Founder / owner | Governance, pricing, staffing, risk, finance, partnerships and evidence | Final approval authority |

## 4. Programme and service specification

### 4.1 U8 Little Ballers

A foundational programme for approximately ages 5–8. The programme design should prioritise fun, movement literacy, basic coordination, ball familiarity, confidence, listening, sharing and age-appropriate introduction to basketball.

### 4.2 U10 Rising Stars

A development programme for approximately ages 8–10. The programme design may build on fundamentals with more structured dribbling, passing, shooting, footwork, spatial awareness, teamwork and simple game understanding.

Final curriculum, class sizes, coach-to-child ratios, session duration, eligibility, assessment criteria, schedules and venue arrangements must be documented and approved by the Founder and qualified human coaching/safeguarding leads before being offered.

### 4.3 Offer catalogue

The product catalogue may include:
- Introductory free-trial sessions.
- Regular paid sessions.
- Memberships and multi-session packages.
- Holiday camps and clinics.
- Tournaments and community events.
- Merchandise and the proposed Silent Ball shop.
- School and community programmes.
- Sponsorship packages.

A prior planning baseline recorded a **S$28 regular session** and a possible **S$0 first-session trial**. Treat these as historical planning inputs only. The Founder must confirm current price, eligibility, taxes/fees, cancellation/refund rules, capacity and public wording before any offer is published or charged.

### 4.4 Session quality and child experience

Every session plan should identify its age group, learning objective, warm-up, skill progression, activity/game, equipment, venue, assigned coach, safety checks, expected duration and attendance method. Coaches must be able to adapt for ability, confidence, inclusion and disclosed needs. The system must never present an AI-generated plan as a qualified coach's approval.

## 5. Parent-first customer journey

The intended journey is:

1. **Discover:** parent scans a QR code or opens the mobile-first website.
2. **Choose programme:** parent reviews U8 Little Ballers or U10 Rising Stars, age guidance, session outline and FAQs.
3. **Trial or booking:** parent selects a trial request or a paid booking.
4. **Authenticate:** use an approved identity flow (Google/Gmail authentication was discussed as a candidate); never expose credentials to agents.
5. **Family details and consent:** collect only necessary parent/guardian and child information, with clear purpose, notice, consent and retention handling.
6. **Availability verification:** the server checks the authoritative schedule and capacity. A client-side display is not proof of a reserved place.
7. **Payment and receipt:** if paid, payment status must be confirmed by a trusted server-side payment-provider event or verified API response. A browser redirect or screenshot is not payment evidence.
8. **Confirmation:** send only approved transactional messages through configured channels such as email or WhatsApp, with consent and delivery status recorded.
9. **Parent dashboard:** show family profiles, upcoming and past bookings, trial status, memberships/packages, receipts, attendance and coach-approved progress updates.
10. **Support and retention:** parents can ask questions, update permitted details, manage consent and request help or corrections.

This is a target journey, not proof that authentication, payment, WhatsApp, email or a parent portal is integrated. Until those integrations are built and tested, use clearly labelled manual or local-only workflows and do not imply a confirmed booking or payment.

## 6. Functional requirements

### 6.1 Public website and programme discovery

- Responsive, QR-friendly pages with accessible navigation and readable mobile layouts.
- Separate U8 and U10 programme pages.
- Plain-language programme, schedule, venue, coach and price information.
- Clear trial, booking, cancellation, refund and contact instructions.
- No fabricated testimonials, affiliations, availability or outcome claims.
- Every public statement must have an owner and a verification source.

### 6.2 Booking and capacity

- A single authoritative schedule and capacity source.
- Server-side validation of programme eligibility, session status, capacity and booking state.
- Concurrency-safe reservation so two parents cannot claim the last place.
- Explicit states such as requested, pending payment, confirmed, cancelled, attended, no-show and refunded.
- Idempotency keys for create, payment and refund operations.
- Clear expiry for unpaid holds; no indefinite phantom reservations.
- Audit trail for administrative overrides.

### 6.3 Parent and child records

- Separate parent/guardian identity from child participant profiles.
- Record guardian relationship and authority to consent.
- Collect only fields required for programme delivery, safety and lawful administration.
- Restrict child data to assigned staff with a legitimate need.
- Support correction, export, retention and deletion workflows subject to legal and safeguarding retention duties.
- Never place child names, contact details, health notes, photos or attendance in public logs, prompts, sample data or analytics.

### 6.4 Consent, safeguarding and incidents

- Versioned consent records with who consented, what was shown, purpose, timestamp and withdrawal status.
- Separate permissions for participation, emergency contact, photography/video, marketing and third-party sharing.
- A safeguarding policy, named human safeguarding lead, escalation path and incident record process must exist before public operations.
- Incident records must be access-controlled and retained according to an approved policy.
- AI cannot determine whether a safeguarding report is credible, close an incident, contact a child independently or replace human escalation.
- Emergency contacts and relevant safety information must be accessible to authorised staff when operationally necessary.

### 6.5 Attendance and progress

- Coach- or authorised-staff-confirmed attendance.
- Progress notes use observable, constructive, age-appropriate language.
- Parents see only their own child's approved information.
- AI may draft summaries from authorised notes, but a coach reviews them before release.
- Never infer medical, psychological or sensitive traits from performance or attendance.

### 6.6 Payments, memberships and commerce

- Product catalogue and pricing are Founder-controlled.
- Payment-provider integration, if approved, must use server-side verification, signed webhook validation, idempotency and reconciliation.
- Never store raw card details.
- Receipts must correspond to verified provider transactions.
- Refunds, chargebacks, price changes, membership pauses and cancellations require defined human policies and audit records.
- No test, demo or AI agent may charge a real customer or create a live payment.

### 6.7 Coaches, venues and partnerships

- Coach profiles and qualification claims must be verified by a responsible human before publication.
- Venue availability, capacity, access, equipment and safety arrangements must be confirmed before sessions are listed.
- School/community proposals must identify scope, responsibilities, safeguarding, insurance, venue, fees and cancellation terms.
- Partnership commitments, sponsorship acceptance and contract signatures require Founder approval.
- AI may draft proposals and compare options; it cannot represent that a partner has agreed.

### 6.8 Communications

- Transactional and marketing messages must be distinct.
- Record channel, recipient, purpose, consent basis, template/version and delivery result.
- Do not message children directly as a default; communicate through the parent/guardian unless a documented, approved policy says otherwise.
- Bulk campaigns and external broadcasts require explicit Founder approval for each campaign.
- No AI-generated message may claim a booking, payment, partnership or result that the system has not verified.

## 7. Non-functional requirements and trust boundaries

### Security and privacy

- Follow Singapore's Personal Data Protection Act (PDPA) obligations and obtain qualified legal advice for the final operating model.
- Use data minimisation, purpose limitation, access control, encryption in transit and at rest, secure secrets management and auditable administrative access.
- Define retention, deletion, backup, breach response and data-subject request procedures before launch.
- Never commit secrets, production credentials or real family data.
- Use synthetic fixtures with unmistakable test identifiers.

### Reliability and integrity

- Booking and payment state changes must be atomic, idempotent and auditable.
- Fail closed when capacity, payment or identity state cannot be verified.
- Do not treat a model response, UI state, screenshot or self-reported agent message as proof.
- Keep append-only audit evidence for material state transitions.
- Restore and backup procedures must be tested before relying on the service.

### Accessibility and usability

- Mobile-first responsive design, keyboard access, visible focus, semantic labels and clear error messages.
- Use plain language and avoid pressure-based sales design.
- Make prices, trial conditions, cancellation rules and data use easy to find.

## 8. Data model — conceptual only

A future implementation may require these entities (names are illustrative, not a committed schema):

- `guardians`: authenticated adult identity and contact preferences.
- `participants`: child profile, age band and minimal operational attributes.
- `guardian_participants`: relationship and authority.
- `programmes`: U8/U10 and approved programme definitions.
- `sessions`: venue, coach, schedule, capacity and status.
- `bookings`: guardian, participant, session, status and idempotency key.
- `payments` / `refunds`: provider references, amount, currency and verified state.
- `memberships` / `packages`: entitlement and usage ledger.
- `consents`: versioned purpose-specific consent evidence.
- `attendance`: coach-confirmed attendance.
- `progress_notes`: coach-authored and parent-visible status.
- `coaches` / `venues` / `partners`: verified operational records.
- `communications`: approved template, channel, consent and delivery evidence.
- `incidents`: restricted safeguarding and safety records.
- `audit_events`: append-only material state changes.

Do not create a production database from this conceptual model without a reviewed migration, access-control design, retention policy and tests.

## 9. System white paper — DND operations through Vantelune

Vantelune is the coordination and evidence layer, not the source of truth for every business fact. DND's future authoritative systems must own schedules, payment state, consent, participant records and attendance. Vantelune may create and assign bounded work around those systems, but it must not manufacture state.

### Operating loop

1. **Objective:** Founder states a business outcome (for example, prepare an approved U8 trial-session launch).
2. **Decomposition:** Muse/LOTUS turns the objective into finite tasks, owners, dependencies, risk and acceptance criteria.
3. **Challenge:** ELON Challenger checks assumptions, scope, cost, safety, distribution and failure modes. This is a role name for a critical review function, not a claim of affiliation or impersonation.
4. **Execution:** CTO/Builder implements only the approved scope in a local or explicitly authorised environment.
5. **Evidence:** executor attaches exact files, commands, results, logs, test data provenance and reproduction steps.
6. **Independent audit:** Independent Auditor reviews the exact revision and reruns checks with separate permissions where available.
7. **Correction:** failed work returns to the Builder with a specific defect. Maximum three fix attempts per bounded task; after the third failure it is marked blocked/dead-lettered and escalated.
8. **Founder gate:** human approval is required for any external, financial, legal, child-safety, public or irreversible action.
9. **Release:** a GitHub draft PR is the default engineering handoff. Merge and deployment happen only under the repository's approval policy.
10. **Learning:** record what worked, failed, changed and remains unverified. Do not rewrite the evaluator to make a failed task pass.

### Role boundaries

| Role | Responsibility | Cannot do |
|---|---|---|
| Founder / Owner | Direction, risk acceptance and explicit approvals | Delegate ultimate accountability |
| Muse / LOTUS coordinator | Objective decomposition, prioritisation, assignment and reporting | Self-approve consequential work |
| CTO / Builder | Implement scoped work and provide reproducible evidence | Change evaluator, bypass safety or claim unrun tests |
| ELON Challenger | Challenge assumptions and propose stronger alternatives | Authorise spending, launch or public claims |
| Independent Auditor / Critic | Inspect exact revision, rerun tests, verify claims and report defects | Modify the implementation under review or approve its own changes |
| Human coach / safeguarding lead | Child-facing professional judgement and safety escalation | Delegate professional judgement to AI |

The names describe functional roles. They do not imply that separate autonomous agents are currently deployed or that any named public figure participates.

## 10. Bounded autonomous CTO execution protocol

Every task must have:
- Unique ID and idempotency key.
- Owner and reviewer.
- Objective and business value.
- Scope and explicit non-goals.
- Dependencies and permitted tools.
- Acceptance criteria and test plan.
- Risk classification and required approvals.
- Maximum attempts: **three**.
- Evidence location and exact commit SHA.

### State machine

`PROPOSED → APPROVED → READY → WORKING → VERIFYING → VERIFIED`

Alternative terminal or hold states: `BLOCKED`, `FAILED`, `REJECTED`, `CANCELLED`. Only a human may approve a Founder-gated action. No status may be advanced by an agent's narrative alone.

### Build/verify rules

- Search the repository, open issues, current PRs, docs and tests before implementation.
- Reuse existing architecture; do not create duplicate foundations.
- Prefer small, reversible commits and focused tests.
- Run tests and typecheck from a clean checkout where possible.
- Auditor checks the exact commit SHA, not a moving branch.
- If a check cannot run, report it as unverified and block release.
- After three unsuccessful fix attempts, stop, preserve logs and escalate.
- Do not change scoring criteria, test assertions or policy gates merely to obtain a pass.
- Produce a draft PR containing the problem, scope, diff summary, exact test commands/results, risks, limitations and rollback notes.
- Do not merge, deploy or communicate publicly unless the required human approval is present.

## 11. Founder approval matrix

| Action | Default | Required approval |
|---|---|---|
| Local development with synthetic data | Allowed | Existing repository policy |
| Unit tests and local simulations | Allowed | Existing repository policy |
| Read-only research and draft documents | Allowed | None beyond task scope |
| Public website or production deployment | Blocked | Explicit Founder approval per deployment |
| Real payment, refund, price change or paid resource | Blocked | Explicit Founder approval per action |
| Customer/parent broadcast or marketing campaign | Blocked | Explicit Founder approval per campaign |
| New partnership, sponsorship or contractual commitment | Blocked | Explicit Founder approval |
| Production credentials or live personal data | Blocked | Explicit Founder approval and security review |
| Child-facing decision, safeguarding incident or emergency | Human-led | Qualified responsible human; AI cannot approve |
| Change to safety, privacy, consent or approval guard | Blocked | Founder and relevant human specialist review |

Approval must be explicit, scoped, attributable, time-bounded where appropriate and recorded. A chat statement such as "do everything" does not waive individual gates.

## 12. Launch phases and exit criteria

### Phase 0 — governance and validation
- Confirm programme definitions, coaching and safeguarding ownership.
- Confirm price, trial policy, venues, schedule, capacity and cancellation terms.
- Review PDPA notice, consent, retention and incident handling.
- Exit only when the Founder approves the operating policies.

### Phase 1 — parent discovery and enquiry
- Publish accurate U8/U10 information and contact route.
- Measure enquiries and response quality.
- Do not collect unnecessary child data.
- Exit when parent journey and safeguarding content are reviewed.

### Phase 2 — trial and booking operations
- Implement authoritative availability, booking states and capacity locking.
- Test duplicate submissions, concurrent last-seat attempts, cancellations and no-shows.
- Begin with controlled staff-supervised operation.
- Exit only after end-to-end tests and human operational sign-off.

### Phase 3 — parent portal and verified payments
- Add authentication, guardian/participant access separation, consent, payment verification, receipts and communications.
- Test access isolation, webhook signatures, idempotency, refunds and reconciliation.
- Exit only after security/privacy review and Founder approval.

### Phase 4 — academy network operations
- Add coach workflows, attendance, approved progress updates, venue management, camps and tournaments.
- Add school/community and sponsor workflows only with approved agreements.
- Exit only after operational readiness and safeguarding review.

### Phase 5 — measured growth
- Evaluate retention, attendance, parent satisfaction, coach utilisation, capacity, contribution margin and acquisition cost from real data.
- Scale only when safety, quality and unit economics support it.
- No growth target overrides child welfare or verified evidence.

## 13. Metrics and evidence

Potential metrics (not current results):
- Enquiry-to-trial and trial-to-paid conversion.
- Attendance, repeat attendance and retention by programme.
- Capacity utilisation and waitlist accuracy.
- Parent response time and satisfaction.
- Coach utilisation and session quality.
- Incident rates and time to human escalation.
- Refund/cancellation rate and payment reconciliation accuracy.
- Contribution margin by programme, camp and merchandise category.

Every metric must define its numerator, denominator, time window, source and owner. Do not publish child-level or small-cohort metrics that could identify a participant. Do not treat generated content or estimates as observed results.

## 14. Test and verification catalogue

Use synthetic data only. Required tests before launch include:

- Programme age-band boundary and eligibility validation.
- Capacity race and duplicate booking prevention.
- Idempotent booking, payment, refund and webhook processing.
- Unpaid hold expiry and cancellation/refund transitions.
- Guardian-to-child access isolation and unauthorised staff access denial.
- Consent versioning, withdrawal and purpose separation.
- Child data redaction from logs, prompts, analytics and exports.
- Coach assignment and venue availability validation.
- Attendance edit audit and progress-note approval.
- Safeguarding incident access restrictions and human escalation.
- Communication consent, recipient validation and broadcast approval.
- Backup restore and audit-chain integrity.
- Accessibility and mobile browser smoke tests.
- Failure injection: provider timeout, stale availability, duplicate webhook, database outage and partial communication delivery.

A test pass proves only the tested software behaviour. It does not prove coach quality, venue safety, regulatory compliance, safeguarding effectiveness or real-world service outcomes.

## 15. Known unknowns requiring Founder / specialist decisions

This document intentionally does not invent:
- Exact class schedules, venues, capacities, coach names or coach qualifications.
- Final age eligibility, curriculum, coach-to-child ratios and assessment criteria.
- Current public price, trial conditions, package terms, refunds and tax treatment.
- Insurance, safeguarding policy, emergency procedures and responsible officers.
- Final identity, payment, messaging and hosting providers.
- Data retention periods, privacy notice wording and legal basis for each processing purpose.
- School, community, sponsor and venue agreements.
- Merchandise suppliers, inventory, fulfilment and returns policy.

These are decision records to close before the relevant capability is advertised or activated.

## 16. Release checklist

- [ ] Business owner has approved programme and price facts.
- [ ] Qualified human coaching and safeguarding leads have approved child-facing operations.
- [ ] Venues, coaches, schedules and capacity are verified.
- [ ] Privacy notice, consent, retention and access controls are reviewed.
- [ ] Booking/payment/communication integrations are tested in sandbox.
- [ ] Security, accessibility, failure and recovery tests pass.
- [ ] Independent Auditor verifies the exact release commit.
- [ ] Founder explicitly approves public deployment and any live commercial action.
- [ ] Public copy contains no unsupported claims.
- [ ] Rollback, incident response and parent support processes are ready.

**Current truth:** this is a planning specification. It is not evidence that the DND Basketball SG website, parent portal, bookings, payments, academy operations or integrations are implemented or deployed.
