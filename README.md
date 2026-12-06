# NIFNADO FIGHTER · ניפנדו פייטר

משחק מכות דו-ממדי (Phaser 3 + TypeScript + Vite). האפיון המלא: `SPEC.md`. החלטות: `DECISIONS.md`.

```bash
npm install
npm run dev      # שרת פיתוח (גם ברשת המקומית, לבדיקה בטלפון)
npm test         # בדיקות מנוע (Vitest)
npm run build    # בנייה ל-dist/
```

## מבנה
- `src/core`: לולאת fixed-step, RNG עם seed, באפר קלט וזיהוי תנועות
- `src/fight`: המנוע (Fighter, FightSim: התנגשויות, hit-stop, קומבו, סיבובים). TypeScript טהור, בלי Phaser
- `src/data`: כל המספרים: `fight.json` (כללים) ו-`chars/*.json` (פריים-דאטה, היטבוקסים)
- `src/scenes`: Menu, Fight, Hud
- `src/ui`: מקלדת ומגע
- `src/ai`: דמה לאימון ובוט ספארינג

## שליטה
| | P1 | P2 |
|---|---|---|
| תזוזה | WASD | חצים |
| אגרוף קל/חזק | U / I | Num4 / Num5 |
| בעיטה קלה/חזקה | J / K | Num1 / Num2 |
| תפיסה | קדימה + I (צמוד) | קדימה + Num5 |

אימון: `1` היטבוקסים, `2` מצב דמה, `3` סופר מלא, `R` איפוס, `Esc` תפריט.
