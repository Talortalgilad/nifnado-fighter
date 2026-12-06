# NIFNADO FIGHTER · ניפנדו פייטר

משחק מכות דו-ממדי (Phaser 3 + TypeScript + Vite). האפיון המלא: `SPEC.md`. החלטות: `DECISIONS.md`.

```bash
npm install
npm run dev      # שרת פיתוח (גם ברשת המקומית, לבדיקה בטלפון)
npm test         # בדיקות מנוע (Vitest)
npm run build    # בנייה ל-dist/
npm run assets:check   # מה חסר מתמונות ג'מיני
npm run assets:build   # תמונות ג'מיני -> ספרייטים בפיקסל-ארט (public/sprites)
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

## גרפיקה
פיקסל-ארט בסגנון ארקייד: המשחק רץ ברזולוציה 640×360 ומוגדל בלי החלקה. את התמונות מג'מיני שמים ב-`assets/chars/<id>/` (הוראות ב-`GEMINI_STAGE2.md`), ו-`npm run assets:build` הופך אותן לאטלסים. בלי ספרייטים המשחק מצייר בובות זמניות.

## טלפון
לרוחב. אם הסיבוב נעול, הכפתור "שחק בכל זאת" מריץ את המשחק מסובב בתוך המסך לאורך.
