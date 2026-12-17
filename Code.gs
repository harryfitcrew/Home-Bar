/**
 * Home Bar: Google Sheets backend.
 *
 * The Sheet holds three tabs:
 *   Ingredients  ID | Name | Category
 *   Drinks       Name | Section | Glass | Colour | Ingredients | Method | Tip | Types
 *   People       Name | Ingredients | Tools | Favourites | Last updated
 *
 * The app reads recipes from Ingredients and Drinks, and reads and writes one
 * row of People per person. See README.md for setup.
 */

// Change this before you deploy. Everyone using the app types it in once.
var ACCESS_CODE = 'change-me';

var TABS = {
  ingredients: { name: 'Ingredients', head: ['ID', 'Name', 'Category'] },
  drinks: { name: 'Drinks', head: ['Name', 'Section', 'Glass', 'Colour', 'Ingredients', 'Method', 'Tip', 'Types'] },
  people: { name: 'People', head: ['Name', 'Ingredients', 'Tools', 'Favourites', 'Last updated'] }
};
var GLASSES = ['coupe', 'rocks', 'highball', 'wine', 'shot', 'mug', 'flute'];

/* ---------- Menu ---------- */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Home Bar')
    .addItem('Set up sheet', 'setupSheet')
    .addItem('Check recipes', 'checkRecipes')
    .addToUi();
}

function setupSheet() {
  var ss = SpreadsheetApp.getActive();
  var ui = SpreadsheetApp.getUi();
  var existing = [TABS.ingredients.name, TABS.drinks.name].filter(function (n) {
    var sh = ss.getSheetByName(n);
    return sh && sh.getLastRow() > 1;
  });
  if (existing.length) {
    var r = ui.alert('Replace recipes?',
      'The ' + existing.join(' and ') + ' tab already has rows. Replace them with the starter recipes? The People tab is not touched.',
      ui.ButtonSet.YES_NO);
    if (r !== ui.Button.YES) return;
  }
  writeTab_(ss, TABS.ingredients, SEED_INGREDIENTS);
  writeTab_(ss, TABS.drinks, SEED_DRINKS);
  var people = ss.getSheetByName(TABS.people.name) || ss.insertSheet(TABS.people.name);
  if (people.getLastRow() === 0) people.appendRow(TABS.people.head);
  styleHeader_(people, TABS.people.head.length);
  people.setColumnWidths(2, 3, 260);

  var drinks = ss.getSheetByName(TABS.drinks.name);
  drinks.setColumnWidth(1, 190);
  drinks.setColumnWidth(5, 260);
  drinks.setColumnWidth(6, 360);
  drinks.setColumnWidth(7, 220);
  drinks.setColumnWidth(8, 200);
  drinks.getRange(2, 1, Math.max(drinks.getLastRow() - 1, 1), 8).setVerticalAlignment('top').setWrap(true);
  drinks.getRange(2, 3, Math.max(drinks.getLastRow() - 1, 1), 1).setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList(GLASSES, true).setAllowInvalid(false).build());
  ss.getSheetByName(TABS.ingredients.name).setColumnWidth(2, 260);

  var first = ss.getSheets()[0];
  if (first.getName() === 'Sheet1' && first.getLastRow() === 0) ss.deleteSheet(first);
  ui.alert('Done', 'The Ingredients, Drinks and People tabs are ready. Next: Deploy > New deployment (see README).', ui.ButtonSet.OK);
}

function writeTab_(ss, tab, rows) {
  var sh = ss.getSheetByName(tab.name) || ss.insertSheet(tab.name);
  sh.clear();
  sh.getRange(1, 1, 1, tab.head.length).setValues([tab.head]);
  if (rows.length) {
    var range = sh.getRange(2, 1, rows.length, tab.head.length);
    range.setNumberFormat('@'); // keep everything as plain text so nothing turns into a date or number
    range.setValues(rows);
  }
  styleHeader_(sh, tab.head.length);
}

function styleHeader_(sh, n) {
  sh.getRange(1, 1, 1, n).setFontWeight('bold').setBackground('#1e1e1c').setFontColor('#ffffff');
  sh.setFrozenRows(1);
}

function checkRecipes() {
  var result = readData_();
  var ui = SpreadsheetApp.getUi();
  if (!result.warnings.length) {
    ui.alert('All good', result.data.drinks.length + ' drinks and ' + result.data.ingredients.length + ' ingredients, no problems found.', ui.ButtonSet.OK);
  } else {
    ui.alert(result.warnings.length + ' thing(s) to fix', result.warnings.slice(0, 30).join('\n'), ui.ButtonSet.OK);
  }
}

/* ---------- Web app ---------- */

function doGet(e) {
  return handle_(e && e.parameter ? e.parameter : {});
}

function doPost(e) {
  var body = {};
  try { body = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: 'Bad request' }); }
  return handle_(body);
}

function handle_(p) {
  try {
    if (String(p.code || '') !== ACCESS_CODE) return json_({ ok: false, error: 'Wrong access code' });
    var action = p.action;
    if (action === 'load') {
      var r = readData_();
      var out = { ok: true, data: r.data, warnings: r.warnings, people: listPeople_() };
      if (p.name) out.person = readPerson_(p.name);
      return json_(out);
    }
    if (action === 'people') return json_({ ok: true, people: listPeople_() });
    if (action === 'save') return json_({ ok: true, person: savePerson_(p) });
    return json_({ ok: false, error: 'Unknown action' });
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------- Recipes ---------- */

function rows_(name) {
  var sh = SpreadsheetApp.getActive().getSheetByName(name);
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getDisplayValues();
}

function readData_() {
  return parseData_(rows_(TABS.ingredients.name), rows_(TABS.drinks.name));
}

/** Turns sheet rows into the app's format. Kept free of Sheets calls so it can be tested. */
function parseData_(ingRows, drinkRows) {
  var warnings = [];
  var ingredients = [];
  var ids = {};
  ingRows.forEach(function (r, i) {
    var id = String(r[0] || '').trim().toLowerCase();
    var name = String(r[1] || '').trim();
    var cat = String(r[2] || '').trim() || 'Other';
    if (!id && !name) return;
    if (!id) { warnings.push('Ingredients row ' + (i + 2) + ': missing ID'); return; }
    if (/[\s\/:|,]/.test(id)) { warnings.push('Ingredients row ' + (i + 2) + ': ID "' + id + '" should be one word with no spaces or / : , |'); return; }
    if (ids[id]) { warnings.push('Ingredients row ' + (i + 2) + ': ID "' + id + '" is used twice'); return; }
    ids[id] = true;
    ingredients.push([id, name || id, cat]);
  });

  var drinks = [];
  var seen = {};
  drinkRows.forEach(function (r, i) {
    var row = i + 2;
    var n = String(r[0] || '').trim();
    if (!n) return;
    if (seen[n.toLowerCase()]) { warnings.push('Drinks row ' + row + ': "' + n + '" is listed twice'); return; }
    seen[n.toLowerCase()] = true;
    var glass = String(r[2] || '').trim().toLowerCase();
    if (GLASSES.indexOf(glass) < 0) {
      warnings.push('Drinks row ' + row + ' (' + n + '): glass "' + glass + '" is not one of ' + GLASSES.join(', ') + '. Using highball.');
      glass = 'highball';
    }
    var col = String(r[3] || '').trim();
    if (!/^#[0-9a-f]{6}$/i.test(col)) col = '#d9c2a0';
    var items = [];
    String(r[4] || '').split(/\r?\n/).forEach(function (line) {
      line = line.trim();
      if (!line) return;
      var at = line.indexOf(':');
      var left = at < 0 ? line : line.slice(0, at);
      var amount = at < 0 ? '' : line.slice(at + 1).trim();
      var opt = /\(optional\)\s*$/i.test(amount);
      if (opt) amount = amount.replace(/\s*\(optional\)\s*$/i, '');
      var alts = left.split('/').map(function (s) { return s.trim().toLowerCase(); }).filter(String);
      var unknown = alts.filter(function (a) { return !ids[a]; });
      if (unknown.length) warnings.push('Drinks row ' + row + ' (' + n + '): unknown ingredient ID "' + unknown.join('", "') + '"');
      alts = alts.filter(function (a) { return ids[a]; });
      if (!alts.length) return;
      items.push(opt ? [alts.join('|'), amount, 1] : [alts.join('|'), amount]);
    });
    if (!items.length) { warnings.push('Drinks row ' + row + ' (' + n + '): no ingredients, skipped'); return; }
    var method = String(r[5] || '').split(/\r?\n/).map(function (s) { return s.trim(); }).filter(String);
    var d = {
      n: n,
      c: String(r[1] || '').trim() || 'Other',
      g: glass,
      col: col,
      i: items,
      m: method,
      y: String(r[7] || '').split(',').map(function (s) { return s.trim(); }).filter(String)
    };
    var tip = String(r[6] || '').trim();
    if (tip) d.t = tip;
    drinks.push(d);
  });
  return { data: { ingredients: ingredients, drinks: drinks }, warnings: warnings };
}

/* ---------- People ---------- */

function peopleSheet_() {
  var ss = SpreadsheetApp.getActive();
  var sh = ss.getSheetByName(TABS.people.name);
  if (!sh) { sh = ss.insertSheet(TABS.people.name); sh.appendRow(TABS.people.head); styleHeader_(sh, 5); }
  return sh;
}

function cleanName_(name) {
  return String(name || '').replace(/\s+/g, ' ').trim().slice(0, 40);
}

function listPeople_() {
  return rows_(TABS.people.name).map(function (r) { return String(r[0]).trim(); }).filter(String);
}

function findPerson_(sh, name) {
  var key = cleanName_(name).toLowerCase();
  if (!key || sh.getLastRow() < 2) return -1;
  var names = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getDisplayValues();
  for (var i = 0; i < names.length; i++) if (String(names[i][0]).trim().toLowerCase() === key) return i + 2;
  return -1;
}

function splitList_(v) {
  return String(v || '').split(/[,\n]/).map(function (s) { return s.trim(); }).filter(String);
}

function readPerson_(name) {
  var sh = peopleSheet_();
  var row = findPerson_(sh, name);
  if (row < 0) return null;
  var v = sh.getRange(row, 1, 1, 5).getValues()[0];
  return {
    name: String(v[0]).trim(),
    owned: splitList_(v[1]),
    tools: splitList_(v[2]),
    fav: splitList_(v[3]),
    updated: v[4] instanceof Date ? v[4].getTime() : 0
  };
}

function savePerson_(p) {
  var name = cleanName_(p.name);
  if (!name) throw new Error('Name is missing');
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sh = peopleSheet_();
    var row = findPerson_(sh, name);
    var current = row > 0 ? readPerson_(name) : null;
    var updated = Number(p.updated) || Date.now();
    // Last change wins: ignore a save that is older than what is already stored.
    if (current && current.updated > updated) return current;
    var values = [[
      row > 0 ? current.name : name,
      (p.owned || []).join(', '),
      (p.tools || []).join(', '),
      (p.fav || []).join(', '),
      new Date(updated)
    ]];
    if (row < 0) row = sh.getLastRow() + 1;
    sh.getRange(row, 1, 1, 5).setValues(values);
    sh.getRange(row, 5).setNumberFormat('d mmm yyyy h:mm');
    return readPerson_(name);
  } finally {
    lock.releaseLock();
  }
}
