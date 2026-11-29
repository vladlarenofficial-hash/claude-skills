# claude-skills

My Claude Code skills. Any Claude Code session that opens this repo (on a computer
or in a cloud session) loads everything under `.claude/skills/`.

## Included

- `ig-*` (13 Instagram skills: `/ig-reel`, `/ig-viral`, `/ig-caption`, ...) from
  https://github.com/Jakeschincariol/instagram-agent-skill (MIT, see
  `LICENSE-instagram-agent-skill`).

## Use on a computer too

    cp -r .claude/skills/* ~/.claude/skills/

Voice profile template: `templates/voice.md` (copy to `~/.claude/instagram/voice.md`).

## OpenJarvis persona

`openjarvis/SOUL.md` gives OpenJarvis a calm British-butler character (calls you
"сэр"/"sir", short answers, dry humour). Install it on the computer running OpenJarvis:

    mkdir -p ~/.openjarvis && cp openjarvis/SOUL.md ~/.openjarvis/SOUL.md

Voice: set `voice_id = "bm_george"` (or `"bm_lewis"`) under `[speech]` in
`~/.openjarvis/config.toml`, then run `jarvis chat --voice`.
