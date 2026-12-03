# Careledger — Product Vision

> This is the end goal for the project, recorded as written by the project owner.
> Don't edit it to match the code. Track progress in [ROADMAP.md](ROADMAP.md) instead.

---

Careledger — From hospital paperwork to a usable patient record

Hospitals and clinics run on information, but much of it arrives as PDFs, scans, referrals, lab reports, handwritten forms, emails, and conversations. Staff then retype or copy that information into digital systems. That repetitive work consumes time, creates opportunities for mistakes, and can leave important details scattered across multiple records.

Careledger is a proposed AI-assisted operations platform that helps hospital teams turn incoming patient information into organized, reviewable records—with people in control of what gets saved.

## The product

A shared workspace for the people who handle patient information: reception and intake staff, nurses, doctors, and records teams. It would accept information from the hospital's existing channels, extract and organize what it can, and prepare updates for staff to review rather than asking them to enter every field from scratch.

The goal is not to replace clinical judgment or force a hospital to abandon its current systems. It is to reduce the manual steps between receiving information and having it accurately recorded where the care team needs it.

## How it could work

1. Information arrives. Staff upload or receive a referral, report, scan, form, or other patient document.
2. AI reads and sorts it. The platform identifies the document type and extracts likely details such as patient identifiers, dates, medications, test results, and referring provider.
3. The platform checks for a match. It looks for the right patient and flags uncertainty or possible duplicate records rather than guessing.
4. Staff review a draft. Each extracted item is shown with its source, so the reviewer can compare it with the original document and correct mistakes.
5. Approved information is routed. Once reviewed, the information can be added to the appropriate patient record or sent to the next team's work queue.
6. The system keeps a trail. It records what came in, what AI proposed, who reviewed it, and what was ultimately saved.

Over time, similar assistance could support registration, nurse handoffs, visit preparation, and clinical documentation. Those should be added only after the initial workflow proves safe and useful.

## The opportunity and the distinction

AI documentation, medical-document extraction, and administrative workflow automation already exist in the market. For example, some products focus on converting faxes and referrals into structured intake data, while others draft clinical notes or automate particular hospital tasks. CoOrdio Capture describes document classification, extraction, validation, and routing; HCA Healthcare describes a generative AI tool for nurse handoffs.

So Careledger should not pitch itself as "the first AI medical records platform." A stronger, more credible opportunity is to build a staff-centered information workflow that connects intake, records review, and handoff across roles, especially for organizations whose current processes still depend on manual work and disconnected tools. Whether that is underserved—and for which hospitals—needs validation with potential customers.

## How the business could start

Begin with one costly, frequent workflow, such as processing incoming referrals or adding outside reports to a patient chart. Work with a small number of clinics or hospital teams to measure how long the process takes today, where errors and delays occur, and whether staff trust AI-assisted drafts.

A pilot should track practical outcomes:

- Staff time per document or patient intake
- How often the AI extraction needs correction
- Missing or mismatched patient information
- Time from receiving a document to making it available to the care team
- Staff adoption and satisfaction

If the first workflow saves measurable time without increasing errors or review burden, Careledger can expand to additional document types and roles. Revenue could come from a hospital or clinic subscription, with pricing based on facility size or document volume; that model should be tested with buyers rather than assumed.

## What the current project is

The code you shared is an early MVP foundation: a React dashboard for patients, visits, documents, and doctors, with a NestJS API and an account sign-in/create-account flow. It is not yet the full Careledger product described above: the AI intake, review-and-approval workflow, hospital integrations, and validated access controls still need to be designed and built.
