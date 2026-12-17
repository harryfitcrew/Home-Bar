# Home Bar

A phone app for your home bar. Tick the bottles and mixers you own and it shows which cocktails and mocktails you can make, which are one ingredient away, and what to buy next. It is based on the Home Bar page shared on Claude.

- **The app** lives in the `docs` folder and is hosted free on GitHub Pages. It installs to the home screen like a normal app and works offline.
- **The Google Sheet** holds the recipes (so you can add or change drinks without touching code) and one row per person with their ticked ingredients, bar tools and favourites, so each person's bar follows them to any phone.
- **The Apps Script** in the `apps-script` folder connects the two.

Setup takes about 20 minutes. Do the steps in order.

---

## 1. Set up the Google Sheet

1. Go to [sheets.new](https://sheets.new) to make a new Google Sheet. Name it **Home Bar**.
2. In the Sheet, open **Extensions > Apps Script**.
3. Click **Untitled project** at the top of the editor and rename it **Home Bar**. Then delete everything in `Code.gs` and paste in the whole of `apps-script/Code.gs` from this folder.
4. Near the top, change `change-me` to your own access code, for example `var ACCESS_CODE = 'old-fashioned-42';`. Everyone who uses the app types this in once, so pick something easy to share but hard to guess.
5. Click **+** next to Files, choose **Script**, name it `Seed`, delete its contents and paste in the whole of `apps-script/Seed.gs`.
6. Click **Save** (the disk icon).
7. Go back to the Sheet tab and reload the page. A **Home Bar** menu appears after a few seconds.
8. Choose **Home Bar > Set up sheet**. Google will ask you to authorise the script the first time: choose your account, then **Advanced > Go to Home Bar (unsafe) > Allow**. This warning appears for any script you write yourself; the script only touches this Sheet.
9. Run **Home Bar > Set up sheet** again if it stopped for authorisation. You should now have three tabs: **Ingredients**, **Drinks** and **People**.

## 2. Publish the script as a web app

1. In the Apps Script editor, click **Deploy > New deployment**.
2. Click the cog next to "Select type" and choose **Web app**.
3. Set **Execute as: Me** and **Who has access: Anyone**. ("Anyone" is needed so phones can reach it without a Google sign-in. The access code is what keeps strangers out.)
4. Click **Deploy** and copy the **Web app URL**. It ends in `/exec`.

## 3. Put the app on GitHub

1. Sign in to [github.com](https://github.com) and click **New repository**. Name it, for example, `home-bar`, set it to **Public** and click **Create repository**. (GitHub Pages is only free for public repositories. The access code is never stored in the repository, so the public code gives nobody access.)
2. On the new repository page, click **uploading an existing file**. Drag in the `docs` folder, the `apps-script` folder and this `README.md`, then click **Commit changes**.
3. Open `docs/config.js` in the repository, click the pencil icon, paste your web app URL between the quotes, and commit:
   ```js
   window.HOMEBAR_CONFIG = {
     scriptUrl: 'https://script.google.com/macros/s/AKfy.../exec'
   };
   ```
4. Go to **Settings > Pages**. Under "Build and deployment", choose **Deploy from a branch**, branch **main**, folder **/docs**, and click **Save**.
5. After a minute or two the page shows your app's address, for example `https://yourname.github.io/home-bar/`.

## 4. Install it on phones

Open the app's address on the phone, then:

- **iPhone:** in Safari, tap **Share > Add to Home Screen > Add**. (It must be Safari for this step.)
- **Android:** in Chrome, tap the **⋮** menu **> Add to Home screen > Install**.

Open it from the home screen, type your name and the access code, and tap **Start**. Each person uses their own name. Using the same name on two phones shares that person's bar between them.

---

## Editing recipes in the Sheet

Changes show up the next time someone opens the app, or straight away if they tap their name and then **Sync now**. After editing, use **Home Bar > Check recipes** to catch mistakes. Problems are also listed in the app's Settings.

**Ingredients tab**

| Column | What to put |
|---|---|
| ID | A short one-word code, lower case, no spaces, for example `vodka` or `gingerbeer` |
| Name | What people see, for example `Ginger beer` |
| Category | The heading it sits under, for example `Mixers`. A new category makes a new heading |

**Drinks tab**

| Column | What to put |
|---|---|
| Name | The drink name. Each name must be unique |
| Section | The heading it sits under on the Drinks tab, for example `Vodka`, `Rum`, `Mocktails` |
| Glass | One of `coupe`, `rocks`, `highball`, `wine`, `shot`, `mug`, `flute` |
| Colour | The drink's colour for its little glass picture, as a hex code, for example `#e0457b` |
| Ingredients | One per line, as `ID: amount`. Use ` / ` between IDs when either will do, and add `(optional)` at the end for garnishes and extras. For example:<br>`vodka: 40 ml`<br>`cointreau / triplesec: 15 ml`<br>`orange: twist (optional)` |
| Method | One step per line |
| Tip | Optional note shown under the method |
| Types | Comma separated filters it appears under, for example `Classics, Cocktails, Sours`. A new type makes a new filter |

To start a new line inside a cell, press **Ctrl + Enter** (Windows) or **⌘ + Enter** (Mac).

**People tab**

The app fills this in. Each row is one person: their ticked ingredient IDs, bar tools, favourite drinks and when they last changed anything. To remove someone, delete their row. Please don't rename the columns.

## Changing things later

- **Changed `Code.gs` or the access code?** In Apps Script, go to **Deploy > Manage deployments**, click the pencil, set **Version** to **New version**, and click **Deploy**. This keeps the same URL. (A "New deployment" would give a new URL, which you would then need to put in `config.js`.) After changing the access code, everyone is asked to enter the new one.
- **Changed a file in `docs`?** Commit it on GitHub, and also change `homebar-v1` to `homebar-v2` (and so on) at the top of `docs/sw.js`, so phones fetch the new version. Phones pick it up the next time the app is opened with a connection, or the time after.
- **Using the app without the Sheet:** leave `scriptUrl` empty. The app then works on its own with the built-in recipes and saves ticks only on that phone.

## Good to know

- There are no passwords. Anyone with the access code can sign in as any name, see the list of names, and change anyone's ticks. That is fine for a household or a group of friends, but don't put anything private in the Sheet.
- The app keeps working offline. Changes made offline are saved on the phone and sent to the Sheet when it reconnects. If two phones change the same person's bar at the same time, the most recent change wins.
- The coloured dot on your name shows sync status: green is up to date, amber is syncing, red is a problem (tap for details) and grey is offline.

## Troubleshooting

| What you see | What to do |
|---|---|
| "Could not reach the Google Sheet" | Check the URL in `docs/config.js` ends in `/exec`, and that the deployment has **Who has access: Anyone** |
| "That access code is not right" | Check `ACCESS_CODE` in `Code.gs`. If you changed it, make a new version of the deployment (see above) |
| No **Home Bar** menu in the Sheet | Reload the Sheet and wait a few seconds. Check both `Code.gs` and `Seed` were saved |
| The GitHub page shows a 404 | Wait a few minutes after turning on Pages, and check the folder is set to **/docs** |
| An edited drink is missing from the app | Run **Home Bar > Check recipes**. A drink with an unknown ingredient ID is shown without that ingredient, and a drink with no valid ingredients is left out |
| No "Add to Home Screen" on iPhone | Open the address in Safari rather than another browser |
