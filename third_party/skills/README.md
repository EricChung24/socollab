# 內建 skill 包的出處 / Sources of the built-in skill packs

這個資料夾裡的 skill 都不是 SoCollab 寫的。它們是三個開源專案的原文，照原本的樣子複製過來（沒有改內容），每一套都附原本的 `LICENSE`。三套都是 MIT 授權：可以使用、修改、重新散布，但要保留原本的著作權和授權說明。

None of the skills in this folder were written for SoCollab. They are unmodified copies from three open-source projects, and each pack keeps its original `LICENSE`. All three are MIT licensed: you may use, change and redistribute them as long as the original copyright and license notice stay with them.

| 包 / Pack | 原始倉庫 / Repository | 作者 / Author | 授權 / License | 版本 / Commit | 內建的 skill / Bundled skills |
|---|---|---|---|---|---|
| Grill Me | https://github.com/mattpocock/skills | Matt Pocock | MIT ([LICENSE](mattpocock-skills/LICENSE)) | `6634aff` | `grill-me`, `grilling` |
| Superpowers | https://github.com/obra/superpowers | Jesse Vincent (obra) | MIT ([LICENSE](superpowers/LICENSE)) | `522986d` | `brainstorming`, `writing-plans`, `executing-plans`, `test-driven-development`, `systematic-debugging`, `verification-before-completion`, `requesting-code-review`, `receiving-code-review` |
| ECC (Everything Claude Code) | https://github.com/affaan-m/ECC | Affaan Mustafa | MIT ([LICENSE](ecc/LICENSE)) | `58749dc` | `tdd-workflow`, `verification-loop`, `coding-standards`, `security-review`, `search-first`, `api-design`, `error-handling`, `e2e-testing`, `backend-patterns`, `frontend-patterns` |

## 為什麼只放這些 / Why only these

- **Grill Me**：mattpocock/skills 裡的 `grill-me` 只是轉介到 `grilling`，所以兩個都放。/ `grill-me` only points to `grilling`, so both are included.
- **Superpowers**：放寫程式流程的核心 8 個（釐清、拆小任務、照計畫做、先寫測試、找 bug、做完檢查、請人審查、接受審查）。跟 Claude Code 專用功能綁在一起的（git worktree、子代理派工、寫 skill）沒有放。/ The 8 core workflow skills. Ones tied to Claude Code-only features (git worktrees, sub-agent dispatch, writing skills) are left out.
- **ECC**：有三百多個 skill（約 8 MB），全部放進來會讓規劃那一棒的清單太長，所以只放跟寫程式最相關、不分語言的 10 個。其他的在 SoCollab 勾了 ECC 以後，規劃者建議時會到 ECC 的 GitHub 找，先掃描、等你按「安裝」才裝。/ ECC has 300+ skills (about 8 MB); bundling all of them would make the planner's list far too long, so only the 10 most useful language-neutral coding skills are bundled. With ECC ticked, others are looked up in ECC's GitHub when the planner suggests one, scanned first, and installed only after you press Install.

## 怎麼用 / How they're used

預設關閉。在啟動頁打開「AI 自己挑 skill」再勾要用的包，或加 `--skill-packs grill-me,superpowers,ecc`。會停下來問使用者的 skill（`grill-me`、`grilling`、`brainstorming`）只用在「PRD／規格書開發」；「直接做」不會因為 skill 停下來問你。skill 附的腳本 SoCollab 不會執行，AI 也被要求不要自己跑。

Off by default. Turn on "AIs pick their own skills" on the launcher and tick the packs, or add `--skill-packs grill-me,superpowers,ecc`. Skills that stop to ask the user (`grill-me`, `grilling`, `brainstorming`) are used on the PRD / spec line only; Direct never stops to ask you because of a skill. SoCollab never runs scripts that ship with a skill, and the AIs are told not to run them either.
