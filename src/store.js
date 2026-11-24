'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.join(os.homedir(), '.config', 'jarvis');
const DATA_FILE = path.join(DATA_DIR, 'store.json');

function empty() {
  return { tasks: [], reminders: [], habits: [] };
}

function ensureDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function load() {
  try {
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    const data = JSON.parse(raw);
    return {
      tasks: Array.isArray(data.tasks) ? data.tasks : [],
      reminders: Array.isArray(data.reminders) ? data.reminders : [],
      habits: Array.isArray(data.habits) ? data.habits : [],
    };
  } catch {
    return empty();
  }
}

function save(data) {
  ensureDir();
  const tmp = `${DATA_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, DATA_FILE);
  return data;
}

function uid() {
  return crypto.randomUUID ? crypto.randomUUID() : `id-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function nowIso() {
  return new Date().toISOString();
}

function normalizeTitle(title) {
  return String(title ?? '').replace(/\s+/g, ' ').trim();
}

function addTask(title, opts = {}) {
  const clean = normalizeTitle(title);
  if (!clean) throw new Error('título da tarefa vazio');
  const data = load();
  const item = {
    id: uid(),
    title: clean,
    done: false,
    createdAt: nowIso(),
    dueAt: opts.dueAt || null,
    completedAt: null,
  };
  data.tasks.push(item);
  save(data);
  return item;
}

function listTasks({ includeDone = false } = {}) {
  const data = load();
  const items = includeDone ? data.tasks : data.tasks.filter((t) => !t.done);
  return items.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
}

function completeTask(query) {
  const data = load();
  const item = findByIdOrTitle(data.tasks, query);
  if (!item) return null;
  item.done = true;
  item.completedAt = nowIso();
  save(data);
  return item;
}

function removeTask(query) {
  const data = load();
  const idx = findIndexByIdOrTitle(data.tasks, query);
  if (idx < 0) return null;
  const [removed] = data.tasks.splice(idx, 1);
  save(data);
  return removed;
}

function addReminder(title, at, opts = {}) {
  const clean = normalizeTitle(title);
  if (!clean) throw new Error('título do lembrete vazio');
  if (!at) throw new Error('horário do lembrete ausente');
  const data = load();
  const item = {
    id: uid(),
    title: clean,
    at: new Date(at).toISOString(),
    createdAt: nowIso(),
    firedAt: null,
    dismissed: false,
    note: normalizeTitle(opts.note) || null,
  };
  data.reminders.push(item);
  save(data);
  return item;
}

function listReminders({ includeFired = false } = {}) {
  const data = load();
  const items = includeFired ? data.reminders : data.reminders.filter((r) => !r.firedAt && !r.dismissed);
  return items.sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

function removeReminder(query) {
  const data = load();
  const idx = findIndexByIdOrTitle(data.reminders, query);
  if (idx < 0) return null;
  const [removed] = data.reminders.splice(idx, 1);
  save(data);
  return removed;
}

function addHabit(title, opts = {}) {
  const clean = normalizeTitle(title);
  if (!clean) throw new Error('título do hábito vazio');
  const data = load();
  const item = {
    id: uid(),
    title: clean,
    schedule: normalizeTitle(opts.schedule) || null,
    createdAt: nowIso(),
    lastDoneAt: null,
    active: true,
  };
  data.habits.push(item);
  save(data);
  return item;
}

function listHabits({ includeInactive = false } = {}) {
  const data = load();
  const items = includeInactive ? data.habits : data.habits.filter((h) => h.active);
  return items.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
}

function removeHabit(query) {
  const data = load();
  const idx = findIndexByIdOrTitle(data.habits, query);
  if (idx < 0) return null;
  const [removed] = data.habits.splice(idx, 1);
  save(data);
  return removed;
}

function completeHabit(query) {
  const data = load();
  const item = findByIdOrTitle(data.habits, query);
  if (!item) return null;
  item.lastDoneAt = nowIso();
  item.active = true;
  save(data);
  return item;
}

function findByIdOrTitle(list, query) {
  const q = normalizeTitle(query).toLowerCase();
  if (!q) return null;
  const byId = list.find((item) => item.id === query || item.id.toLowerCase().startsWith(q));
  if (byId) return byId;
  const exact = list.find((item) => String(item.title).toLowerCase() === q);
  if (exact) return exact;
  return list.find((item) => String(item.title).toLowerCase().includes(q)) || null;
}

function findIndexByIdOrTitle(list, query) {
  const item = findByIdOrTitle(list, query);
  if (!item) return -1;
  return list.findIndex((x) => x.id === item.id);
}

function summary() {
  const data = load();
  return {
    tasks: data.tasks.filter((t) => !t.done).length,
    reminders: data.reminders.filter((r) => !r.firedAt && !r.dismissed).length,
    habits: data.habits.filter((h) => h.active).length,
  };
}

module.exports = {
  DATA_FILE,
  load,
  save,
  addTask,
  listTasks,
  completeTask,
  removeTask,
  addReminder,
  listReminders,
  removeReminder,
  addHabit,
  listHabits,
  removeHabit,
  completeHabit,
  summary,
};
