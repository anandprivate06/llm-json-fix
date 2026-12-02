# Security policy

## Supported versions

Only the latest released minor version receives security fixes while the project is below 1.0.

## Reporting a vulnerability

Please do **not** open a public issue. Use GitHub's private vulnerability reporting
("Report a vulnerability" on the repository's Security tab). If that is unavailable, contact the
maintainer at hello@vexlari.tech.

Include a minimal input that reproduces the problem, the version, and the impact you observed.
You can expect an acknowledgement within 7 days. Please allow a fix to ship before disclosure.

## Threat model

This library parses **untrusted text** (LLM output). Issues we treat as security bugs:

- Inputs that make parsing take super-linear time or unbounded memory (denial of service).
  Defaults: 10,000,000 characters (`maxLength`) and 512 levels of nesting (`maxDepth`).
- Prototype pollution or any way for input to change objects other than the returned value.
- The CLI reading or writing files other than the ones named on the command line.

## Data handling

The library performs no network requests, writes no files and collects no telemetry. `withRetry`
passes the model's output and validation messages only to the `call` function you provide.
