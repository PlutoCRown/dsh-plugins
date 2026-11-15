# Changelog

Earlier versions are in the git history and the version tags (`v0.2.0` to `v0.4.1`).

## 0.5.1 (2026-11-03)

- A GitHub address whose ref has a part starting with `.`, such as `owner/repo#../../../other/repo/zip/main` or a `/tree/` link that joins such parts with `%2F`, is refused. Before, the page showed `owner/repo` while the download came from another repository.
- An upgrade from the page now ends as failed when DSH's plugin manager gives an answer it cannot read; before, that left a promise rejection unhandled, which ends DSH.
- Error text uses DSH's error colour, so it follows the dark theme; skill names, paths, and code use the code font set in DSH.
- An upload left without importing is deleted once it is a day old when the plugin starts, not only when the next upload is staged.
- Notices that list several failures separate them with `; ` in English and `；` in Chinese, and a list of skill names uses `、` in Chinese.

## 0.5.0 (2026-10-30)

- **Paste a skill link into the store**: a link pasted into the **Skill store** search box reads that repository and lists its skills, instead of searching for the link's text; a typed link opens with Enter or **Open**. GitHub addresses (also to a folder or a `SKILL.md`), `owner/repo`, git addresses, raw file links, skills.sh pages, and `npx skills add … --skill …` commands work, in the store and under **Import skills → GitHub**. A skills.sh page, a `--skill` option, or a link to one skill's folder starts with that skill selected. An address on another host, such as GitLab, is refused with the host's name.
- **DSH only or all agents**: each skill in your own folders shows who uses it, on its row and as a switch in its details. **All agents** keeps one copy in `~/.agents/skills` and links it into the skills folder of Claude Code, Cursor, Gemini CLI, and the other agent tools installed on the computer; **DSH only** moves it back to `~/.dsh/skills` and removes those links. **Other agents** lists the tools found, adds the links a tool is missing, and gives every DSH-only skill to all agents at once. This replaces the move button under **Files and export**.
- The Chinese source label for `~/.agents/skills` is now 「共享目录」.
