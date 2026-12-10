---
category: security
audience: users, operators
area: dependencies
action: none
breaking: false
---


SeerrNG now requires patched Node.js 22.24.0 or 24.24.0; production
images and packages use 24.24.0. Updated minimatch, css-what, docs glob
and protobufjs to address CVE-2026-141514, CVE-2026-141399, CVE-2026-141400,
CVE-2026-141401, CVE-2026-144291, CVE-2026-137193 and CVE-2026-137194.
Daily scans block fixable medium and higher container findings.
