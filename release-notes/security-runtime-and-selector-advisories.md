### Security

- **Security:** Raise the supported Node.js minimums to patched 22.24.0 and 24.24.0; production images, packages, and CI use Node.js 24.24.0 with the December 9, 2026 security fixes.
- **Security:** Update `minimatch` to 11.0.10, `css-what` to 8.1.0, docs `glob` to 14.0.6, and the duplicate detector's `protobufjs` to 7.6.6 to address CVE-2026-141514, CVE-2026-141399, CVE-2026-141400, CVE-2026-141401, CVE-2026-144291, CVE-2026-137193, and CVE-2026-137194.
- **Security:** Run dependency and container vulnerability scans daily; the container scan now blocks fixable medium, high, and critical findings.
