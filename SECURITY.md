# Security Policy

## Supported Versions

Arcon is an actively developed experimental project. There is no formal
long-term support schedule and no released stable versions at this time.

The actively maintained development branch is `main`. Security work is
focused on the current state of `main`; older historical states are not
individually supported.

## Reporting a Vulnerability

Please do **not** disclose security vulnerabilities in public GitHub
issues, discussions, or pull requests.

Use GitHub's private vulnerability reporting mechanism:

https://github.com/vmDeshpande/Arcon-new/security/advisories/new

If private vulnerability reporting is not available for this repository,
contact the repository maintainer privately through an available GitHub
contact method (for example, the GitHub profile associated with the
repository owner). Do not route sensitive security reports through public
issue threads.

## What to Include

When reporting, please provide as much of the following as possible:

- A clear description of the vulnerability.
- The affected component (for example, Persona file access, Tool
  Execution Engine, language integration, Python worker).
- Steps to reproduce the issue.
- The potential impact and any exploit scenario.
- The version or commit hash of the affected code.
- Relevant logs or output, with sensitive information and private data
  removed.

## Scope

Security research on Arcon should focus on, but is not limited to:

- Persona file access and filesystem path traversal.
- Unauthorized Persona modification or approval bypass.
- Model-driven tool execution and its authorization boundaries.
- Prompt injection through retrieved lore, documents, or persona context.
- Sensitive cognitive-memory leakage.
- Cloud-provider data transmission (if optional providers are used).
- Python worker boundaries and its NDJSON protocol interface.
- Dependency vulnerabilities in the Node.js or Python dependency trees.

## Disclosure Expectations

Coordinated private disclosure is preferred. We ask that researchers:

- Give us reasonable time to investigate and respond before public
  disclosure.
- Not publish exploit details before a fix or a coordinated disclosure
  agreement is in place.
- Test only against systems they own or have explicit permission to test.

We cannot promise a fixed response time because this is an experimental,
volunteer-developed project. We will acknowledge receipt where possible
and work toward a fix or coordinated disclosure as capacity allows.

## Scope Exclusions

The following are out of scope for vulnerability reports:

- Issues requiring physical access to the host machine.
- Issues that require compromising the local development environment
  before Arcon code executes.
- General disagreements with architectural or design decisions that do
  not constitute a security vulnerability.

## Acknowledgements

Security researchers who follow this policy will be acknowledged in any
security advisory published for their report, if they wish to be
acknowledged.