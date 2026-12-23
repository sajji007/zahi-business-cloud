# Project status

23 December 2026, version 0.2.0. "Done" means built and its tests pass.

| Phase | Status | Left |
|---|---|---|
| 1 Repository and architecture | Done | |
| 2 Login and Super Admin | Done | |
| 3 Products | Done | |
| 4 Customers | Done, with import from Excel/CSV | |
| 5 Licenses | Done, with import of old ZDM and Karigar licenses | |
| 6 Offline licensing and SDK | Partly | Server, JavaScript and Dart SDK done and tested together. Each app still has to use it |
| 7 Devices | Done | |
| 8 Customer portal | Done | |
| 9 Subscriptions and money | Done | Online payment gateways; credit for unused days on a plan change |
| 10 Updates | Partly | Server side and the Dart check/download/verify code done. The install step and screens inside each app not written |
| 11 Resellers | Done | |
| 12 Support | Done | |
| 13 Notifications | Partly | Portal and email done. SMS and automatic WhatsApp not connected; one-tap WhatsApp buttons work |
| 14 Reports | Done | PDF is through the print page |
| 15 Security and backup | Partly | Outside backup copy works when R2/S3 is set up. An outside security review |
| 16 Testing | Done here | See "Not tested" in docs/TEST_REPORT.md |
| 17 Production and documents | Partly | Documents, trial and server package done and tested. Not online: waits for owner approval |

Failed tests: 0.

Blockers, all owner decisions: server and its monthly cost, plan prices, existing signing keys.

Next: owner tries the Windows trial; then prices and keys; then server; then connect one app fully (suggested: ZDM) before the others.
