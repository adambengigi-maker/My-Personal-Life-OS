# העלאה ובדיקת RC2 ב־Codespaces

1. במאגר **My-Personal-Life-OS**, פתח את הענף **qa-setup**, לחץ **Code → Codespaces** ופתח Codespace של הענף.
2. העלה את `LifeOS-062-RC2.zip` דרך סייר הקבצים של Codespaces לתיקיית המאגר והרץ את הפקודות הבאות בטרמינל. הפקודות מעתיקות גם את `.github`, שיכול להיות מוסתר בסייר.

   ```bash
   git switch qa-setup
   git status --short
   unzip -t LifeOS-062-RC2.zip
   release_dir=$(mktemp -d)
   unzip -q LifeOS-062-RC2.zip -d "$release_dir"
   test -f "$release_dir/.github/workflows/lifeos.yml"
   cp -a "$release_dir"/. .
   python3 scripts/check_release.py
   node --test tests/*.cjs
   ```

   לפני ההעתקה, בדוק ש־`git status --short` מציג רק את ה־ZIP שהעלית. אם הוא מציג שינויי מקור קיימים, שמור אותם בצד לפני ההעתקה.

3. לפני ה־push בדוק ב־**Settings → Pages** ש־`qa-setup` אינו מקור פרסום. אם הוא מוגדר כמקור, עצור לפני ה־push ובקש מבעל המאגר לשנות את ההגדרה. הוסף במפורש את קובצי הקוד, הבדיקות והתיעוד. השאר את קובץ ה־ZIP ואת קובצי הגיבוי מחוץ ל־commit.

   ```bash
   git add .github/workflows/lifeos.yml README.md index.html finance-061.js \
     vault.js vault-store.js vault-ui.js sw.js version.json scripts/check_release.py \
     scripts/verify_upgrade.py tests/*.cjs tests/test_app.py docs
   git diff --cached --check
   git diff --cached --stat
   git status --short
   git commit -m "Integrate encrypted storage for Life OS 0.6.2 RC2"
   git push origin qa-setup
   ```

4. ב־**Actions → Life OS QA and Pages** פתח את ההרצה של ה־commit. דרושים `logic`, `browser (chromium)`, `browser (webkit)` ו־`package` ירוקים. ההרצה ב־`qa-setup` מספקת `lifeos-tested-site` וארטיפקטים של תוצאות בדיקות. שלב `deploy` אמור להיות במצב **Skipped**.

## Pages לפני פרסום באישור

הבדיקה הציבורית העלתה הרצות `pages build and deployment` אוטומטיות מ־`main`, בעוד שהאתר הציבורי מחזיר `0.6.1`. מצב הגדרת Pages עצמו לא היה קריא דרך ה־API הציבורי. עבור **Settings → Pages → Build and deployment**, ודא שהמקור הוא **GitHub Actions**. אם מוגדר **Deploy from a branch**, אותו מסלול יכול לעקוף את שער ה־QA ולכן יש להעביר את המקור ל־GitHub Actions לפני מיזוג או פרסום.

עם הרשאות מתאימות, אפשר לבדוק את התוצאה גם בטרמינל.

```bash
gh api repos/adambengigi-maker/My-Personal-Life-OS/pages --jq .build_type
```

התוצאה הנדרשת היא `workflow`. בדוק גם את רשימת ה־workflows והגבל פרסום לסביבת `github-pages` עם אישור אם ההגדרה זמינה. אחרי קבלה באייפון ובאישור בעל המאגר, אפשר למזג ולהריץ ידנית את **Life OS QA and Pages** על `main` עם `publish=true`. ההרצה מבצעת QA ובדיקת מקור Pages מחדש לפני הפרסום.

[GitHub Docs — בחירת מקור פרסום ל־Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)
