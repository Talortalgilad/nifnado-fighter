# תמונות מג'מיני לשלב 2: יוני וטל

כל תמונה: **1024×1024**, רקע שקוף (או ירוק אחיד `#00FF00`), מבט מהצד, **פונה ימינה**, גוף מלא, רגליים על אותו קו בתחתית, הדמות כ-80% מהגובה.
בתחילת כל פרומפט מדביקים את בלוק ה-**Pixel Style** שלמטה (הוא מחליף את בלוק ה-Style מ-SPEC.md סעיף 13).

## סגנון: פיקסל-ארט ארקייד שנות ה-90

> ⚠️ **טיוטה.** הפרומפט שלך לא הודבק בהודעה (נשאר `[להדביק כאן...]`). כתבתי טיוטה לפי מה שתיארת; תדביק את שלך במקום הבלוק הזה ואני אעדכן.

```
Pixel Style: high-quality 1990s arcade fighting game sprite, hand-crafted pixel art look
(like a 16-bit / CPS-era arcade cabinet, but original character design).
Clean, readable silhouette; bold dark outline around the whole figure;
flat color areas with 2-3 shading steps per material, hard cel-shading, no soft gradients,
no blur, no anti-aliasing, no painterly texture, no photorealism.
Strong, saturated but limited palette (about 24-32 colors for the whole character).
Side view, character facing RIGHT, full body visible head to toe, feet planted on the same
flat baseline near the bottom of the image, character about 80% of the image height.
Likeness: keep the face, hairstyle, beard and body shape of the person in the reference photos,
slightly exaggerated arcade proportions (bigger hands and head), friendly caricature.
Background: solid pure green #00FF00 (or transparent), no floor, no shadow, no text, no frame.
Square 1024x1024.
```

**חשוב:** לא צריך שג'מיני ייצר "פיקסלים אמיתיים". ה-pipeline מקטין, מנקה ומכמת לבד. מה שחשוב זה צללית ברורה, צבעים שטוחים ומעט גוונים, וקו מתאר. תמונה "חלקה" מדי (גרדיאנטים, ברק) תצא מלוכלכת אחרי הכימות.

### איך מכניסים את התמונות
1. שומרים בשמות שבטבלאות למטה, בתיקייה `assets/chars/<id>/` (למשל `assets/chars/yoni/idle_01.png`).
2. `npm run assets:check` בודק מה חסר, גדלים שגויים ורקעים לא נקיים.
3. `npm run assets:build` (או `npm run assets:build yoni`) מנקה רקע, מיישר לקו רגליים, מקטין לגובה דמות של 160px, מכמת ל-32 צבעים בפלטה קבועה ללוחם ובונה אטלס ל-`public/sprites/`. תצוגה מקדימה מוגדלת ×4 נוצרת ב-`assets/build/<id>/`.
4. הפלטה נקבעת מהתמונות בבנייה הראשונה ונשמרת ב-`assets/chars/<id>/palette.json`, כדי שכל פוזה שתתווסף אחר כך תשתמש באותם צבעים. כדי לחשב אותה מחדש: `npm run assets:build yoni -- --repalette`.
5. פוזה שיצאה זזה מהקו אפשר לתקן ידנית ב-`assets/chars/<id>/offsets.json`: `{"kick_heavy_02": {"dx": -3, "dy": 0}}` (בפיקסלי ארט).

## שלב א': דף דמות (2 תמונות, הכי חשוב)
מעלים 2–4 תמונות של החבר ושולחים את פרומפט דף הדמות מהאפיון, עם:

| לוחם | Outfit | Build |
|---|---|---|
| יוני | `white button-up shirt, black trousers, black kippah` | `stocky with a round belly, full dark beard, short dark hair, round face` |
| טל | `dark navy blue shirt, dark jeans` | `slim-average build, short dark hair, light stubble` |

שומרים: `assets/chars/yoni/sheet.png`, `assets/chars/tal/sheet.png`

## שלב ב': פוזות (לכל אחד מהשניים)
מעלים את דף הדמות ומשתמשים בפרומפט הפוזות מהאפיון. הקבצים נכנסים ל-`assets/chars/yoni/` ול-`assets/chars/tal/`.

### סט מינימלי (מומלץ להתחיל בו, כ-22 תמונות ללוחם)
| קובץ | `<POSE>` |
|---|---|
| `idle_01`, `idle_02` | fighting stance, fists up (1: neutral, 2: slightly lower, breathing) |
| `walk_01`, `walk_02` | walking forward in fighting stance (1: front foot forward, 2: feet passing) |
| `crouch_01` | crouching guard, fists up |
| `jump_01` | in the air, knees tucked |
| `punch_light_01`, `punch_light_02` | quick jab: 1 wind-up, 2 arm fully extended |
| `punch_heavy_01`, `punch_heavy_02` | powerful straight punch: 1 wind-up, 2 full extension with motion lines |
| `kick_light_01`, `kick_light_02` | quick low kick: 1 chamber, 2 extended |
| `kick_heavy_01`, `kick_heavy_02` | high roundhouse kick: 1 chamber, 2 full extension |
| `crouch_punch_01` | crouching punch, arm extended |
| `crouch_kick_01` | crouching sweep kick, leg extended along the floor |
| `jump_kick_01` | flying kick in the air |
| `block_01` | standing block, arms crossed in front of the face |
| `hit_01` | getting hit in the face, head snapping back, pain expression |
| `knockdown_01` | lying on the ground after a fall |
| `ko_01` | knocked out lying on the floor, eyes as spirals |
| `special1_01`, `special1_02` | ראו טבלת המיוחדים למטה |
| `victory_01` | ראו למטה |
| `portrait.png` | head and shoulders portrait, 3/4 view, confident expression, square |

### המכות המיוחדות (לסט המלא, אפשר גם בסוף)
| קובץ | יוני "הצדיק" | טל "השואל" |
|---|---|---|
| `special1_01..04` | throwing a small candle flame forward along the floor from his palm | throwing a giant glowing question mark forward like a projectile |
| `special2_01..03` | raising both palms in a calm "it's not a contradiction" gesture, a faint glowing shield in front of him | pointing up at the sky, calling a falling cargo crate down |
| `special3_01..03` | rising uppercut from a low crouch, fist up, slowly lifting off the ground | unrolling a long paper scroll along the floor in front of him |
| `super_01..04` | dramatic pose, arms spread, eight small flames rising from the ground around him | dramatic pose, pointing forward as if directing an airplane flying past |
| `victory_01..02` | calm, satisfied smile, one finger raised as if teaching a lesson | arms crossed, eyebrow raised, smug "prove me wrong" look |
| `victory_art.png` | big dramatic victory illustration | big dramatic victory illustration |

### הסט המלא
הטבלה המלאה בפרק 13 של SPEC.md (כ-55 תמונות ללוחם). מה שחסר בסט המינימלי אני משלים בתנועות ביניים.

## זירה: הסלון (3 תמונות, 1920×1080)
פרומפט הזירה מהאפיון, עם `Scene: a cozy Israeli living room at night, grey sofa, coffee table with soda bottles and snacks, warm lamp light, big window`, פעם לכל שכבה:
`assets/stages/living-room/bg_far.png` (חלון ושמיים), `bg_mid.png` (הקירות והספה), `fg.png` (קדמת הבמה, הרצפה).

## אפקטים
לא צריך: ניצוצות, להבות וסימני שאלה אצייר בקוד. אם בא לך, ארגז AOG ומטוס (`effects/aog_crate.png`, `effects/plane.png`, רקע שקוף) ייראו טוב יותר מציור בקוד.
