@echo off
rem Copy this file to tools\sign.config.bat and fill in your own values.
rem tools\sign.config.bat is gitignored: your certificate path and password never go into the repository.
set "ZXPSIGNCMD=C:\path\to\ZXPSignCmd.exe"
set "CERT=C:\path\to\your-certificate.p12"
set "CERT_PASSWORD=your-certificate-password"
rem Timestamp server, so the signature stays valid after the certificate expires.
set "TSA=http://timestamp.digicert.com"
