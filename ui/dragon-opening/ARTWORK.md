# 龙娘开屏素材

Original mascot generated using the built-in image_gen tool, copied into this project as `dragon-mascot.png` with its original alpha channel preserved. The production UI embeds the same PNG as a local data URL inside the signed frontend payload; no online image request is required.

## Final prompt

Use case: stylized-concept. Asset type: original adult dragon-woman mascot cutout for a desktop application's four-second opening animation. Create one striking polished anime game key visual, full body to mid-calf, single adult woman aged 25+, confident slightly teasing smile, silver-white flowing hair, two elegant obsidian dragon horns, small red eyes, black and crimson structured long coat over fully covered tasteful futuristic outfit, a dark scaled dragon tail curling behind her. Dynamic diagonal entrance pose, one hand raised as if snapping open a creative workspace, other hand at hip, dramatic wind-swept coat. Original character, no recognizable existing franchise character or logos. Bold ink-like black contour, crisp cel shading, scarlet rim light, ivory highlights, sophisticated red/black/ivory palette matching an angular game UI. Subject fills most of a portrait canvas with safe margins around horns/hair/tail. Transparent background, actual alpha, no scenery, no lettering, no symbols, no watermark. Clear face and readable silhouette at desktop size.

## Integration

Four-second CSS opening, once per app window session. Click, Enter or Escape skips. Reduced-motion preference disables movement and shortens display. Active, busy or owned accounts suppress automatic playback during UI reload. A replay entry is available in the feature menu when all account windows are closed.

Local signed patch: `apis-057-dragon-opening-local-v1-20261202`. Four UI/metadata files changed; no account, token, proxy or task file in payload. Core version remains 0.5.7. The official updater apply/repeat/rollback rehearsal passed, along with ten interaction checks and five real frontend/backend smoke checks against empty isolated test data. Original install was closed for file application and then reopened. Desktop shortcuts now resolve to the original updated runtime. No Worker deployment or GitHub upload performed in this task.
