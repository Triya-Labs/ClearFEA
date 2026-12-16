# Security policy

ClearFEA runs other people's STEP files through large native code (OpenCASCADE, Gmsh, CalculiX) and keeps each user's projects private, so a weakness in it matters. Thank you for reporting one privately.

## How to report

Please do not open a public issue, discussion or pull request for a vulnerability. Report it in one of two ways:

- On GitHub: the repository's **Security** tab, **Report a vulnerability** ([open the form](https://github.com/Triya-Labs/ClearFEA/security/advisories/new)). Only you and the maintainer see it.
- By email to [security@clearfea.com](mailto:security@clearfea.com), with "Security" in the subject.

## What to include

- What the weakness is and what someone could do with it
- The version: a release tag or the commit of `main` you tested
- Steps to reproduce it, with a model of your own or a simple shape made for the purpose, never someone else's geometry or results
- Anything you have already tried, and how to reach you

## What happens next

You get an acknowledgement within 7 days. The maintainer then confirms the weakness or explains why it is not one, keeps you informed while it is fixed, and publishes a GitHub security advisory once the fix is on `main`, crediting you if you want to be named. Please keep the details private until then.

## Scope

In scope: the code in this repository. That is the web app, the API and its data-access layer, sign-in, the worker and the meshing engine inside it, the compute manager and its job containers, the infrastructure scripts and the workflows. Examples of what to report: one user reading or changing another user's records or files, a STEP file or setup that escapes a job's container or reaches another job's files, a share link or visitor route that opens more than it should, and a secret that a workflow could leak.

Out of scope:

- Denial of service: flooding a server with requests, uploads or jobs
- Social engineering, phishing, and physical attacks on anyone
- A weakness in CalculiX, Gmsh, OpenCASCADE or another bundled program that ClearFEA's use of it does not make worse: please report it to that project
- How a particular server is run by its operator (its sign-in settings, its hosts, its pages): please report it to that operator. A weakness in this code that any server would share is in scope.

## Safe harbour

Research done in good faith under this policy is welcome, and the maintainer will not take or support legal action against it: test against a server of your own (`make dev` starts one) or with accounts of your own, never read, change or delete data that is not yours, stop and report as soon as you find a way in, and give the maintainer reasonable time to fix the weakness before you disclose it.
