/**
 * What every version 1 ledger of a built-in starter was written from (issue #1324): the nine built-in starters' files as 5.6.0
 * shipped them, each path with the sha256 of its bytes, and the digest over them a version 2 ledger keeps (`filesDigest`).
 * Read from the v5.6.0 tag with git, and the same at every release since, up to the one that brought the version 2 ledger
 * (`git diff v5.6.0 <tag> -- worker/starters` is empty for each): a version 1 ledger was written only by those releases, and only
 * by an apply, which copies the release's files as they are. So a built-in version 1 ledger's `files` are known after all, which
 * is how its page can say A newer copy and Edited here, and its upgrade replace what is unedited (`writtenOf`).
 *
 * FROZEN. It is a fact about releases already shipped, never a copy to keep in step: a release that changes a built-in starter
 * changes `worker/starters/`, never this. `admin/test/starter-v1-files.test.mjs` holds it to the 5.6.0 copy the tests keep and
 * to `worker/starters/` for every starter no release has changed since, and names the ones that have.
 * A starter from a folder or a repository has no such record: its version 1 ledger's files stay Not known.
 */
export const STARTER_V1_FILES = Object.freeze({
  "dev-light": Object.freeze({
    filesDigest: "sha256:223d024c6f3b796bce6a8a0343a1b61f3527e7d1f4608064b097fd4b353fb0ee",
    files: Object.freeze([
      { path: "README.md", sha256: "dfd1889aafb0ef7c205e6456b5596785237c4a816f709cb23535a4580d656baf" },
      { path: "skills/answer/SKILL.md", sha256: "5d19e38ed069006016436aee2d2a448429e13457a923b8c281947a3543e339ef" },
      { path: "skills/fix/SKILL.md", sha256: "bae46749ed805df5a9d71317254c4575257eec0a4be530b4deab202193cdae8a" },
      { path: "skills/tidy/SKILL.md", sha256: "5f84c0238aec2d0a43d32b0b696331ef8c037acc3b8811ce9937180752292336" },
      { path: "starter.json", sha256: "65a26246b343900c85238ad954cd02fb4771b81d6562838c0548e02b4293ed7a" },
    ]),
  }),
  "dev-team": Object.freeze({
    filesDigest: "sha256:a714383e0aab12be3f464ef4f2250c8ff0523e1267a2b4be291a4b4a284c5395",
    files: Object.freeze([
      { path: "README.md", sha256: "01f0d6f131c730173f3224349ced9b22e18d901e7654dd94d05dc07641af6c38" },
      { path: "desk/triage-board/SKILL.md", sha256: "4c17634e180ad96f29da651f28dcee88283914a59055b1c9cbc1d8f21288a30d" },
      { path: "skills/address-review/SKILL.md", sha256: "5e998caa9bc654aed881fa74d880ee1cb953634c87daf3a27b93d1932983367e" },
      { path: "skills/answer/SKILL.md", sha256: "5d19e38ed069006016436aee2d2a448429e13457a923b8c281947a3543e339ef" },
      { path: "skills/fix/SKILL.md", sha256: "bae46749ed805df5a9d71317254c4575257eec0a4be530b4deab202193cdae8a" },
      { path: "skills/learn-rules/SKILL.md", sha256: "f805c03b9f42573f21af4ed9f7a8b8a915d30d879bc72f0df687ad77d62f1916" },
      { path: "skills/review/SKILL.md", sha256: "fb8d7529f6dc741db9152642546674f6a9643e54f49e2b9b5c9920dde4fbf285" },
      { path: "skills/tidy/SKILL.md", sha256: "5f84c0238aec2d0a43d32b0b696331ef8c037acc3b8811ce9937180752292336" },
      { path: "starter.json", sha256: "6c2e72e8aca2737290be96fb272e9ac895db8003da2c11789f7265056b003f2a" },
    ]),
  }),
  "docs": Object.freeze({
    filesDigest: "sha256:f2a7f2089870cc7c998a7d8b11d52d27747c8823bd355d9f0446c01aef3c79f7",
    files: Object.freeze([
      { path: "README.md", sha256: "3140e71e14e2641819525089500034a22cfcf500ba492df6110f8f51dcf49997" },
      { path: "desk/docs-steward/SKILL.md", sha256: "a9b8baceda94190773b1197c137eeafdf61a1135ccc9a286894b5b94d7d296e5" },
      { path: "skills/docs-audit/SKILL.md", sha256: "fd526329ac08753063fc48bbe3088cadd34befe17a20ad95a8c683d79460977b" },
      { path: "skills/docs-impact/SKILL.md", sha256: "9f8c5a51bcad562758714b51bae377c9fb25d9e5cf43ba7f9c8f3f6ac6d1f7d7" },
      { path: "skills/docs-sweep/SKILL.md", sha256: "1ae8a5d14e5b073415f2d508170bc782cb8e540e881a331c206992a30a9a426c" },
      { path: "starter.json", sha256: "1fded810f371ef82621915c2320e75b778707403b9e50175507b505d882dfb35" },
    ]),
  }),
  "founder-weekly": Object.freeze({
    filesDigest: "sha256:9d4d2883abe769bbf8e4bfd91b28d00a47b10ca6daaf7bb0d1a9e5e691d51257",
    files: Object.freeze([
      { path: "README.md", sha256: "53315abbdc931d9831a8da8d4da5b21f0d4fc2ff76ced2e5b1ffbca5d767fd30" },
      { path: "desk/decisions/SKILL.md", sha256: "fef0655df3f97cf17adebb5da6fe9740b30973eba5a2bf13f6ed3a9677aa8622" },
      { path: "skills/state-of-things/SKILL.md", sha256: "a257a4be86ea3bc0f2303d4dbf558611a63452892760141a083802e6408b28fa" },
      { path: "starter.json", sha256: "fa203497ac369d2d641e20bdc4359c666fb281d7ed5c6a6bc53a24e46c26287c" },
    ]),
  }),
  "maintenance": Object.freeze({
    filesDigest: "sha256:8822a5791d0a597d8b728f882e28bdbb0d86421dcf64f16adacafb36592d8ec0",
    files: Object.freeze([
      { path: "README.md", sha256: "cb34f857d47b65db411b95792684c145fb6d8b1ce948d26e8f02492f5751164d" },
      { path: "desk/maintenance-board/SKILL.md", sha256: "c32392688a89fa0a5436127f9a0e33eaf318ba7f38cecaf98dfdaf8a4c8f4d5d" },
      { path: "skills/ci-triage/SKILL.md", sha256: "eb6be4574402b8f6f739bef868ee7ac98093914b948a9301fcb1d96ec3d8cfbd" },
      { path: "skills/cve-triage/SKILL.md", sha256: "70cd38900201f8531e491dc9163b3b1357a12d5d8c96baa7e562fed66a6c5038" },
      { path: "skills/release-notes/SKILL.md", sha256: "5e373ac6aa8f16b46619ad0697b4a1b1241936e1aa85c729cbdd78999b4e40a1" },
      { path: "skills/upgrade-fix/SKILL.md", sha256: "13df667a693206c64b0aaabec62840c354847cdc7452e00e403c15e0c38c0896" },
      { path: "skills/upgrade-notes/SKILL.md", sha256: "508ff1db65c32b53a77072fc81b3b28d9dc291b04e99cb018b5581853b695d1a" },
      { path: "starter.json", sha256: "b61362b1b0aa6dcc0cac4cac17abae5465b4ed57227692926e828b15f5a128c5" },
    ]),
  }),
  "marketing": Object.freeze({
    filesDigest: "sha256:0a7f2f6e7e433136974e00a7f4de1f8134523f27ac4e42f364dc39ae0528fed4",
    files: Object.freeze([
      { path: "README.md", sha256: "5ac78267c4bb9fe3695dfa9b75ca7d9d1bce988a08efd016f9dd9b5db068ac2f" },
      { path: "desk/editor/SKILL.md", sha256: "6ae3e9026d55771599a2a83752a0cb697add8c707485c4cd5f62f1502daec3bc" },
      { path: "skills/draft-post/SKILL.md", sha256: "23aa119ba9a9ffe586a1ff3f5c5e5b624d22416e78bb0bbbbca92a3ae72e7472" },
      { path: "skills/newsletter/SKILL.md", sha256: "2d252937cba4694e0a644833d7d1e80874ecabd4a5ce0bd218ea67a50b7f0eb5" },
      { path: "skills/release-post/SKILL.md", sha256: "7760eccf3b7dcf3398b4d148c50244164625789bfb00516aae341954a5d72d3d" },
      { path: "skills/repurpose/SKILL.md", sha256: "621b0af2af9f19d8a4dc2b6d5abd2fb5cc3433a21c050fd5e202aaf0ce7062a8" },
      { path: "skills/voice-check/SKILL.md", sha256: "cf00f77a44464329d4218bca51ca6525277f81e17113c27c4ce44a43ebd6e7f0" },
      { path: "starter.json", sha256: "4a2f22dd6d999c555f1845c3ca230b54c1d659050b274073260f3d60f637f62e" },
    ]),
  }),
  "research": Object.freeze({
    filesDigest: "sha256:bcbfdfb0598d0ea21423d65e34c725044531f97c1c7c18a815ce88be1d840740",
    files: Object.freeze([
      { path: "README.md", sha256: "b0ac6959b4af793ca1996d8172f60ee857915231070d47aa1d04ebe218d50593" },
      { path: "desk/morning/SKILL.md", sha256: "99533e8149cf4656cd83cba39603cefe164f4b03a487888407498b6236585516" },
      { path: "skills/collect/SKILL.md", sha256: "55c45780b9f9557664835c6031035bdf039e2db9693ff016db882dd96fd99c88" },
      { path: "skills/deep-dive/SKILL.md", sha256: "42328c99aca98b70c0c2a78d564fe0746ed1450e50e3dfc2486dd0dc51805735" },
      { path: "skills/digest/SKILL.md", sha256: "9df400585247c4c7fb7aef445f700c3d5a110564b8abcb46fa46877210019187" },
      { path: "skills/rank/SKILL.md", sha256: "79f7ddf7c7cd56bf7e791ed05863a121b3fa96d0e76a5a36a6273abef842904b" },
      { path: "starter.json", sha256: "08bd69463a2337e08381d7e4e4af9b403d17c68efc67644a93aada59994158c1" },
    ]),
  }),
  "sales": Object.freeze({
    filesDigest: "sha256:c36859ef70a511029370a6551e24f6f0cd9e7b075edd7b6bd2a237c6ea27431a",
    files: Object.freeze([
      { path: "README.md", sha256: "3c70a2cc393d66dbd216cb023f0bf68aa1b2098d773e92b92012ed81945bd8e5" },
      { path: "desk/pipeline/SKILL.md", sha256: "85e49e9ec1f85e7eaf855119f431f19d23640dbe98d35c6d8815aa95f4c804c6" },
      { path: "skills/account-notes/SKILL.md", sha256: "4856a8ee0956b2211d77636645435dc88ce4bbc3bb9dcd4667026ccca09325e7" },
      { path: "skills/compliance-check/SKILL.md", sha256: "d44787e0c1dfba52b3c638ca92880812d91a30ec657d68805a867f41f208551d" },
      { path: "skills/follow-up/SKILL.md", sha256: "d2a27a92e6e5e364f67512cc31ec54ece20de14a7d6852edd61d637ab8418830" },
      { path: "skills/pipeline-summary/SKILL.md", sha256: "a259e54fc95aed1d37425412e133eab8a72714340fd27bd705be1e8f55bd8fa6" },
      { path: "starter.json", sha256: "a7ce8b137d435623561252912f5266412381a2dd473caca803a1803c6dab2618" },
    ]),
  }),
  "support": Object.freeze({
    filesDigest: "sha256:7b23d0d3a45a9631672dff771809363a7b3e38f7287eb46cfa71acf2cd525723",
    files: Object.freeze([
      { path: "README.md", sha256: "b5eacce823aaa5790e93c8fd8c675ee1f66813215fec39d1a5e258492b1fc4e2" },
      { path: "desk/support-desk/SKILL.md", sha256: "218f0cf3d19a96274a29b93af2928535347e1c88a8d562b0ddacab55b3b76ef2" },
      { path: "skills/faq-gaps/SKILL.md", sha256: "b5acfcc12ae4efc14f1026b154bb5b5e60c34e318f73632a97a808f4daf8327b" },
      { path: "skills/support-answer/SKILL.md", sha256: "21f7ee024224921d5d1b85329eb73f5c4b728d875cdc7a572a6c7d8d9e5babbf" },
      { path: "starter.json", sha256: "9dca2ea5cfb540f376466fd1d4ca639a7f11263d8a56b2137cb2767bf21de4ba" },
    ]),
  }),
});
