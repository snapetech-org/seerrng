# Historical closed-PR source resolution audit

This inventory accounts for99 historically closed, unmerged PRs. Closed is not
synonymous with merged. Each entry has original-head ancestry, matching patch
identity, a concrete successor, or a reason the proposal is obsolete. PR224 was
reopened when missing behavior was found; its50-commit reconciliation and actual
recovery are documented in combined-pr-224-recovery.md. PR137 is separately
MERGED with its original contribution history retained.

The414 historically merged PRs were checked for merge-commit ancestry on main.
This inventory is an integration/resolution receipt, not a claim that ancestry
alone proves a complete security review or every live provider scenario.
Incoming PR592 and PR593 have separate review and validation records; their
status is not inferred from this historical snapshot.

The source snapshot below is 3d2bd573d1aae523da9fad8feef4639b25f321fe. Included-commit links are checked ancestors; equivalent-original-patch links identify original source and need not be ancestors.
Dependency/workflow replacements refer to this snapshot's frozen manifests and
workflows. Current owner policy supersedes old runner-routing and CodeQL updates.
No old CodeQL workflow is restored.

| PR | Disposition | Source evidence |
| --- | --- | --- |
| [PR17](https://github.com/snapetech-org/seerrng/pull/17) | superseded by current workflow | actions/create-github-app-token v3.3.0 at64ab729a6294000f5aa4a4bc0b73d1f32bc45510. [Source snapshot](https://github.com/snapetech-org/seerrng/tree/3d2bd573d1aae523da9fad8feef4639b25f321fe). |
| [PR18](https://github.com/snapetech-org/seerrng/pull/18) | superseded by current workflow | snapcore/action-publish requested214b86e5ca036ead1668c79afb81e550e6c54d40 is the current pinned action. [Source snapshot](https://github.com/snapetech-org/seerrng/tree/3d2bd573d1aae523da9fad8feef4639b25f321fe). |
| [PR19](https://github.com/snapetech-org/seerrng/pull/19) | superseded by current workflow | docker/build-push-action v7.4.0 atc3c9e263c25d99ce0380d002d59b67737d91b0dc. [Source snapshot](https://github.com/snapetech-org/seerrng/tree/3d2bd573d1aae523da9fad8feef4639b25f321fe). |
| [PR20](https://github.com/snapetech-org/seerrng/pull/20) | superseded by current workflow | pnpm/action-setup6.1.1 at73e46992e05b19abd31f2f3c20e0e7370d762115 supersedes both the requested6.0.8 and reverted6.1.0 bootstrap. [Source snapshot](https://github.com/snapetech-org/seerrng/tree/3d2bd573d1aae523da9fad8feef4639b25f321fe). |
| [PR21](https://github.com/snapetech-org/seerrng/pull/21) | obsolete action removed | No taiki-e/install-action invocation remains in .github; native GitHub CLI/toolchain setup replaces it. [Source snapshot](https://github.com/snapetech-org/seerrng/tree/3d2bd573d1aae523da9fad8feef4639b25f321fe). |
| [PR22](https://github.com/snapetech-org/seerrng/pull/22) | superseded by current workflow | eps1lon/actions-label-merge-conflict v3.1.0 at0273be72a0bbd58fcd71d0d6c02c209b50d1e5e1. [Source snapshot](https://github.com/snapetech-org/seerrng/tree/3d2bd573d1aae523da9fad8feef4639b25f321fe). |
| [PR23](https://github.com/snapetech-org/seerrng/pull/23) | superseded by current workflow | docker/metadata-action immutable dc802804100637a589fabce1cb79ff13a1411302 (v6.2.0). [Source snapshot](https://github.com/snapetech-org/seerrng/tree/3d2bd573d1aae523da9fad8feef4639b25f321fe). |
| [PR24](https://github.com/snapetech-org/seerrng/pull/24) | superseded by current workflow | actions/stale v11.0.0; review-only workflow with closing disabled. [Source snapshot](https://github.com/snapetech-org/seerrng/tree/3d2bd573d1aae523da9fad8feef4639b25f321fe). |
| [PR25](https://github.com/snapetech-org/seerrng/pull/25) | obsolete action removed | No taiki-e/install-action invocation remains in .github; native GitHub CLI/toolchain setup replaces it. [Source snapshot](https://github.com/snapetech-org/seerrng/tree/3d2bd573d1aae523da9fad8feef4639b25f321fe). |
| [PR26](https://github.com/snapetech-org/seerrng/pull/26) | superseded by current workflow | JUnit reporter action removed; test report artifacts remain in CI. [Source snapshot](https://github.com/snapetech-org/seerrng/tree/3d2bd573d1aae523da9fad8feef4639b25f321fe). |
| [PR46](https://github.com/snapetech-org/seerrng/pull/46) | original head included | [Included commit](https://github.com/snapetech-org/seerrng/commit/9756f52262e42b14eb14a1195925569a45b73935). |
| [PR55](https://github.com/snapetech-org/seerrng/pull/55) | superseded by merged contribution | [Included commit](https://github.com/snapetech-org/seerrng/commit/d9d838b19b64fda59c5b7bb564e8e6802052bead). [Merged successorPR66](https://github.com/snapetech-org/seerrng/pull/66). |
| [PR64](https://github.com/snapetech-org/seerrng/pull/64) | obsolete under explicit CodeQL-disable directive | The owner directed CodeQL to remain disabled; the old version update must not restore an invocation. [Included commit](https://github.com/snapetech-org/seerrng/commit/bac28b5d4089035588612de27b916deed3d2405b). |
| [PR74](https://github.com/snapetech-org/seerrng/pull/74) | superseded by implementation on main | [Included commit](https://github.com/snapetech-org/seerrng/commit/eba9cd0b74b1d1f2ab12aeecfc0e87821a941ee8). |
| [PR75](https://github.com/snapetech-org/seerrng/pull/75) | superseded by implementation on main | [Included commit](https://github.com/snapetech-org/seerrng/commit/becbfec227d0e6efd9d60cbf1ff4fe812fe73dc7). |
| [PR76](https://github.com/snapetech-org/seerrng/pull/76) | superseded by implementation on main | [Included commit](https://github.com/snapetech-org/seerrng/commit/535de0b528a13bf0a92c649155cb6fac1275eaa0). |
| [PR77](https://github.com/snapetech-org/seerrng/pull/77) | superseded by implementation on main | [Included commit](https://github.com/snapetech-org/seerrng/commit/ce2f43f3a796138519edb77433dfae8e81863dc8). |
| [PR78](https://github.com/snapetech-org/seerrng/pull/78) | superseded by implementation on main | [Included commit](https://github.com/snapetech-org/seerrng/commit/cdd78ab33814fbf9b3b93baca05aecca060f8fb4). |
| [PR79](https://github.com/snapetech-org/seerrng/pull/79) | all unique commits patch equivalent | [Equivalent original patch6e6752cbb](https://github.com/snapetech-org/seerrng/commit/6e6752cbb54154a241100421637a6026eca6644d). Patch identity is recorded independently of branch ancestry. [Source snapshot](https://github.com/snapetech-org/seerrng/tree/3d2bd573d1aae523da9fad8feef4639b25f321fe). |
| [PR80](https://github.com/snapetech-org/seerrng/pull/80) | all unique commits patch equivalent | [Equivalent original patchc741b1c76](https://github.com/snapetech-org/seerrng/commit/c741b1c763f3f0e7561eb9f2bf413676689cb11f). Patch identity is recorded independently of branch ancestry. [Source snapshot](https://github.com/snapetech-org/seerrng/tree/3d2bd573d1aae523da9fad8feef4639b25f321fe). |
| [PR81](https://github.com/snapetech-org/seerrng/pull/81) | obsolete under explicit CodeQL-disable directive | The owner directed CodeQL to remain disabled; the old version update must not restore an invocation. [Included commit](https://github.com/snapetech-org/seerrng/commit/bac28b5d4089035588612de27b916deed3d2405b). [Equivalent original patch1cbc77f88](https://github.com/snapetech-org/seerrng/commit/1cbc77f881825a0715676d651b8afa3d46912fe2). Patch identity is recorded independently of branch ancestry. |
| [PR82](https://github.com/snapetech-org/seerrng/pull/82) | all unique commits patch equivalent | [Equivalent original patchb6626193b](https://github.com/snapetech-org/seerrng/commit/b6626193b9287883a02b3c24c37af08a961b2bc3). Patch identity is recorded independently of branch ancestry. [Source snapshot](https://github.com/snapetech-org/seerrng/tree/3d2bd573d1aae523da9fad8feef4639b25f321fe). |
| [PR83](https://github.com/snapetech-org/seerrng/pull/83) | all unique commits patch equivalent | [Equivalent original patcha095a37d4](https://github.com/snapetech-org/seerrng/commit/a095a37d449634d309cbcbc862a06906c54e604c). Patch identity is recorded independently of branch ancestry. [Source snapshot](https://github.com/snapetech-org/seerrng/tree/3d2bd573d1aae523da9fad8feef4639b25f321fe). |
| [PR84](https://github.com/snapetech-org/seerrng/pull/84) | original head included | [Included commit](https://github.com/snapetech-org/seerrng/commit/5f9c948157fb5517106add6adcd26e62d3dd797b). |
| [PR120](https://github.com/snapetech-org/seerrng/pull/120) | superseded by qualified pnpm6.1.1 bootstrap | The reverted6.1.0 bootstrap is replaced by reviewed6.1.1; full main CI42312563943 passed with the replacement. [Included commit](https://github.com/snapetech-org/seerrng/commit/0b1fd4b3aaee5c435e47298769f1bfaf40becffd). |
| [PR163](https://github.com/snapetech-org/seerrng/pull/163) | superseded by implementation on main | The proposed validation engine is retired by the newer owner-approved implementation; existing native checks and worker budgets remain the supported path. [Included commit](https://github.com/snapetech-org/seerrng/commit/265d4696ebe870ee28ab67790ff0fd56f2ee6670). |
| [PR166](https://github.com/snapetech-org/seerrng/pull/166) | superseded by current dependency | package.json: sharp 0.35.5; frozen pnpm-lock.yaml [Source snapshot](https://github.com/snapetech-org/seerrng/tree/3d2bd573d1aae523da9fad8feef4639b25f321fe). |
| [PR167](https://github.com/snapetech-org/seerrng/pull/167) | superseded by implementation on main | [Included commit](https://github.com/snapetech-org/seerrng/commit/0980bc5d1db052f566cd97b46b98a89149a34952). |
| [PR168](https://github.com/snapetech-org/seerrng/pull/168) | superseded by implementation on main | [Included commit](https://github.com/snapetech-org/seerrng/commit/9773903dfeff38df87d1232b80548c9213b64436). |
| [PR200](https://github.com/snapetech-org/seerrng/pull/200) | superseded by implementation on main | The historical boundary fix was incorporated; the newer retirement of that validation engine supersedes restoring the old feature. [Included commit](https://github.com/snapetech-org/seerrng/commit/11ac893cf5bf51ca75fc4356ef0d706d8bc76920). |
| [PR207](https://github.com/snapetech-org/seerrng/pull/207) | superseded by merged implementation | [Included commit](https://github.com/snapetech-org/seerrng/commit/65e164533ed89c5b7afd76410037a84440fe6625). |
| [PR213](https://github.com/snapetech-org/seerrng/pull/213) | superseded by implementation on main | [Included commit](https://github.com/snapetech-org/seerrng/commit/868e156d7e40cd676a3c7ca908d0091fd94566e1). |
| [PR215](https://github.com/snapetech-org/seerrng/pull/215) | superseded by implementation on main | [Included commit](https://github.com/snapetech-org/seerrng/commit/fe5a872bd8fc17107f04245a956e75e569388fba). |
| [PR217](https://github.com/snapetech-org/seerrng/pull/217) | superseded by implementation on main | [Included commit](https://github.com/snapetech-org/seerrng/commit/171364140f54605c711ede3de54eb02757f44a9e). |
| [PR218](https://github.com/snapetech-org/seerrng/pull/218) | superseded by merged contribution | [Included commit](https://github.com/snapetech-org/seerrng/commit/82a73d748fe9c2f5db044f42521784227b86e477). [Merged successorPR323](https://github.com/snapetech-org/seerrng/pull/323). |
| [PR219](https://github.com/snapetech-org/seerrng/pull/219) | superseded by merged contribution | [Included commit](https://github.com/snapetech-org/seerrng/commit/a2117e12a5d97f9d2a307693feb3035dda761a96). [Merged successorPR307](https://github.com/snapetech-org/seerrng/pull/307). |
| [PR220](https://github.com/snapetech-org/seerrng/pull/220) | superseded by merged contribution | [Included commit](https://github.com/snapetech-org/seerrng/commit/7a3b63f850fa408eb422f6e44e5d8f54bc1251f9). [Merged successorPR303](https://github.com/snapetech-org/seerrng/pull/303). |
| [PR224](https://github.com/snapetech-org/seerrng/pull/224) | superseded aggregate; omissions recovered | All50 unique nonmerge commits have receipts in combined-pr-224-recovery.md; missing TMDB/RTL behavior is recovered and full main CI42312563943 passed. [Included commit](https://github.com/snapetech-org/seerrng/commit/0cda1b3cb443cf95c228d60c2ccc8be0e2d38a57). |
| [PR226](https://github.com/snapetech-org/seerrng/pull/226) | superseded by implementation on main | [Included commit](https://github.com/snapetech-org/seerrng/commit/ee3f98a9d3e323f6790b193d9d27738158df62d8). |
| [PR241](https://github.com/snapetech-org/seerrng/pull/241) | superseded by implementation on main | [Included commit](https://github.com/snapetech-org/seerrng/commit/6b1ec224c7a079c4165eeea6fd9ff6fee1a28957). |
| [PR242](https://github.com/snapetech-org/seerrng/pull/242) | superseded by merged contribution | [Included commit](https://github.com/snapetech-org/seerrng/commit/cf6378e5a24630c7d4c48f75ac12f1e40bab390f). [Merged successorPR322](https://github.com/snapetech-org/seerrng/pull/322). |
| [PR244](https://github.com/snapetech-org/seerrng/pull/244) | superseded by successor PR #325 | The original proposal closed when [PR #325](https://github.com/snapetech-org/seerrng/pull/325) opened. Its implementation landed in [commit `241617e`](https://github.com/snapetech-org/seerrng/commit/241617ebee79d08d18b969d227e255b9d29d5462), which names PR #325 in its subject. |
| [PR251](https://github.com/snapetech-org/seerrng/pull/251) | superseded by merged implementation | [Included commit](https://github.com/snapetech-org/seerrng/commit/8cfef13b5aeb2cb77257f2b6e4b6b85bb62d7b19). |
| [PR254](https://github.com/snapetech-org/seerrng/pull/254) | superseded by merged implementation | [Included commit](https://github.com/snapetech-org/seerrng/commit/ecddc44763d61e92eeae932d8154a5510af7e71c). |
| [PR260](https://github.com/snapetech-org/seerrng/pull/260) | superseded by merged implementation | [Included commit](https://github.com/snapetech-org/seerrng/commit/08b2aa9f978d4ec7d8f4b0f72e6c639e92a81d5a). |
| [PR263](https://github.com/snapetech-org/seerrng/pull/263) | superseded by merged contribution | [Included commit](https://github.com/snapetech-org/seerrng/commit/96e2e2282f8bf8fdbde54f061fb50a69961e19a2). [Merged successorPR298](https://github.com/snapetech-org/seerrng/pull/298). |
| [PR276](https://github.com/snapetech-org/seerrng/pull/276) | superseded by merged contribution | [Included commit](https://github.com/snapetech-org/seerrng/commit/35396834e039585206ccbb6da594a6fdfb95ce14). [Merged successorPR302](https://github.com/snapetech-org/seerrng/pull/302). |
| [PR277](https://github.com/snapetech-org/seerrng/pull/277) | all unique commits patch equivalent | [Equivalent original patch82896d336](https://github.com/snapetech-org/seerrng/commit/82896d33691bc2cd739e9151bb9d557a455ac580). Patch identity is recorded independently of branch ancestry. [Source snapshot](https://github.com/snapetech-org/seerrng/tree/3d2bd573d1aae523da9fad8feef4639b25f321fe). |
| [PR279](https://github.com/snapetech-org/seerrng/pull/279) | all unique commits patch equivalent | [Equivalent original patcha9c438ee7](https://github.com/snapetech-org/seerrng/commit/a9c438ee70a2cc5ccbc867ce7efab1ee37eea8ac). Patch identity is recorded independently of branch ancestry. [Source snapshot](https://github.com/snapetech-org/seerrng/tree/3d2bd573d1aae523da9fad8feef4639b25f321fe). |
| [PR280](https://github.com/snapetech-org/seerrng/pull/280) | superseded by implementation on main | [Included commit](https://github.com/snapetech-org/seerrng/commit/45635ae36ad30f4227dfde1e6caabfa0878123eb). |
| [PR281](https://github.com/snapetech-org/seerrng/pull/281) | superseded by implementation on main | [Included commit](https://github.com/snapetech-org/seerrng/commit/6b1ec224c7a079c4165eeea6fd9ff6fee1a28957). |
| [PR282](https://github.com/snapetech-org/seerrng/pull/282) | superseded by merged implementation | [Included commit](https://github.com/snapetech-org/seerrng/commit/6deffc57b6dbb813de1f0b97f5c718a48210ee87). |
| [PR285](https://github.com/snapetech-org/seerrng/pull/285) | all unique commits patch equivalent | [Equivalent original patch832b4f2d3](https://github.com/snapetech-org/seerrng/commit/832b4f2d33eb55f89d5492d10e1de67d06c77d25). Patch identity is recorded independently of branch ancestry. [Source snapshot](https://github.com/snapetech-org/seerrng/tree/3d2bd573d1aae523da9fad8feef4639b25f321fe). |
| [PR287](https://github.com/snapetech-org/seerrng/pull/287) | superseded by implementation on main | [Included commit](https://github.com/snapetech-org/seerrng/commit/6b1ec224c7a079c4165eeea6fd9ff6fee1a28957). |
| [PR288](https://github.com/snapetech-org/seerrng/pull/288) | superseded by merged contribution | [Included commit](https://github.com/snapetech-org/seerrng/commit/9fe7788034db8d91b5fd35f189a44bd8857d12d9). [Merged successorPR311](https://github.com/snapetech-org/seerrng/pull/311). |
| [PR289](https://github.com/snapetech-org/seerrng/pull/289) | superseded by merged implementation | [Included commit](https://github.com/snapetech-org/seerrng/commit/0903d5790b25630d4007cc1eefe62616f94fcdba). |
| [PR290](https://github.com/snapetech-org/seerrng/pull/290) | superseded by merged implementation | [Included commit](https://github.com/snapetech-org/seerrng/commit/dbf81c9227893d14c84c9d8dc8b18cfbe24455aa). |
| [PR291](https://github.com/snapetech-org/seerrng/pull/291) | superseded by implementation on main | [Included commit](https://github.com/snapetech-org/seerrng/commit/6b1ec224c7a079c4165eeea6fd9ff6fee1a28957). |
| [PR292](https://github.com/snapetech-org/seerrng/pull/292) | superseded by implementation on main | [Included commit](https://github.com/snapetech-org/seerrng/commit/6b1ec224c7a079c4165eeea6fd9ff6fee1a28957). |
| [PR293](https://github.com/snapetech-org/seerrng/pull/293) | obsolete removal conflicts with current verified availability | server/lib/availabilitySync.ts uses per-season and real-episode probes to verify removals and TVDB season mapping; removing them would regress current behavior. Original removal diff reviewed. [Source snapshot](https://github.com/snapetech-org/seerrng/tree/3d2bd573d1aae523da9fad8feef4639b25f321fe). |
| [PR299](https://github.com/snapetech-org/seerrng/pull/299) | superseded by implementation on main | [Included commit](https://github.com/snapetech-org/seerrng/commit/6deffc57b6dbb813de1f0b97f5c718a48210ee87). |
| [PR300](https://github.com/snapetech-org/seerrng/pull/300) | superseded by implementation on main | [Included commit](https://github.com/snapetech-org/seerrng/commit/45635ae36ad30f4227dfde1e6caabfa0878123eb). |
| [PR304](https://github.com/snapetech-org/seerrng/pull/304) | superseded by implementation on main | [Included commit](https://github.com/snapetech-org/seerrng/commit/6b1ec224c7a079c4165eeea6fd9ff6fee1a28957). |
| [PR305](https://github.com/snapetech-org/seerrng/pull/305) | superseded by implementation on main | [Included commit](https://github.com/snapetech-org/seerrng/commit/65e164533ed89c5b7afd76410037a84440fe6625). |
| [PR306](https://github.com/snapetech-org/seerrng/pull/306) | superseded by merged contribution | [Included commit](https://github.com/snapetech-org/seerrng/commit/82a73d748fe9c2f5db044f42521784227b86e477). [Merged successorPR323](https://github.com/snapetech-org/seerrng/pull/323). |
| [PR309](https://github.com/snapetech-org/seerrng/pull/309) | obsolete removal conflicts with current verified availability | server/lib/availabilitySync.ts uses per-season and real-episode probes to verify removals and TVDB season mapping; removing them would regress current behavior. Original removal diff reviewed. [Source snapshot](https://github.com/snapetech-org/seerrng/tree/3d2bd573d1aae523da9fad8feef4639b25f321fe). |
| [PR313](https://github.com/snapetech-org/seerrng/pull/313) | superseded by implementation on main | [Included commit](https://github.com/snapetech-org/seerrng/commit/dbf81c9227893d14c84c9d8dc8b18cfbe24455aa). |
| [PR314](https://github.com/snapetech-org/seerrng/pull/314) | superseded by implementation on main | [Included commit](https://github.com/snapetech-org/seerrng/commit/8cfef13b5aeb2cb77257f2b6e4b6b85bb62d7b19). |
| [PR315](https://github.com/snapetech-org/seerrng/pull/315) | superseded by implementation on main | [Included commit](https://github.com/snapetech-org/seerrng/commit/08b2aa9f978d4ec7d8f4b0f72e6c639e92a81d5a). |
| [PR316](https://github.com/snapetech-org/seerrng/pull/316) | all unique commits patch equivalent | [Equivalent original patch8ac7ed7c4](https://github.com/snapetech-org/seerrng/commit/8ac7ed7c432e6dbd848b76dec3630788b920083b). Patch identity is recorded independently of branch ancestry. [Source snapshot](https://github.com/snapetech-org/seerrng/tree/3d2bd573d1aae523da9fad8feef4639b25f321fe). |
| [PR317](https://github.com/snapetech-org/seerrng/pull/317) | superseded by implementation on main | [Included commit](https://github.com/snapetech-org/seerrng/commit/6b1ec224c7a079c4165eeea6fd9ff6fee1a28957). |
| [PR318](https://github.com/snapetech-org/seerrng/pull/318) | superseded by implementation on main | [Included commit](https://github.com/snapetech-org/seerrng/commit/6b1ec224c7a079c4165eeea6fd9ff6fee1a28957). |
| [PR319](https://github.com/snapetech-org/seerrng/pull/319) | superseded by implementation on main | [Included commit](https://github.com/snapetech-org/seerrng/commit/6b1ec224c7a079c4165eeea6fd9ff6fee1a28957). |
| [PR320](https://github.com/snapetech-org/seerrng/pull/320) | superseded by implementation on main | [Included commit](https://github.com/snapetech-org/seerrng/commit/ecddc44763d61e92eeae932d8154a5510af7e71c). |
| [PR321](https://github.com/snapetech-org/seerrng/pull/321) | superseded by merged contribution | [Included commit](https://github.com/snapetech-org/seerrng/commit/7a3b63f850fa408eb422f6e44e5d8f54bc1251f9). [Merged successorPR303](https://github.com/snapetech-org/seerrng/pull/303). |
| [PR325](https://github.com/snapetech-org/seerrng/pull/325) | superseded by implementation on main | [Included commit](https://github.com/snapetech-org/seerrng/commit/241617ebee79d08d18b969d227e255b9d29d5462). |
| [PR331](https://github.com/snapetech-org/seerrng/pull/331) | superseded by implementation on main | [Included commit](https://github.com/snapetech-org/seerrng/commit/746505cfca25d4b2425f98437392bc494b94d776). |
| [PR333](https://github.com/snapetech-org/seerrng/pull/333) | all unique commits patch equivalent | [Equivalent original patchb03809f33](https://github.com/snapetech-org/seerrng/commit/b03809f33dd602412a6995738159279cb007200b). Patch identity is recorded independently of branch ancestry. [Source snapshot](https://github.com/snapetech-org/seerrng/tree/3d2bd573d1aae523da9fad8feef4639b25f321fe). |
| [PR334](https://github.com/snapetech-org/seerrng/pull/334) | all unique commits patch equivalent | [Equivalent original patchd9d2df597](https://github.com/snapetech-org/seerrng/commit/d9d2df59761021bf89ce30c1176cde917c0d3426). Patch identity is recorded independently of branch ancestry. [Source snapshot](https://github.com/snapetech-org/seerrng/tree/3d2bd573d1aae523da9fad8feef4639b25f321fe). |
| [PR335](https://github.com/snapetech-org/seerrng/pull/335) | all unique commits patch equivalent | [Equivalent original patch351301aca](https://github.com/snapetech-org/seerrng/commit/351301acae0d7d1735f38b59049d743a32f31d4c). Patch identity is recorded independently of branch ancestry. [Source snapshot](https://github.com/snapetech-org/seerrng/tree/3d2bd573d1aae523da9fad8feef4639b25f321fe). |
| [PR359](https://github.com/snapetech-org/seerrng/pull/359) | original head included | [Included commit](https://github.com/snapetech-org/seerrng/commit/57c7a0d97c71599cd24098de54ab49dd942afc3f). |
| [PR378](https://github.com/snapetech-org/seerrng/pull/378) | superseded by current dependency | package.json: next 16.4.3; frozen pnpm-lock.yaml [Source snapshot](https://github.com/snapetech-org/seerrng/tree/3d2bd573d1aae523da9fad8feef4639b25f321fe). |
| [PR379](https://github.com/snapetech-org/seerrng/pull/379) | superseded by current dependency | package.json: dompurify 3.4.17; frozen pnpm-lock.yaml [Source snapshot](https://github.com/snapetech-org/seerrng/tree/3d2bd573d1aae523da9fad8feef4639b25f321fe). |
| [PR381](https://github.com/snapetech-org/seerrng/pull/381) | superseded by current dependency | package.json: ip-address 10.7.4; frozen pnpm-lock.yaml [Source snapshot](https://github.com/snapetech-org/seerrng/tree/3d2bd573d1aae523da9fad8feef4639b25f321fe). |
| [PR392](https://github.com/snapetech-org/seerrng/pull/392) | obsolete action removed | No taiki-e/install-action invocation remains in .github; native GitHub CLI/toolchain setup replaces it. [Source snapshot](https://github.com/snapetech-org/seerrng/tree/3d2bd573d1aae523da9fad8feef4639b25f321fe). |
| [PR396](https://github.com/snapetech-org/seerrng/pull/396) | superseded by current dependency | package.json: zod 4.6.7; frozen pnpm-lock.yaml [Source snapshot](https://github.com/snapetech-org/seerrng/tree/3d2bd573d1aae523da9fad8feef4639b25f321fe). |
| [PR397](https://github.com/snapetech-org/seerrng/pull/397) | superseded by current dependency | package.json: nodemailer 10.3.1; frozen pnpm-lock.yaml [Source snapshot](https://github.com/snapetech-org/seerrng/tree/3d2bd573d1aae523da9fad8feef4639b25f321fe). |
| [PR398](https://github.com/snapetech-org/seerrng/pull/398) | superseded by current runner policy | The November3 owner directive selects hosted runners by default; current fork execution retains read-only permissions and isolated environments. [Included commit](https://github.com/snapetech-org/seerrng/commit/c64b5b2a62ad63aa3afb915cabb52b27305b603f). |
| [PR399](https://github.com/snapetech-org/seerrng/pull/399) | superseded by current dependency | package.json: undici ^8.12.3; frozen pnpm-lock.yaml [Source snapshot](https://github.com/snapetech-org/seerrng/tree/3d2bd573d1aae523da9fad8feef4639b25f321fe). |
| [PR407](https://github.com/snapetech-org/seerrng/pull/407) | superseded by current runner policy | The November3 owner directive selects hosted runners by default; current fork execution retains read-only permissions and isolated environments. [Included commit](https://github.com/snapetech-org/seerrng/commit/c64b5b2a62ad63aa3afb915cabb52b27305b603f). |
| [PR428](https://github.com/snapetech-org/seerrng/pull/428) | superseded by implementation on main | [Included commit](https://github.com/snapetech-org/seerrng/commit/bac28b5d4089035588612de27b916deed3d2405b). |
| [PR451](https://github.com/snapetech-org/seerrng/pull/451) | superseded by implementation on main | [Included commit](https://github.com/snapetech-org/seerrng/commit/17ea7e81d6a91b84703f16dfe5dc46a2bf941ff3). |
| [PR496](https://github.com/snapetech-org/seerrng/pull/496) | superseded by implementation on main | [Included commit](https://github.com/snapetech-org/seerrng/commit/72fee548ab9b546235fcfa289a578f9537e9a858). |
| [PR497](https://github.com/snapetech-org/seerrng/pull/497) | superseded by implementation on main | [Included commit](https://github.com/snapetech-org/seerrng/commit/2dea00ff2c533831bcab973c017b72052eb30d9b). |
| [PR508](https://github.com/snapetech-org/seerrng/pull/508) | all unique commits patch equivalent | [Equivalent original patch46ad83574](https://github.com/snapetech-org/seerrng/commit/46ad835749748b023b199d790c0c4329893940a1), [Equivalent original patch49adbf7e6](https://github.com/snapetech-org/seerrng/commit/49adbf7e6b84c99db8a03636721cdfad83f91c93). Patch identity is recorded independently of branch ancestry. [Source snapshot](https://github.com/snapetech-org/seerrng/tree/3d2bd573d1aae523da9fad8feef4639b25f321fe). |
| [PR509](https://github.com/snapetech-org/seerrng/pull/509) | superseded by merged contribution | [Included commit](https://github.com/snapetech-org/seerrng/commit/2647e15762de0c2285cd9d8ebc6d27ffafce6358). [Merged successorPR515](https://github.com/snapetech-org/seerrng/pull/515). |
| [PR510](https://github.com/snapetech-org/seerrng/pull/510) | superseded by implementation on main | [Included commit](https://github.com/snapetech-org/seerrng/commit/44fa96163f16d97197d5051ca597f5abd5e36a2b). |
| [PR547](https://github.com/snapetech-org/seerrng/pull/547) | original head included | [Included commit](https://github.com/snapetech-org/seerrng/commit/9b5f36d5588187a3751611e4f69283d9ac7b53d4). |
| [PR591](https://github.com/snapetech-org/seerrng/pull/591) | superseded by implementation on main | [Included commit](https://github.com/snapetech-org/seerrng/commit/63b067497c4ed9f2e0ea1cf7d4bfd38116960fca). |

## Public resolution receipts

All99 historical entries now have public resolving comments. The audit added
59 missing/stale receipts and read back each exact posted body, preserved36
existing valid explanations, added explicit receipts for PR509/293/120, and
resolved PR224 separately with its full50-commit source reconciliation.
PR224 is closed as superseded; its temporarily restored branch is deleted.
Incoming PR592/593 are genuinely MERGED, rather than closed as ignored work.


## Published integration verification

All 416 merged PR merge commits were independently checked as ancestors of
v3.72.20 source `110ce87378da7c0fccc615d5997f597faf163775`. The other 99 closed
PRs have resolving public explanations, all freshly read back. PRs592/593 remain
MERGED with contributor history preserved. The final GitHub sweep found no open
PRs and only the main branch. See
[release qualification](release-3.72.20-verification.md) for integrated tests,
publication and the explicit limits of provider/device/security verification.


## November 8 PR #607 follow-up

The fresh GitHub inventory is 519 total PRs: 420 merged, 99 closed without a merge,
and zero open. The 99 historical dispositions above remain explicit already-included,
superseded or obsolete resolutions; they were not erased to reach zero.

PR #607 was actually merged as 64988146ac2bcd75bd63585d72f095a58da12278 and integrated
with the current main as 6750bcdd7870e6a9aed160a5a1e6cd2d6d171e65. Both original
contributor commits f053400bf and 54f589d55 remain ancestors. Reviewed owner repairs
are recorded in the Lumen 4K review runbook. Patched source passes 27 native/proxy
checks and 423 browser cases with 13 documented skips; 24 new regressions and eight
selected-state visual checks also pass. The original contributor baseline fails
all 24 regression cases. Automatic Lumen validation 42454294953 succeeds.

This updates PR integration evidence, not the still-incomplete 73-issue human-path
audit. Release delivery for post-v3.72.23 work remains a separate gate.
