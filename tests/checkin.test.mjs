import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { Phone, HOUR, MINUTE } from './phone.mjs';

const EMAIL = 'eric@example.com';
const PASSWORD = 'squat-rack';
const TODAY = '2026-10-19'; // the Phone's clock starts here (see phone.mjs)

let phones = [];
afterEach(() => { phones.forEach(p => p.kill()); phones = []; });

function newPhone(cloud) {
  const phone = new Phone(cloud);
  phones.push(phone);
  return phone;
}

// ───── automatic check-in ─────

test('finishing every set of an exercise and ending the workout lights that part today', async () => {
  const app = await newPhone().launch();
  await app.openRoutine('胸');
  app.addExercise('卧推', 3);
  app.completeSets(0, 3);
  await app.endWorkout();

  assert.deepEqual(
    { page: app.page, today: app.heat(TODAY), card: app.litToday('胸'), toast: app.toast },
    { page: 'home', today: ['胸'], card: true, toast: '胸已打卡' });
});

test('two of three sets is not enough: nothing lights and the app says so', async () => {
  const app = await newPhone().launch();
  await app.openRoutine('胸');
  app.addExercise('卧推', 3);
  app.completeSets(0, 2);
  await app.endWorkout();

  assert.deepEqual(
    { today: app.heat(TODAY), card: app.litToday('胸'), toast: app.toast },
    { today: [], card: false, toast: '没有做完的动作，今天不打卡' });
});

test('opening a part and leaving without training lights nothing', async () => {
  const app = await newPhone().launch();
  await app.openRoutine('胸');
  await app.endWorkout();

  assert.deepEqual(app.heat(TODAY), []);
});

test('an exercise lights the part it belongs to, even from another part’s card', async () => {
  const app = await newPhone().launch();
  app.addPart('肱肌');
  await app.openRoutine('胸');
  app.addExercise('卧推', 3);
  app.addExercise('锤式弯举', 3, '肱肌');
  app.completeSets(0, 3);
  app.completeSets(1, 3);
  await app.endWorkout();

  assert.deepEqual(
    { today: app.heat(TODAY), toast: app.toast, chest: app.litToday('胸'), brachialis: app.litToday('肱肌') },
    { today: ['胸', '肱肌'], toast: '胸、肱肌已打卡', chest: true, brachialis: true });
});

test('finishing only the other part’s exercise lights only that part', async () => {
  const app = await newPhone().launch();
  app.addPart('肱肌');
  await app.openRoutine('胸');
  app.addExercise('卧推', 3);
  app.addExercise('锤式弯举', 3, '肱肌');
  app.completeSets(0, 2);
  app.completeSets(1, 3);
  await app.endWorkout();

  assert.deepEqual(
    { today: app.heat(TODAY), chest: app.litToday('胸') },
    { today: ['肱肌'], chest: false });
});

test('the exercise keeps its part for next time', async () => {
  const phone = newPhone();
  const app = await phone.launch();
  app.addPart('肱肌');
  await app.openRoutine('胸');
  app.addExercise('锤式弯举', 3, '肱肌');
  await app.endWorkout();

  const again = await phone.launch();
  await again.openRoutine('胸');
  again.completeSets(0, 3);
  await again.endWorkout();

  assert.deepEqual(again.heat(TODAY), ['肱肌']);
});

test('a part the user adds can be trained and lights up', async () => {
  const app = await newPhone().launch();
  app.addPart('腿');
  await app.openRoutine('腿');
  app.addExercise('深蹲', 3);
  app.completeSets(0, 3);
  await app.endWorkout();

  assert.deepEqual({ cards: app.partCards, today: app.heat(TODAY) }, { cards: ['胸', '肩', '背', '腿'], today: ['腿'] });
});

test('a part name that already exists is refused', async () => {
  const app = await newPhone().launch();
  app.addPart('胸');

  assert.deepEqual({ cards: app.partCards, error: app.partError }, { cards: ['胸', '肩', '背'], error: '已经有“胸”了' });
});

test('workouts saved before parts existed still check in', async () => {
  const phone = newPhone();
  const set = { weight: 100, reps: 8, restSeconds: null };
  const routine = (displayName, exercises) => ({ displayName, lastTrainedAt: null, exercises });
  phone.disk['showup:state'] = JSON.stringify({
    routines: {
      chest: routine('胸', [{ name: '卧推', note: '', sets: [set, set, set] }]),
      shoulders: routine('肩', []),
      back: routine('背', []),
    },
    activeSession: null,
  });
  const app = await phone.launch();
  await app.openRoutine('胸');
  app.completeSets(0, 3);
  await app.endWorkout();

  assert.deepEqual({ cards: app.partCards, today: app.heat(TODAY) }, { cards: ['胸', '肩', '背'], today: ['胸'] });
});

test('a part missing from saved data does not come back', async () => {
  const phone = newPhone();
  phone.disk['showup:state'] = JSON.stringify({
    routines: { chest: { displayName: '胸', lastTrainedAt: null, exercises: [] } },
    partOrder: ['chest'],
    activeSession: null,
  });
  const app = await phone.launch();

  assert.deepEqual(app.partCards, ['胸']);
});

test('a workout that sat unended past 4 hours checks in on the day it started', async () => {
  const phone = newPhone();
  const app = await phone.launch();
  await app.openRoutine('胸');
  app.addExercise('卧推', 3);
  app.completeSets(0, 3);
  phone.advance(5 * HOUR); // now 03:00 the next day

  const reopened = await phone.launch();

  assert.deepEqual({ started: reopened.heat('2026-10-19'), next: reopened.heat('2026-10-20') }, { started: ['胸'], next: [] });
});

test('switching to another part saves the unfinished one and it checks in', async () => {
  const app = await newPhone().launch();
  await app.openRoutine('胸');
  app.addExercise('卧推', 3);
  app.completeSets(0, 3);
  await app.goHome();

  await app.openRoutine('背');
  await app.goHome();

  assert.deepEqual(app.heat(TODAY), ['胸']);
});

test('check-ins are still there after the app is closed and reopened', async () => {
  const phone = newPhone();
  const app = await phone.launch();
  await app.openRoutine('胸');
  app.addExercise('卧推', 3);
  app.completeSets(0, 3);
  await app.endWorkout();

  const reopened = await phone.launch();

  assert.deepEqual({ today: reopened.heat(TODAY), card: reopened.litDays('胸') }, { today: ['胸'], card: 1 });
});

test('the End workout button turns ready once an exercise is finished', async () => {
  const app = await newPhone().launch();
  await app.openRoutine('胸');
  app.addExercise('卧推', 2);
  const before = app.endReady;
  app.completeSets(0, 2);

  assert.deepEqual({ before, after: app.endReady }, { before: false, after: true });
});

// ───── by hand ─────

test('tapping a day adds a part to it, tapping again takes it off', async () => {
  const app = await newPhone().launch();

  app.toggleDay('2026-10-10', '背');
  const added = app.heat('2026-10-10');
  app.toggleDay('2026-10-10', '背');

  assert.deepEqual({ added, removed: app.heat('2026-10-10') }, { added: ['背'], removed: [] });
});

// ───── colours ─────

test('each part has its own colour, and parts past the seventh share grey', async () => {
  const app = await newPhone().launch();
  const added = ['腹肌', '腿', '上斜方肌', '肱肌', '小腿'];
  added.forEach(name => app.addPart(name));

  assert.deepEqual(
    ['胸', '肩', '背', ...added].map(name => app.partColor(name)),
    ['#c03809', '#bf8532', '#205bf7', '#00aa95', '#047745', '#8f81e8', '#9f40a8', '#8e8e93']);
});

test('a colour picked while adding a part is the one on its card and its days', async () => {
  const app = await newPhone().launch();
  app.addPart('腿', { color: '#9f40a8' });
  app.addPart('跑步', { color: '#ff2d95' }); // not one of the squares: from the phone's colour picker
  app.toggleDay(TODAY, '腿');
  app.toggleDay('2026-10-18', '跑步');

  assert.deepEqual(
    { cards: [app.partColor('腿'), app.partColor('跑步')], days: [app.heatColor(TODAY), app.heatColor('2026-10-18')] },
    { cards: ['#9f40a8', '#ff2d95'], days: ['#9f40a8', '#ff2d95'] });
});

test('a part’s colour can be changed later, and its old days change with it', async () => {
  const phone = newPhone();
  let app = await phone.launch();
  app.toggleDay('2026-10-10', '胸');
  app.editPart('胸', { color: '#9f40a8' });
  app = await phone.launch();

  assert.deepEqual({ card: app.partColor('胸'), day: app.heatColor('2026-10-10') }, { card: '#9f40a8', day: '#9f40a8' });
});

test('the sheet warns about a colour that can’t be told apart from another part’s, or from an empty day', async () => {
  const app = await newPhone().launch(); // 背 is #205bf7
  app.openAddPart('腿');
  const hint = color => { app.fillPart({ color }); return app.partSheet.hint; };

  assert.deepEqual(
    [hint('#205bf7'), hint('#2a5fe0'), hint('#00aa95'), hint('#202024')],
    ['跟“背”太像，格子上分不清', '跟“背”太像，格子上分不清', '', '太暗了，格子上看着像没练']);
});

test('a part’s own colour is no clash when changing it', async () => {
  const app = await newPhone().launch();
  app.openPart('背');

  assert.deepEqual(app.partSheet, { color: '#205bf7', goal: ['', ''], hint: '' });
});

// ───── goals ─────

const DAY = 24 * HOUR;

// The goal line on a part's card as the days go by: { days later: line }.
async function goalOver(phone, name, offsets) {
  const start = phone.now, lines = {};
  for (const n of offsets) {
    phone.now = start + n * DAY;
    lines[n] = (await phone.launch()).goalLine(name);
  }
  return lines;
}

test('a goal counts down from the last time the part was trained, and says how late it is', async () => {
  const phone = newPhone();
  const app = await phone.launch();
  app.addPart('腿', { goal: [10, 1] });
  const unset = app.goalLine('胸');
  const untrained = app.goalLine('腿');
  app.toggleDay(TODAY, '腿');

  assert.deepEqual({ unset, untrained, after: await goalOver(phone, '腿', [0, 3, 9, 10, 12]) }, {
    unset: '', untrained: '10 天内练 1 次',
    after: { 0: '10 天内练 1 次', 3: '7 天内练 1 次', 9: '明天到期，差 1 次', 10: '今天到期，差 1 次', 12: '超了 2 天，差 1 次' } });
});

test('training late meets the goal and starts the count again', async () => {
  const phone = newPhone();
  const app = await phone.launch();
  app.addPart('腿', { goal: [10, 1] });
  phone.advance(12 * DAY); // 2026-10-31
  const late = await phone.launch();
  const before = late.goalLine('腿');
  late.toggleDay('2026-10-31', '腿');

  assert.deepEqual([before, late.goalLine('腿')], ['超了 2 天，差 1 次', '10 天内练 1 次']);
});

test('a goal of several times says how many are left, and starts over once they’re all done', async () => {
  const phone = newPhone(); // October 19
  let app = await phone.launch();
  app.editPart('胸', { goal: [7, 3] });
  const lines = [app.goalLine('胸')];
  for (const day of ['2026-10-19', '2026-10-21', '2026-10-23']) {
    phone.now = Date.parse(`${day}T22:00:00Z`);
    app = await phone.launch();
    app.toggleDay(day, '胸');
    lines.push(app.goalLine('胸'));
  }

  assert.deepEqual(lines, ['7 天内练 3 次', '7 天内练 2 次', '5 天内练 1 次', '7 天内练 3 次']);
});

test('setting a goal counts from the last time trained when that already meets it, else from today', async () => {
  const app = await newPhone().launch();
  app.toggleDay('2026-10-16', '胸');  // 3 days ago
  app.toggleDay('2026-09-20', '肩');  // a month ago
  app.toggleDay('2026-10-18', '背');  // once, of the 3 times wanted
  app.editPart('胸', { goal: [10, 1] });
  app.editPart('肩', { goal: [10, 1] });
  app.editPart('背', { goal: [7, 3] });

  assert.deepEqual(['胸', '肩', '背'].map(n => app.goalLine(n)), ['7 天内练 1 次', '10 天内练 1 次', '7 天内练 3 次']);
});

test('finishing a workout moves its goal on', async () => {
  const phone = newPhone();
  const app = await phone.launch();
  app.editPart('胸', { goal: [7, 2] });
  await app.openRoutine('胸');
  app.addExercise('卧推', 1);
  app.completeSets(0, 1);
  await app.endWorkout();

  assert.equal(app.goalLine('胸'), '7 天内练 1 次');
});

test('the days of the parts Push replaced count towards its goal', async () => {
  const { app } = await pushPull({ chest: ['2026-10-17'], shoulders: ['2026-10-17'], back: ['2026-10-18'] });
  app.editPart('Push', { goal: [4, 1] });

  assert.equal(app.goalLine('Push'), '2 天内练 1 次');
});

test('a goal that makes no sense is refused and the sheet stays open', async () => {
  const app = await newPhone().launch();
  const tries = [[10, ''], ['', 1], [0, 0], [3, 4], ['abc', 1], [1.5, 1]].map(goal => {
    app.addPart('腿', { goal });
    return [app.partSheetOpen, app.partError];
  });

  const refused = [true, '天数和次数都要填整数，次数不能比天数多'];
  assert.deepEqual({ tries, cards: app.partCards }, { tries: tries.map(() => refused), cards: ['胸', '肩', '背'] });
});

test('a goal can be looked up, changed and taken off', async () => {
  const phone = newPhone();
  let app = await phone.launch();
  app.addPart('腿', { goal: [10, 1] });
  phone.advance(4 * DAY);
  app = await phone.launch();
  app.openPart('腿');
  const shown = app.partSheet.goal;
  app.fillPart({ color: '#9f40a8' }); // the goal itself isn't touched, so its count isn't either
  app.$('#part-add-confirm').click();
  const same = app.goalLine('腿');
  app.editPart('腿', { goal: [15, 1] });
  const changed = app.goalLine('腿');
  app.editPart('腿', { goal: ['', ''] });

  assert.deepEqual({ shown, same, changed, off: app.goalLine('腿') },
    { shown: ['10', '1'], same: '6 天内练 1 次', changed: '15 天内练 1 次', off: '' });
});

test('a part brought back with the goal it had starts counting from that day', async () => {
  const phone = newPhone();
  let app = await phone.launch();
  app.addPart('腿', { goal: [10, 1] });
  app.deletePart('腿');
  phone.advance(30 * DAY);
  app = await phone.launch();
  app.addPart('腿');

  assert.equal(app.goalLine('腿'), '10 天内练 1 次');
});

test('colours and goals are there on a new phone after signing in', async () => {
  const phone = newPhone();
  const app = await phone.launch();
  await app.register(EMAIL, PASSWORD);
  app.addPart('腿', { color: '#ff2d95', goal: [10, 1] });
  await phone.settle();

  const second = newPhone(phone.cloud);
  const there = await second.launch();
  await there.signIn(EMAIL, PASSWORD);
  assert.deepEqual([there.partColor('腿'), there.goalLine('腿')], ['#ff2d95', '10 天内练 1 次']);
});

test('coming back to the app the next day moves every count on a day', async () => {
  const phone = newPhone();
  const app = await phone.launch();
  app.addPart('腿', { goal: [10, 1] });
  app.toggleDay(TODAY, '腿');
  phone.advance(DAY);
  await app.comeBack();

  assert.deepEqual([app.cardStatus('腿'), app.goalLine('腿'), app.litToday('腿')], ['昨天', '9 天内练 1 次', false]);
});

// ───── old app data ─────

const OLD_APP_EXPORT = JSON.stringify({
  app: 'gym-log', version: 1, exportedAt: '2026-10-18T00:00:00.000Z', startDate: '2026-09-01',
  sections: [
    { id: 'chest', name: '胸', per: 20, mode: 'count' },
    { id: 'back', name: '背', per: 20, mode: 'count' },
    { id: 'shoulder', name: '肩膀', note: '侧平举', per: 3, mode: 'week' },
    { id: 'abs', name: '腹肌', per: 3, mode: 'week' },
  ],
  logs: {
    chest: ['2026-10-01', '2026-10-01', '2026-10-05'],
    back: ['2026-10-03'],
    shoulder: ['2026-10-05'],
    abs: ['2026-10-05', '2026-10-07'],
  },
});

test('old app records land on the heatmap day for day, with chest, back and shoulder matched to the existing parts', async () => {
  const app = await newPhone().launch();
  app.importOldData(OLD_APP_EXPORT);

  const days = ['2026-10-01', '2026-10-03', '2026-10-05', '2026-10-07'].map(d => app.heat(d));
  assert.deepEqual(
    { cards: app.partCards, days },
    { cards: ['胸', '肩', '背', '腹肌'], days: [['胸'], ['背'], ['胸', '肩', '腹肌'], ['腹肌']] });
});

test('importing the same old app data twice changes nothing', async () => {
  const app = await newPhone().launch();
  app.importOldData(OLD_APP_EXPORT);
  const once = ['2026-10-01', '2026-10-05'].map(d => app.heat(d));
  app.importOldData(OLD_APP_EXPORT);

  assert.deepEqual(
    { cards: app.partCards, days: ['2026-10-01', '2026-10-05'].map(d => app.heat(d)) },
    { cards: ['胸', '肩', '背', '腹肌'], days: once });
});

test('imported records are still there after the app is reopened', async () => {
  const phone = newPhone();
  const app = await phone.launch();
  app.importOldData(OLD_APP_EXPORT);

  const reopened = await phone.launch();

  assert.deepEqual(reopened.heat('2026-10-05'), ['胸', '肩', '腹肌']);
});

test('text that is not the old app’s data is refused and nothing changes', async () => {
  const app = await newPhone().launch();
  const said = app.importOldData('hello');

  assert.deepEqual({ cards: app.partCards, today: app.heat('2026-10-05'), said }, { cards: ['胸', '肩', '背'], today: [], said: '这不是旧 App 复制出来的数据。' });
});

test('a day with only an old record and a day with a new check-in both show', async () => {
  const app = await newPhone().launch();
  app.importOldData(OLD_APP_EXPORT);
  await app.openRoutine('胸');
  app.addExercise('卧推', 3);
  app.completeSets(0, 3);
  await app.endWorkout();

  assert.deepEqual({ old: app.heat('2026-10-05'), today: app.heat(TODAY) }, { old: ['胸', '肩', '腹肌'], today: ['胸'] });
});

// ───── cloud ─────

for (const cloudNewer of [true, false]) {
  test(`check-ins made on two phones at once are both kept (${cloudNewer ? 'the first phone’s' : 'the second phone’s'} data is newer)`, async () => {
    const a = newPhone();
    const appA = await a.launch();
    await appA.register(EMAIL, PASSWORD);
    const b = newPhone(a.cloud);
    const appB = await b.launch();
    await appB.signIn(EMAIL, PASSWORD);

    a.goOffline();
    if (cloudNewer) a.advance(HOUR); else b.advance(HOUR);
    appA.toggleDay('2026-10-10', '胸');
    appB.toggleDay('2026-10-12', '背');
    await a.settle(); // both uploads fail: there's no network
    await b.settle();
    await a.goOnline();
    await b.goOnline();
    const reA = await a.launch();
    const reB = await b.launch();

    const days = app => ['2026-10-10', '2026-10-12'].map(d => app.heat(d));
    assert.deepEqual({ a: days(reA), b: days(reB) }, { a: [['胸'], ['背']], b: [['胸'], ['背']] });
  });
}

test('records imported before signing in are not replaced by what is already in the cloud', async () => {
  const a = newPhone();
  const appA = await a.launch();
  await appA.register(EMAIL, PASSWORD);
  await appA.openRoutine('胸');
  appA.addExercise('卧推', 3);
  await appA.endWorkout();

  const b = newPhone(a.cloud);
  const appB = await b.launch();
  // Only chest, so the import adds days and no part: the days are all there is to keep.
  appB.importOldData(JSON.stringify({ sections: [{ id: 'chest', name: '胸' }], logs: { chest: ['2026-10-05'] } }));
  await appB.signIn(EMAIL, PASSWORD);

  assert.deepEqual(appB.heat('2026-10-05'), ['胸']);
});

// ───── looking back at a day ─────

// A chest workout on the Phone's today: 卧推 3 sets at 135×10 with a note, held for `minutes`.
async function chestWorkout(app, phone, minutes = 30) {
  await app.openRoutine('胸');
  app.addExercise('卧推', 3);
  app.editCell(0, 0, 'weight', 135);
  app.editCell(0, 0, 'reps', 10);
  app.writeNote(0, '腰贴紧座椅');
  phone.advance(minutes * 60 * 1000);
  await app.endWorkout();
}

test('tapping a day lists what was trained: names, weights, reps and notes', async () => {
  const phone = newPhone();
  const app = await phone.launch();
  await chestWorkout(app, phone);

  assert.deepEqual(await app.dayTraining(TODAY), [
    { part: '胸', exercises: [{ name: '卧推', sets: '135×10  0×0  0×0', note: '腰贴紧座椅' }] },
  ]);
});

test('the training on a day comes back on a new phone after signing in', async () => {
  const phone = newPhone();
  const app = await phone.launch();
  await app.register(EMAIL, PASSWORD);
  await chestWorkout(app, phone);

  const fresh = await newPhone(phone.cloud).launch();
  await fresh.signIn(EMAIL, PASSWORD);

  assert.deepEqual(await fresh.dayTraining(TODAY), [
    { part: '胸', exercises: [{ name: '卧推', sets: '135×10  0×0  0×0', note: '腰贴紧座椅' }] },
  ]);
});

test('a workout opened and closed within a minute is not listed', async () => {
  const phone = newPhone();
  const app = await phone.launch();
  await chestWorkout(app, phone, 1);

  assert.deepEqual(await app.dayTraining(TODAY), []);
});

test('parts saved without an order show chest, shoulders, back, as the cloud stores keys sorted', async () => {
  const phone = newPhone();
  const routine = displayName => ({ displayName, lastTrainedAt: null, exercises: [] });
  phone.disk['showup:state'] = JSON.stringify({
    routines: { back: routine('背'), chest: routine('胸'), shoulders: routine('肩') },
    activeSession: null,
  });

  assert.deepEqual((await phone.launch()).partCards, ['胸', '肩', '背']);
});

// ───── deleting a part ─────

// A phone with one finished chest workout: 卧推, 3 sets of 60×12, with a note.
async function trainedChest(cloud) {
  const phone = newPhone(cloud);
  const app = await phone.launch();
  await app.openRoutine('胸');
  app.addExercise('卧推', 3);
  for (let i = 0; i < 3; i++) { app.editCell(0, i, 'weight', 60); app.editCell(0, i, 'reps', 12); }
  app.writeNote(0, '座椅 4 档');
  app.completeSets(0, 3);
  phone.advance(HOUR);
  await app.endWorkout();
  return { phone, app };
}

test('a deleted part leaves the home page for good, and every day it was trained stays', async () => {
  const phone = newPhone();
  let app = await phone.launch();
  await app.register(EMAIL, PASSWORD);
  await app.openRoutine('胸');
  app.addExercise('卧推', 1);
  app.editCell(0, 0, 'weight', 60);
  app.editCell(0, 0, 'reps', 12);
  app.completeSets(0, 1);
  phone.advance(HOUR);
  await app.endWorkout();
  app.deletePart('胸');
  await phone.settle();

  app = await phone.launch();
  assert.deepEqual(
    { cards: app.partCards, backlog: app.backlog.map(e => e.name), today: app.heat(TODAY), training: await app.dayTraining(TODAY) },
    { cards: ['肩', '背'], backlog: ['卧推'], today: ['胸'],
      training: [{ part: '胸', exercises: [{ name: '卧推', sets: '60×12', note: '' }] }] });
});

test('an exercise picked up from the Backlog moves into the part chosen, with its weights and note', async () => {
  const { phone, app } = await trainedChest();
  app.deletePart('胸');
  app.pickUp('卧推', '背');
  const again = await phone.launch();

  assert.equal(again.hasBacklog, false);
  await again.openRoutine('背');
  assert.deepEqual({ weights: again.weights(0), note: again.note(0) }, { weights: [60, 60, 60], note: '座椅 4 档' });
});

test('an exercise picked up into the part being trained joins that workout and is there next time', async () => {
  const phone = newPhone();
  const app = await phone.launch();
  await app.openRoutine('胸');
  app.addExercise('卧推', 1);
  app.editCell(0, 0, 'weight', 60);
  await app.endWorkout();
  app.deletePart('胸');
  await app.openRoutine('背');
  app.addExercise('划船', 1);
  await app.goHome();
  app.pickUp('卧推', '背');
  await app.openRoutine('背');
  const during = app.weights(1);
  app.completeSets(1, 1);
  await app.endWorkout();
  await app.openRoutine('背');

  assert.deepEqual({ during, next: app.weights(1), today: app.heat(TODAY) }, { during: [60], next: [60], today: ['背'] });
});

test('adding a part with a deleted part’s name brings its days back', async () => {
  const { app } = await trainedChest();
  app.deletePart('胸');
  app.addPart('胸');

  assert.deepEqual(
    { cards: app.partCards, lit: app.litToday('胸'), backlog: app.backlog.map(e => e.name) },
    { cards: ['胸', '肩', '背'], lit: true, backlog: ['卧推'] });
});

test('a deleted part is found without its space, and comes back in its own colour unless another is picked', async () => {
  const { app } = await pushPull({ legs: ['2026-10-07'] });
  app.openAddPart('战斗力腿');
  const offered = app.partSheet.color;
  app.$('#part-add-confirm').click();
  const back = { cards: app.partCards, day: app.heat('2026-10-07'), color: app.partColor('战斗力 腿') };
  app.deletePart('战斗力 腿');
  app.addPart('战斗力 腿', { color: '#bf8532' });

  assert.deepEqual({ offered, back, picked: app.heatColor('2026-10-07') }, {
    offered: '#047745', back: { cards: ['Push', 'Pull', '战斗力 腿'], day: ['战斗力 腿'], color: '#047745' }, picked: '#bf8532' });
});

test('deleting the part being trained saves that workout first', async () => {
  const phone = newPhone();
  const app = await phone.launch();
  await app.register(EMAIL, PASSWORD);
  await app.openRoutine('胸');
  app.addExercise('卧推', 1);
  app.completeSets(0, 1);
  phone.advance(HOUR);
  await app.goHome();
  app.deletePart('胸');
  await phone.settle();

  assert.deepEqual(
    { today: app.heat(TODAY), history: (await app.dayTraining(TODAY)).map(w => w.exercises[0].name) },
    { today: ['胸'], history: ['卧推'] });
  await app.openRoutine('背');
  assert.deepEqual({ page: app.page, dialogs: phone.dialogs }, { page: 'workout', dialogs: [] });
});

test('a deleted part can’t be picked for a new exercise', async () => {
  const app = await newPhone().launch();
  app.deletePart('肩');
  await app.openRoutine('胸');

  assert.deepEqual(app.partChoices, ['胸', '背']);
});

test('an exercise whose part was deleted lights the card it’s in', async () => {
  const app = await newPhone().launch();
  await app.openRoutine('胸');
  app.addExercise('侧平举', 1, '肩');
  await app.endWorkout();
  app.deletePart('肩');
  await app.openRoutine('胸');
  app.completeSets(0, 1);
  await app.endWorkout();

  assert.deepEqual(app.heat(TODAY), ['胸']);
});

test('tapping a deleted part off a day by mistake can be undone in the same sheet', async () => {
  const { app } = await trainedChest();
  app.deletePart('胸');
  app.$(`#heat [data-iso="${TODAY}"]`).click();
  const chip = () => [...app.doc.querySelectorAll('#day-chips .chip')].find(c => c.textContent === '胸');
  chip().click();
  const off = app.heat(TODAY);
  chip().click();

  assert.deepEqual({ off, on: app.heat(TODAY) }, { off: [], on: ['胸'] });
});

test('once every colour is taken, a new part reuses a deleted part’s colour instead of grey', async () => {
  const app = await newPhone().launch();
  ['腿', '腹', '臂', '颈'].forEach(n => app.addPart(n));
  const red = app.partColor('胸');
  app.deletePart('胸');
  app.addPart('Push');

  assert.equal(app.partColor('Push'), red);
});

// ───── days of deleted parts, shown as Push or Pull ─────

const RED = '#c03809', BLUE = '#205bf7';

// A phone that trained by body part, then deleted those parts and kept only Push and Pull.
async function pushPull(logs) {
  const phone = newPhone();
  const part = (displayName, color, archived) => ({ displayName, color, lastTrainedAt: null, exercises: [], ...(archived ? { archived } : {}) });
  phone.disk['showup:state'] = JSON.stringify({
    routines: {
      push: part('Push', RED), pull: part('Pull', BLUE),
      chest: part('胸', RED, true), shoulders: part('肩', '#bf8532', true), back: part('背', BLUE, true),
      abs: part('腹肌', '#00aa95', true), legs: part('战斗力 腿', '#047745', true),
      traps: part('耸肩', '#8f81e8', true), arm: part('肱肌', '#9f40a8', true), neck: part('颈', '#8e8e93', true),
    },
    partOrder: ['push', 'pull', 'chest', 'shoulders', 'back', 'abs', 'legs', 'traps', 'arm', 'neck'],
    logs, backlog: [], activeSession: null,
  });
  return { phone, app: await phone.launch() };
}

test('with only Push and Pull left, the days of deleted parts show as one of the two, and legs not at all', async () => {
  const { app } = await pushPull({
    chest: ['2026-10-01', '2026-10-08'], shoulders: ['2026-10-01', '2026-10-02'], abs: ['2026-10-03'],
    back: ['2026-10-04', '2026-10-08'], arm: ['2026-10-04', '2026-10-05'], traps: ['2026-10-06'],
    legs: ['2026-10-03', '2026-10-07'],
  });
  const day = n => app.heat(`2026-10-0${n}`);

  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8].map(day), [
    ['Push'], ['Push'], ['Push'], ['Pull'], ['Pull'], ['Pull'], [], ['Push', 'Pull'],
  ]);
  assert.deepEqual([1, 5, 7].map(n => app.heatColor(`2026-10-0${n}`)), [RED, BLUE, '']);
});

test('the cards of Push and Pull count the days of the parts they replaced', async () => {
  const { app } = await pushPull({ chest: ['2026-10-17', '2026-10-10'], shoulders: ['2026-10-17'], arm: ['2026-10-18'], legs: [TODAY] });

  assert.deepEqual(
    { push: [app.cardStatus('Push'), app.litDays('Push')], pull: [app.cardStatus('Pull'), app.litDays('Pull')] },
    { push: ['2 天前', 2], pull: ['昨天', 1] });
});

test('a deleted part that is neither Push, Pull nor legs keeps its own name on its days', async () => {
  const { app } = await pushPull({ neck: ['2026-10-01'] });

  assert.deepEqual(app.heat('2026-10-01'), ['颈']);
});

test('a part still on the home page keeps its own days next to Push and Pull', async () => {
  const { app } = await pushPull({ chest: ['2026-10-01'] });
  app.addPart('胸'); // brings the deleted one back

  assert.deepEqual({ day: app.heat('2026-10-01'), push: app.cardStatus('Push') }, { day: ['胸'], push: '' });
});

test('an old day offers just Push and Pull; tapping one off and on again brings back the parts it stood for', async () => {
  const { phone, app } = await pushPull({ back: ['2026-10-04'], arm: ['2026-10-04'], legs: ['2026-10-04'] });
  app.$('#heat [data-iso="2026-10-04"]').click();
  const chips = () => [...app.doc.querySelectorAll('#day-chips .chip')].map(c => [c.textContent, c.getAttribute('aria-pressed')]);
  const tap = name => [...app.doc.querySelectorAll('#day-chips .chip')].find(c => c.textContent === name).click();
  const opened = chips();
  tap('Pull');
  const off = { chips: chips(), heat: app.heat('2026-10-04') };
  tap('Pull');
  const on = app.heat('2026-10-04');
  app.$('#day-done').click();
  app.deletePart('Pull'); // nothing stands in for the back and the arm any more
  const again = await phone.launch();

  assert.deepEqual({ opened, off, on, own: again.heat('2026-10-04') }, {
    opened: [['Push', 'false'], ['Pull', 'true']],
    off: { chips: [['Push', 'false'], ['Pull', 'false']], heat: [] },
    on: ['Pull'], own: ['背', '战斗力 腿', '肱肌'],
  });
});

test('a part deleted on one phone is deleted on the other, with its data', async () => {
  const { phone, app } = await trainedChest();
  await app.register(EMAIL, PASSWORD);
  const other = newPhone(phone.cloud);
  const b = await other.launch();
  await b.signIn(EMAIL, PASSWORD);
  phone.advance(MINUTE); // the other phone tells a change by its time
  app.deletePart('胸');
  await phone.settle();
  const again = await other.launch();

  assert.deepEqual({ cards: again.partCards, today: again.heat(TODAY) }, { cards: ['肩', '背'], today: ['胸'] });
  again.pickUp('卧推', '背');
  await again.openRoutine('背');
  assert.deepEqual(again.weights(0), [60, 60, 60]);
});

test('the Backlog is one plain list of the deleted parts’ exercises, and only there when it has some', async () => {
  const { app } = await trainedChest();
  await app.openRoutine('背');
  app.addExercise('划船', 1);
  await app.endWorkout();
  app.deletePart('肩'); // no exercises
  const before = app.hasBacklog;
  app.deletePart('胸');
  app.deletePart('背');

  assert.deepEqual({ before, cards: app.partCards, backlog: app.backlog }, {
    before: false, cards: [],
    backlog: [
      { name: '卧推', sets: '60×12  60×12  60×12', note: '座椅 4 档' },
      { name: '划船', sets: '0×0', note: '' },
    ] });
});

test('exercises a part was deleted with before the Backlog was a list are in it too', async () => {
  const phone = newPhone();
  const part = (displayName, exercises, archived) => ({ displayName, color: '#c03809', lastTrainedAt: null, exercises, ...(archived ? { archived } : {}) });
  phone.disk['showup:state'] = JSON.stringify({
    routines: {
      chest: part('胸', [{ name: '卧推', note: '', sets: [{ weight: 60, reps: 12, restSeconds: null }] }], true),
      back: part('背', []),
    },
    partOrder: ['chest', 'back'], logs: { chest: [TODAY] }, activeSession: null,
  });
  const app = await phone.launch();

  assert.deepEqual({ cards: app.partCards, backlog: app.backlog.map(e => e.name), today: app.heat(TODAY) }, { cards: ['背'], backlog: ['卧推'], today: ['胸'] });
});

test('a phone with nothing but a Backlog keeps it when signing in to an account with older data', async () => {
  const a = newPhone();
  const appA = await a.launch();
  await appA.register(EMAIL, PASSWORD);
  await appA.openRoutine('背');
  appA.addExercise('划船', 1);
  await appA.endWorkout();

  const b = newPhone(a.cloud);
  b.advance(HOUR);
  const appB = await b.launch();
  await appB.openRoutine('胸');
  appB.addExercise('卧推', 1);
  await appB.endWorkout();
  appB.deletePart('胸');
  await appB.signIn(EMAIL, PASSWORD);

  assert.deepEqual(appB.backlog.map(e => e.name), ['卧推']);
});

test('looking at the Backlog in the middle of a workout neither ends it nor starts another', async () => {
  const phone = newPhone();
  const app = await phone.launch();
  await app.register(EMAIL, PASSWORD);
  await app.openRoutine('胸');
  app.addExercise('卧推', 1);
  await app.endWorkout();
  app.deletePart('胸');
  await app.openRoutine('背');
  app.addExercise('划船', 2);
  app.completeSets(0, 1);
  await app.goHome();
  app.backlog;
  await app.openRoutine('背');
  app.tapAction(0, 1);
  await app.endWorkout();

  assert.deepEqual({ page: app.page, dialogs: phone.dialogs, today: app.heat(TODAY) }, { page: 'home', dialogs: [], today: ['背'] });
});

test('a part’s card says nothing until it is trained, then that it’s in progress, then when it was', async () => {
  const phone = newPhone();
  const app = await phone.launch();
  const untouched = app.cardStatus('胸');
  await app.openRoutine('胸');
  app.addExercise('卧推', 1);
  await app.goHome();
  const during = app.cardStatus('胸');
  await app.openRoutine('胸');
  app.completeSets(0, 1);
  await app.endWorkout();

  assert.deepEqual({ untouched, during, after: app.cardStatus('胸') }, { untouched: '', during: '进行中', after: '今天' });
});

// ───── an exercise: delete it, or move it to the Backlog ─────

// A chest workout in progress with 卧推 (60×12, noted) and 飞鸟, one set each.
async function chestInProgress() {
  const phone = newPhone();
  const app = await phone.launch();
  await app.register(EMAIL, PASSWORD);
  await app.openRoutine('胸');
  app.addExercise('卧推', 1);
  app.editCell(0, 0, 'weight', 60);
  app.editCell(0, 0, 'reps', 12);
  app.writeNote(0, '座椅 4 档');
  app.addExercise('飞鸟', 1);
  return { phone, app };
}

test('moving an exercise to the Backlog takes it out of the part and keeps its weights and note', async () => {
  const { phone, app } = await chestInProgress();
  app.shelveExercise(0);
  const during = app.exerciseNames;
  await app.endWorkout();
  const again = await phone.launch();

  assert.deepEqual({ during, backlog: again.backlog, dialogs: phone.dialogs },
    { during: ['飞鸟'], backlog: [{ name: '卧推', sets: '60×12', note: '座椅 4 档' }], dialogs: [] });
  await again.openRoutine('胸');
  assert.deepEqual(again.exerciseNames, ['飞鸟']);
});

test('deleting an exercise does not put it in the Backlog', async () => {
  const { app } = await chestInProgress();
  app.deleteExercise(0);

  assert.deepEqual({ left: app.exerciseNames, backlog: app.hasBacklog }, { left: ['飞鸟'], backlog: false });
});

test('an exercise done today and then moved to the Backlog still counts for today', async () => {
  const { phone, app } = await chestInProgress();
  app.completeSets(0, 1);
  app.shelveExercise(0);
  phone.advance(HOUR);
  await app.endWorkout();

  assert.deepEqual(
    { today: app.heat(TODAY), training: (await app.dayTraining(TODAY))[0].exercises.map(e => `${e.name} ${e.sets}`) },
    { today: ['胸'], training: ['飞鸟 0×0', '卧推 60×12'] });
});

test('moving an exercise to the Backlog by mistake is undone by picking it up, sets done and all', async () => {
  const { phone, app } = await chestInProgress();
  app.completeSets(0, 1);
  app.shelveExercise(0);
  await app.goHome();
  app.pickUp('卧推', '胸');
  await app.openRoutine('胸');
  phone.advance(HOUR);
  await app.endWorkout();

  assert.deepEqual(
    { today: app.heat(TODAY), training: (await app.dayTraining(TODAY))[0].exercises.map(e => e.name), backlog: app.hasBacklog },
    { today: ['胸'], training: ['飞鸟', '卧推'], backlog: false });
});

test('taking an exercise out while resting in a later one leaves that rest running', async () => {
  const phone = newPhone();
  const app = await phone.launch();
  await app.openRoutine('胸');
  app.addExercise('卧推', 1);
  app.addExercise('飞鸟', 2);
  app.tapAction(1, 0); // rest
  app.shelveExercise(0);
  phone.advance(MINUTE);
  app.tapAction(0, 0); // end rest

  assert.match(app.row(0, 0).children[3].textContent, /1:00/);
});
