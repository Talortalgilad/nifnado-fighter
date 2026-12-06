# Working rules for this repo
- Source of truth: SPEC.md. Undefined decisions go in DECISIONS.md.
- Work stage by stage (SPEC §12); don't start the next stage without Tal's approval.
- End of every stage: commit, push to github.com/Talortalgilad/nifnado-fighter (main), deploy to Vercel project "nifendo" (production, https://nifendo.vercel.app) with `npm run build && python3 scripts/deploy-vercel.py dist <teamId>`.
- All numbers (damage, speeds, frame data) live in JSON under src/data, never in code.
