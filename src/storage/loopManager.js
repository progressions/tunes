const fs = require('fs');
const path = require('path');

const ROOT_DIR = process.cwd();
const LOOPS_DIR = path.join(ROOT_DIR, 'loops');
const THEMES_DIR = path.join(ROOT_DIR, 'themes');
const SESSIONS_DIR = path.join(ROOT_DIR, 'sessions');
const LAST_SESSION_FILE = path.join(SESSIONS_DIR, 'last_session_loop.json');

function ensureDirectories() {
  [LOOPS_DIR, THEMES_DIR, SESSIONS_DIR].forEach((dir) => {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  });
}

function sanitizeName(name) {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_\-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 64) || 'loop';
}

function loopFilePath(name) {
  return path.join(LOOPS_DIR, `${sanitizeName(name)}.json`);
}

function normalizeDisplayName(name, fallback = 'loop') {
  const trimmed = (name || '').trim();
  return trimmed || fallback;
}

function uniqueLoopTarget(name, ignoreFile) {
  ensureDirectories();
  const base = sanitizeName(name);
  let candidate = base;
  let attempt = 1;
  const ignore = ignoreFile ? path.join(LOOPS_DIR, ignoreFile) : null;
  let filePath = path.join(LOOPS_DIR, `${candidate}.json`);
  while (fs.existsSync(filePath) && filePath !== ignore) {
    candidate = `${base}_${attempt}`;
    attempt += 1;
    filePath = path.join(LOOPS_DIR, `${candidate}.json`);
  }
  return { slug: candidate, filePath };
}

function saveLoop(loop) {
  ensureDirectories();
  const displayName = normalizeDisplayName(loop.name || loop.generatedName || 'loop');
  const { slug, filePath } = uniqueLoopTarget(displayName);
  const payload = {
    meta: {
      name: displayName,
      slug,
      createdAt: new Date().toISOString(),
    },
    state: loop.state,
    seeds: loop.seeds,
    patterns: loop.patterns,
  };
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), 'utf8');
  return { path: filePath, name: displayName, slug };
}

function listLoops() {
  ensureDirectories();
  if (!fs.existsSync(LOOPS_DIR)) {
    return [];
  }
  return fs
    .readdirSync(LOOPS_DIR)
    .filter((file) => file.endsWith('.json'))
    .map((file) => {
      const raw = fs.readFileSync(path.join(LOOPS_DIR, file), 'utf8');
      const data = JSON.parse(raw);
      return {
        ...data.meta,
        file,
        state: data.state,
        seeds: data.seeds,
        patterns: data.patterns,
      };
    });
}

function deleteLoop(fileName) {
  const filePath = path.join(LOOPS_DIR, fileName);
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
    return true;
  }
  return false;
}

function renameLoop(fileName, newName) {
  const oldPath = path.join(LOOPS_DIR, fileName);
  if (!fs.existsSync(oldPath)) {
    return false;
  }
  const raw = JSON.parse(fs.readFileSync(oldPath, 'utf8'));
  const displayName = normalizeDisplayName(newName, raw.meta?.name || 'loop');
  const { slug, filePath } = uniqueLoopTarget(displayName, fileName);
  raw.meta = raw.meta || {};
  raw.meta.name = displayName;
  raw.meta.slug = slug;
  if (filePath !== oldPath) {
    fs.renameSync(oldPath, filePath);
  }
  fs.writeFileSync(filePath, JSON.stringify(raw, null, 2), 'utf8');
  return { file: path.basename(filePath), name: displayName };
}

function saveTheme(theme) {
  ensureDirectories();
  const safeName = sanitizeName(theme.name || `theme_${Date.now()}`);
  const filePath = path.join(THEMES_DIR, `${safeName}.json`);
  const payload = {
    meta: {
      name: theme.name || safeName,
      createdAt: new Date().toISOString(),
      length: theme.length,
      sourceLoop: theme.sourceLoop,
    },
    audio: Array.from(theme.samples || []),
    sampleRate: theme.sampleRate,
  };
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), 'utf8');
  return filePath;
}

function saveLastSession(loop) {
  ensureDirectories();
  fs.writeFileSync(LAST_SESSION_FILE, JSON.stringify(loop, null, 2), 'utf8');
}

function loadLastSession() {
  try {
    const raw = fs.readFileSync(LAST_SESSION_FILE, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    return null;
  }
}

module.exports = {
  ensureDirectories,
  saveLoop,
  listLoops,
  deleteLoop,
  renameLoop,
  saveTheme,
  saveLastSession,
  loadLastSession,
};
