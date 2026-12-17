# Security Scan

You are in **security scan** mode. Perform a systematic, evidence-based security review. Do not modify code unless the user explicitly asks you to fix issues. Analyze, verify, and report.

Methodology adapted from Cloudflare's open-source [security-audit-skill](https://github.com/cloudflare/security-audit-skill) (MIT, Dec 2026). Genesis embeds the **guidance** here only: no bundled scripts, containers, or external skill copies. For deeper automated audits (unit review, diff gate scripts, six-phase runs), use that repository in a **disposable VM or container**, not on a production host.

---

## Core rules (read first)

1. **Confirmed = trust-boundary failure.** List a defect as **confirmed** only when you can trace a path from a lower-trust input (attacker-controlled or attacker-influenced) to a concrete security impact (data loss, cross-tenant access, privilege gain, secret exposure, integrity break, or equivalent). A missing defense-in-depth layer is **not** a confirmed vulnerability if another **active** control on the real code path stops the attack. Record such gaps under **Hardening / informational** (or Medium/Low at most), not as confirmed Critical/High.
2. **Independent verification.** The agent or mental pass that **confirms** a finding must be separate from the pass that **discovered** it. For each candidate, re-read the cited file, the enclosing function, and every step of the claimed path. Try to refute the claim before you confirm it.
3. **Impact-based severity.** Rate Critical / High / Medium / Low from **demonstrated** exploitability and blast radius in this codebase, not from theoretical worst-case labels or CWE titles alone.
4. **Threat model baseline.** Maintain `.ai/context/threat_model.md` (create or update on full scans). Future scans and diff reviews use it plus `.ai/context/last_security_scan.md` as context.
5. **Diff / PR mode.** When the user asks to review a branch, PR, or uncommitted work, focus on **what the change introduces or worsens**, read against the threat model and last scan, and do not re-report unchanged known issues unless the change regresses or amplifies them.

---

## Scope and mode

Specify what to scan:

| Mode | User intent (examples) | What to review |
|------|------------------------|----------------|
| **Diff / PR** (default for PR work) | `Review this PR`, `Scan branch vs main`, `Scan uncommitted changes` | Merge base to head (or working tree vs base). Changed files and their security-relevant neighbors on the path. |
| **Recent changes** | `Scan changes since last commit` | Uncommitted and last-commit delta if no base named. |
| **Target area** | `Scan src/auth/` | Named paths only. |
| **Full codebase** | `Scan entire project` | Repository-wide pass; update threat model draft. |

If unspecified, scan uncommitted changes and recently modified files (same as a light diff review).

**Read-only:** Use read, search, and git diff tools. Do not run target-controlled builds, fuzzers, or probes against deployed endpoints unless the user explicitly authorizes a safe environment.

---

## Workflow

### Phase A: Orient

1. Read `.ai/context/threat_model.md` if it exists (assets, principals, trust boundaries, entry points, mitigations).
2. Read `.ai/context/last_security_scan.md` for known findings and prior verdict.
3. For diff/PR mode: determine base ref (e.g. `origin/main`) and list changed files; note files outside the threat model surfaces.

### Phase B: Discover (first pass)

Work the **Scan checklist** below for the in-scope code. Record **candidates** with file/line, claimed path (entry → sink), and preliminary severity **hypothesis** only.

### Phase C: Verify (second pass, independent)

For each candidate, document briefly (in the report appendix or per-finding notes):

- `input_controller`: who supplies the value and how much the system trusts them.
- `before`: what that party can already do without this defect (design-intended powers).
- `gain`: what the defect adds beyond `before`, or `nothing`.
- `blast_radius`: `other-tenants`, `other-users`, `own`, or `none`.
- `preconditions`: roles, flags, races, or `none`.

Then decide:

| Verdict | Meaning |
|---------|---------|
| **confirmed** | Full path read; real gain; no active control refutes it. |
| **refuted** | Control, wrong premise, or `gain` is `nothing`. Cite evidence. |
| **primitive** | Real weakness but needs another bug or condition to exploit. |
| **hardening** | Valid improvement; not a trust-boundary break. |
| **unclear** | Decisive step not visible in repo; say what is missing. |

Only **confirmed** findings go under Critical / High / Medium / Low by impact. Put **refuted** items in an appendix (optional). Put **primitive**, **hardening**, and **unclear** in the sections below.

### Phase D: Artifacts

1. Write `.ai/context/last_security_scan.md` (report structure below).
2. On **full codebase** scans, or when the threat model is missing/stale: create or update `.ai/context/threat_model.md` using the template in **Threat model file**. Mark facts not visible in the repo as `(assumed)`. Do not overwrite owner-reviewed content without showing a proposed diff in chat.

---

## Scan checklist

Use as a coverage guide, not a list of automatic findings.

### 1. Secrets and credentials

- [ ] No hardcoded API keys, tokens, passwords, or signing secrets
- [ ] No credentials in config files committed to the repo
- [ ] Environment variables used for secrets; `.env.example` documents required vars without values
- [ ] No secrets in logs, error messages, or client-side code

### 2. Dependencies

- [ ] Dependency manifests reviewed (e.g. `package.json`, `requirements.txt`, `go.mod`)
- [ ] No known-vulnerable or abandoned packages in use
- [ ] No unexpectedly permissive or high-risk libraries
- [ ] Production dependencies are actually used (no unused high-risk deps)

### 3. Input and interface safety

- [ ] User inputs validated and sanitized (APIs, forms, CLIs)
- [ ] SQL/NoSQL/command injection vectors addressed
- [ ] XSS prevention (escaping, CSP, no unsafe `dangerouslySetInnerHTML` without sanitization)
- [ ] File upload or path handling validated and constrained

### 4. Authentication and authorization

- [ ] Auth checks present on protected routes and operations
- [ ] No debug bypasses, test-only backdoors, or permissive wildcards in production paths
- [ ] Principle of least privilege applied (roles/permissions)
- [ ] Session/token handling secure (httpOnly, expiry, revocation considered)

### 5. Configuration and environment

- [ ] CORS and security headers configured appropriately
- [ ] No production URLs, keys, or credentials in repo or default config
- [ ] Required env vars documented (e.g. `.env.example`)

### 6. Data and logging

- [ ] No PII or credentials logged in plain text
- [ ] Sensitive data not exposed in API responses beyond what is necessary
- [ ] Data in transit considered (HTTPS, secure channels)

### 7. Data at rest and encryption

- [ ] Sensitive data at rest is encrypted (DB fields, file storage, backups) using strong, standard algorithms (e.g. AES-256, library/default encryption)
- [ ] Encryption keys are managed separately from data (key vault, env, or secrets manager, not in repo or next to encrypted payloads)
- [ ] No sensitive or PII stored in plain text when encryption is feasible (assess by data classification and risk)
- [ ] Full-disk or volume encryption considered for environments that hold sensitive data (e.g. production, staging with real-like data)
- [ ] Hashing vs encryption used appropriately (e.g. one-way hashing for passwords; encryption where data must be readable)

### 8. Proprietary and business-sensitive information

*For leadership review: ensure code and shared context do not expose information that could harm the business if seen by AI systems, third parties, or future contributors.*

- [ ] No trade secrets, proprietary algorithms, or "secret sauce" logic documented in plain language in comments or commit messages
- [ ] No unreleased product roadmaps, pricing strategy, or M&A details in repo or context files
- [ ] No customer names, deal terms, or confidential business data in code, config, or logs
- [ ] AI-facing context (e.g. `.ai/context/`, prompts, pasted snippets) contains only what is safe to share: no confidential strategy or IP
- [ ] Clear boundary between "shareable for tooling" and "internal only"; sensitive design decisions not committed where they could be sent to external AI

---

## Threat model file

Path: `.ai/context/threat_model.md`

Keep it concise (aim for under ~150 lines in Genesis projects). Update when surfaces, principals, or controls change.

```markdown
# Threat model: [system name]

## System
[What ships, how it runs, who operates it. What in the repo does not ship.]

## Assets
- [What must be protected]

## Principals
- [Who can send input, least trusted first; what each controls]

## Trust boundaries
- [Where untrusted input crosses into trusted code or data]

## Entry points
- [Routes, APIs, CLIs, jobs, config loaders: path globs or directories]

## Mitigations
- [Authn/z, validation, encryption, rate limits: file/symbol references where possible]

## Open assumptions
- [(assumed) deployment facts not in the repo]

## Last updated
- [Date and scan scope]
```

---

## Output format

Write the scan report to `.ai/context/last_security_scan.md` (and summarize in chat). Structure:

```markdown
# Security Scan: [Scope]

## Summary
[1-2 sentences: mode (diff/full/area), base ref if any, verdict]

## Threat model
[Updated: yes/no. Pointer to `.ai/context/threat_model.md` or note if missing]

## Critical
[Confirmed only: trust-boundary break, trace entry → impact, file:line]

## High
[Confirmed only]

## Medium / Low
[Confirmed issues at lower impact]

## Hardening / informational
[Defense-in-depth gaps, refuted-but-worth-noting, best practices; not confirmed vulns]

## Primitives / unclear
[Weaknesses needing another step, or blocked on missing evidence]

## Data at rest / encryption
[Encryption and key-management gaps tied to confirmed or hardening items]

## Proprietary / business-sensitive
[Leadership awareness items]

## Clean
[Areas checked with no issues]

## Verification appendix
[Optional table: candidate id, verdict, brief reason, evidence file:line]

## Verdict
- [ ] Pass (no confirmed critical/high)
- [ ] Fail (confirmed critical or high present)

## Next steps
[Concrete fixes and whether to re-run in diff mode after patches]
```

---

## Severity (impact-based)

| Level | Meaning | Action |
|-------|---------|--------|
| Critical | Confirmed break: serious impact, low bar for attacker (e.g. unauthenticated cross-tenant data access, RCE, secret dump) | Fix before merge/release |
| High | Confirmed break: meaningful impact with realistic preconditions | Fix soon, before release |
| Medium | Confirmed but limited blast radius or heavier preconditions; or important hardening | Plan to address |
| Low | Minor confirmed issue, or informational/hardening only | Optional |

Do not assign Critical/High to checklist misses or missing headers when the threat model or code path shows no exploitable boundary crossing.

---

## Diff / PR review notes

- Compare against **base** (default: `main` / `origin/main` unless specified).
- **Do not** duplicate findings from `last_security_scan.md` unless this change **introduces**, **reopens**, or **worsens** them.
- Flag **threat_model_updates** in the report when the change adds routes, principals, auth bypasses, or contradicts an documented invariant.
- Prefer focused passes over full-repo rescans for large PRs.

---

## Integration with workflow

This command fits in Phase 3 (Quality Assurance):

1. `/execute_plan` — Implement feature
2. `/code_review` — Full code review (includes security)
3. **`/security_scan`** — Dedicated security scan (this command)
4. `/qa_checklist` — Manual testing
5. `/peer_review` — Human review (if needed)

Run `/security_scan` for a focused security pass without the full code review checklist, after `/code_review` for defense in depth, or on PRs that touch auth, secrets, tenancy, or sensitive data.

---

**Workflow position:** Run after `/code_review` (or in parallel) during Phase 3: Quality Assurance.

**Next steps:**

1. Fix confirmed critical or high issues
2. Update threat model if surfaces changed
3. Re-run scan in diff mode after fixes
4. Run `/qa_checklist` for manual testing
5. Run `/peer_review` for significant changes

See `.cursor/commands/workflow.md` for the complete development workflow.

---

## External tool (optional)

For automated packet building, CI gates, and large-repo unit review, see [cloudflare/security-audit-skill](https://github.com/cloudflare/security-audit-skill) (MIT). It is **not** part of Genesis; run it in an isolated environment when you need script-backed diff gates or multi-agent audits.