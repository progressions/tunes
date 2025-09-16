const readline = require('readline');
const fs = require('fs');
const path = require('path');
let Speaker;
try {
  Speaker = require('speaker');
} catch (err) {
  Speaker = null;
}
const { ChiptuneEngine } = require('../audio/chiptuneEngine');
const {
  ensureDirectories,
  saveLoop,
  listLoops,
  deleteLoop,
  renameLoop,
  saveLastSession,
  loadLastSession,
} = require('../storage/loopManager');
const {
  palette,
  colorize,
  gradient,
  genreGradient,
  centerText,
  padText,
  padAnsi,
  visibleLength,
  blend,
  clamp,
} = require('./theme');

const TEMPO_STEPS = [60, 72, 84, 96, 108, 120, 132, 144];
const KEYS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const LOOP_LENGTHS = [4, 8, 16];
const SCALES = ['major', 'minor', 'blues'];
const GENRES = ['soft', 'rock', 'bossa'];

const CHANNEL_NAMES = {
  pulse1: 'Ch1',
  pulse2: 'Ch2',
  triangle: 'Ch3',
  noise: 'Ch4',
};

const FLOW_CHARSETS = {
  pulse1: (value) => {
    if (value > 0.72) return '∿';
    if (value > 0.45) return '~';
    if (value > 0.2) return '=';
    return ' ';
  },
  pulse2: (value) => {
    if (value > 0.65) return '~';
    if (value > 0.35) return '≈';
    if (value > 0.15) return '-';
    return ' ';
  },
  triangle: (value) => {
    const blocks = [' ', '▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'];
    const index = Math.min(blocks.length - 1, Math.floor(value * (blocks.length - 1)));
    return blocks[index];
  },
  noise: (value) => {
    if (value > 0.7) return '▓';
    if (value > 0.45) return '▒';
    if (value > 0.25) return '░';
    return ' ';
  },
};

const HARMONY_CHANNEL_ORDER = ['pulse1', 'pulse2', 'triangle', 'noise'];
const HARMONY_CONTROL_LAYOUT = [
  [
    { key: 'P', label: 'Add Note' },
    { key: 'M', label: 'Mute Channel' },
    { key: '[', label: 'Prev Channel' },
    { key: ']', label: 'Next Channel' },
  ],
  [
    { key: 'H', label: 'Exit H Mode' },
    { key: 'B', label: 'Buffer' },
    { key: 'Ctrl+S', label: 'Save' },
    { key: 'Ctrl+L', label: 'Load' },
    { key: 'Q', label: 'Quit' },
  ],
  [
    { key: 'T', label: 'Tempo' },
    { key: 'G', label: 'Genre' },
    { key: 'K', label: 'Key' },
    { key: 'S', label: 'Scale' },
    { key: 'L', label: 'Loop' },
    { key: 'W', label: 'Swing' },
  ],
];

const HARMONY_SYMBOLS = {
  root: '∿',
  third: '≈',
  fifth: '~',
  seventh: '^',
  other: '·',
};

function normalizeIntervalValue(interval) {
  const mod = interval % 12;
  return mod < 0 ? mod + 12 : mod;
}

function classifyHarmonyInterval(interval, scale) {
  const normalized = normalizeIntervalValue(interval);
  if (normalized === 0) {
    return 'root';
  }
  if (scale === 'minor') {
    if (normalized === 3) {
      return 'third';
    }
    if (normalized === 10) {
      return 'seventh';
    }
  } else if (scale === 'blues') {
    if (normalized === 3) {
      return 'third';
    }
    if (normalized === 10) {
      return 'seventh';
    }
  } else if (normalized === 4) {
    return 'third';
  } else if (normalized === 11) {
    return 'seventh';
  }
  if (normalized === 7) {
    return 'fifth';
  }
  return 'other';
}

const CONTROL_LAYOUT = [
  [
    { key: 'T', label: 'Tempo' },
    { key: 'G', label: 'Genre' },
    { key: 'K', label: 'Key' },
    { key: 'S', label: 'Scale' },
    { key: 'L', label: 'Loop' },
    { key: 'W', label: 'Swing' },
  ],
  [
    { key: 'H', label: 'Harmony Mode' },
    { key: '3', label: 'Time' },
    { key: '4', label: 'Time' },
    { key: 'B', label: 'Buffer' },
    { key: 'Ctrl+S', label: 'Save' },
    { key: 'Ctrl+L', label: 'Load' },
    { key: 'Q', label: 'Quit' },
  ],
];

class AppInterface {
  constructor() {
    ensureDirectories();
    this.engine = new ChiptuneEngine();
    this.mode = 'live';
    this.bufferSelection = 0;
    this.bufferMessage = '';
    this.saveDialog = null;
    this.loadDialog = null;
    this.loopList = listLoops();
    this.needsRender = true;
    this.previewing = false;
    this.previewTimeout = null;
    this.previewState = null;
    this.statusTimer = null;
    this.lastRender = 0;
    this.currentLoopName = 'live';
    this.restorePrompt = null;
    this.engineStarted = false;
    this.displayState = this.engine.getState();
    this.paramHighlights = {};
    this.flowHistory = {
      pulse1: [],
      pulse2: [],
      triangle: [],
      noise: [],
    };
    this.maxFlowSamples = 400;
    this.lastLevels = null;
    this.harmonyStatus = this.engine.getHarmonyStatus();
    this.returnMode = 'live';
  }

  async start() {
    this.setupInput();
    this.bindEngineEvents();
    const restore = loadLastSession();
    if (restore && restore.state) {
      this.mode = 'restore';
      this.restorePrompt = restore;
    } else {
      this.beginLiveMode();
    }
    this.renderLoop();
  }

  stop() {
    clearInterval(this.statusTimer);
    this.stopPreview();
    this.engine.stop();
    saveLastSession({
      state: this.engine.getState(),
      seeds: this.engine.seeds,
      loopName: this.currentLoopName,
    });
    if (process.stdin.isTTY) {
      process.stdin.setRawMode(false);
    }
    process.stdin.removeAllListeners('keypress');
    process.exit(0);
  }

  setupInput() {
    readline.emitKeypressEvents(process.stdin);
    if (process.stdin.isTTY) {
      process.stdin.setRawMode(true);
    }
    process.stdin.on('keypress', (str, key) => {
      if (!key) {
        return;
      }
      if (key.ctrl && key.name === 'c') {
        this.stop();
        return;
      }
      this.handleKey(key, str);
    });
  }

  bindEngineEvents() {
    this.engine.on('state', (state) => {
      this.registerStateChange(state);
      this.queueRender();
    });
    this.engine.on('step', (payload) => {
      if (payload?.levels) {
        this.recordLevels(payload.levels);
      }
      this.queueRender();
    });
    this.engine.on('pattern', () => this.queueRender());
    this.engine.on('loopGenerated', () => this.queueRender());
    this.engine.on('harmony', (status) => {
      this.harmonyStatus = status;
      this.queueRender();
    });
  }

  registerStateChange(state) {
    const tracked = ['genre', 'key', 'scale', 'timeSignature', 'tempo', 'loopLength', 'swing', 'harmonyMode'];
    tracked.forEach((key) => {
      if (this.displayState[key] !== state[key]) {
        this.paramHighlights[key] = Date.now();
      }
    });
    this.displayState = state;
  }

  recordLevels(levels) {
    this.lastLevels = levels;
    Object.keys(this.flowHistory).forEach((channel) => {
      const history = this.flowHistory[channel];
      history.push(clamp(levels[channel] ?? 0, 0, 1));
      if (history.length > this.maxFlowSamples) {
        history.shift();
      }
    });
  }

  queueRender() {
    this.needsRender = true;
  }

  renderLoop() {
    setInterval(() => {
      if (!this.needsRender) {
        return;
      }
      this.needsRender = false;
      this.render();
    }, 80);
  }

  beginLiveMode() {
    if (!this.engineStarted) {
      this.engine.start();
      this.engineStarted = true;
    }
    if (this.mode !== 'live') {
      this.mode = 'live';
      this.queueRender();
    }
  }

  detectVariant(width, height) {
    if (width >= 120 && height >= 38) {
      return 'large';
    }
    if (width >= 100 && height >= 30) {
      return 'medium';
    }
    return 'small';
  }

  render() {
    const status = this.engine.getStatus();
    const width = Math.max(80, Math.min(process.stdout.columns || 100, 160));
    const height = Math.max(24, (process.stdout.rows || 30));
    const variant = this.detectVariant(width, height);

    const mainLines = this.renderMainScreen(status, width, height, variant);
    const overlayLines = this.renderOverlay(status, width, height, variant);
    const lines = overlayLines || mainLines;
    const output = lines.slice(0, height).join('\n');
    process.stdout.write('\u001b[2J\u001b[0f');
    process.stdout.write(output);
  }

  renderMainScreen(status, width, height, variant) {
    const lines = [];
    const isBufferMode = this.mode === 'buffer' || this.mode === 'buffer-preview';
    const isHarmonyMode = this.mode === 'harmony';
    const headerTitle = this.drawBorder('top', 'CHIPTUNE GENERATOR', width);
    const sessionText = isBufferMode
      ? '⏯️ Buffer Playback Mode ⏯️'
      : isHarmonyMode
        ? '🎼 Harmony Building Mode 🎼'
        : '🎵 Live Session Active 🎵';
    const sectionTitle = colorize(palette.subtitle, centerText(sessionText, width - 2));

    lines.push(headerTitle);
    lines.push(this.wrapRow(sectionTitle, width));
    lines.push(this.drawBorder('section', 'PARAMETERS', width));

    const parameterRows = this.renderParameterRows(status, width, variant);
    parameterRows.forEach((row) => lines.push(this.wrapRow(row, width)));

    lines.push(this.drawBorder('section', isBufferMode ? 'BUFFER OVERVIEW' : 'MUSIC FLOW', width));

    const flowRows = isBufferMode
      ? this.renderBufferRows(status, width, variant)
      : isHarmonyMode
        ? this.renderHarmonyRows(status, width, variant)
        : this.renderFlowRows(status, width, variant);
    flowRows.forEach((row) => lines.push(this.wrapRow(row, width)));

    lines.push(this.drawBorder('section', 'STATUS', width));
    const statusRows = this.renderStatusRows(status, width, variant);
    statusRows.forEach((row) => lines.push(this.wrapRow(row, width)));

    lines.push(this.drawBorder('section', 'CONTROLS', width));
    const controlRows = this.renderControlRows(width, variant);
    controlRows.forEach((row) => lines.push(this.wrapRow(row, width)));

    lines.push(this.drawBorder('bottom', '', width));

    while (lines.length < height) {
      lines.push(' '.repeat(width));
    }

    return lines;
  }

  drawBorder(type, title, width) {
    const innerWidth = width - 2;
    const leftChar = type === 'top' ? '┌' : type === 'bottom' ? '└' : '├';
    const rightChar = type === 'top' ? '┐' : type === 'bottom' ? '┘' : '┤';
    if (!title) {
      const line = colorize(palette.border, '─'.repeat(innerWidth));
      return `${colorize(palette.border, leftChar)}${line}${colorize(palette.border, rightChar)}`;
    }
    const accent = colorize(palette.title, ` ${title} `);
    const accentLength = visibleLength(accent);
    const fillerLength = Math.max(0, innerWidth - accentLength);
    const leftFill = Math.floor(fillerLength / 2);
    const rightFill = fillerLength - leftFill;
    const leftSegment = colorize(palette.border, '─'.repeat(leftFill));
    const rightSegment = colorize(palette.border, '─'.repeat(rightFill));
    return `${colorize(palette.border, leftChar)}${leftSegment}${accent}${rightSegment}${colorize(palette.border, rightChar)}`;
  }

  wrapRow(content, width) {
    const innerWidth = width - 2;
    const padded = padAnsi(content, innerWidth);
    return `${colorize(palette.border, '│')}${padded}${colorize(palette.border, '│')}`;
  }

  renderParameterRows(status, width, variant) {
    const state = status.state;
    const row1 = [
      this.formatParam('Genre', state.genre, 'genre'),
      this.formatParam('Key', `${state.key} ${state.scale}`, 'key'),
      this.formatParam('Scale', state.scale, 'scale'),
      this.formatParam('Time', state.timeSignature, 'timeSignature'),
    ];
    const row2 = [
      this.formatParam('Tempo', `${state.tempo} BPM`, 'tempo'),
      this.formatParam('Loop', `${state.loopLength} bars`, 'loopLength'),
      this.formatParam('Swing', state.swing ? 'ON' : 'OFF', 'swing'),
      this.formatParam('Harmony', this.mode === 'harmony' || state.harmonyMode === 'builder'
        ? 'H MODE'
        : state.harmonyMode === 'drone'
          ? 'DRONE'
          : 'PROG', 'harmonyMode'),
    ];
    const innerWidth = width - 2;
    const segmentCount = row1.length;
    const segmentWidth = Math.floor(innerWidth / segmentCount);
    const renderRow = (parts) => parts
      .map((part, index) => padAnsi(part, index === segmentCount - 1 ? innerWidth - segmentWidth * (segmentCount - 1) : segmentWidth))
      .join('');
    return [renderRow(row1), renderRow(row2)];
  }

  formatParam(label, value, key) {
    const labelText = colorize(palette.paramLabel, `${label}:`);
    let valueColor = palette.paramValue;
    if (key && this.paramHighlights[key]) {
      const elapsed = Date.now() - this.paramHighlights[key];
      if (elapsed < 600) {
        valueColor = palette.paramChanged;
      } else if (elapsed > 1500) {
        delete this.paramHighlights[key];
      }
    }
    const valueText = colorize(valueColor, ` ${value}`);
    return `${labelText}${valueText}`;
  }

  renderFlowRows(status, width, variant) {
    const innerWidth = width - 2;
    const labelWidth = 6;
    const flowWidth = Math.max(10, innerWidth - labelWidth);
    const baseGradient = gradient(genreGradient(palette.flowGradient, status.state.genre), flowWidth);
    return Object.keys(CHANNEL_NAMES).map((channel) => {
      const label = colorize(palette.subtitle, padText(`${CHANNEL_NAMES[channel]} `, labelWidth));
      const flowLine = this.buildFlowLine(channel, flowWidth, baseGradient);
      return `${label}${flowLine}`;
    });
  }

  renderHarmonyRows(status, width, variant) {
    const harmony = this.harmonyStatus;
    const innerWidth = width - 2;
    const labelWidth = 8;
    const arrowWidth = 2;
    const patternWidth = Math.max(10, innerWidth - labelWidth - arrowWidth);
    const baseGradient = gradient(genreGradient(palette.flowGradient, status.state.genre), patternWidth);
    return HARMONY_CHANNEL_ORDER.map((channelId) => {
      const channelLabel = padText(`${CHANNEL_NAMES[channelId]} `, labelWidth);
      const channelInfo = harmony?.channels?.find((channel) => channel.id === channelId) || { steps: [], type: channelId === 'noise' ? 'noise' : 'tone', muted: false };
      const isSelected = Boolean(harmony?.isActive && harmony.selectedChannel === channelId);
      const isMuted = Boolean(channelInfo.muted);
      const pattern = this.buildHarmonyPattern(channelInfo, patternWidth, baseGradient, harmony?.scale || status.state.scale, isSelected, isMuted);
      const labelColor = isSelected ? palette.paramActive : isMuted ? palette.inactive : palette.subtitle;
      const arrow = isSelected ? colorize('#ff6b9d', isMuted ? ' M' : ' ←') : isMuted ? colorize(palette.inactive, ' M') : '  ';
      return `${colorize(labelColor, channelLabel)}${pattern}${arrow}`;
    });
  }

  buildHarmonyPattern(channelInfo, width, grad, scale, highlight, muted = false) {
    const steps = channelInfo.steps || [];
    if (!steps.length) {
      return ' '.repeat(width);
    }
    const total = steps.length;
    const chars = [];
    for (let index = 0; index < width; index += 1) {
      const stepIndex = Math.min(total - 1, Math.floor((index / Math.max(1, width - 1)) * (total - 1)));
      const step = steps[stepIndex];
      let char;
      if (channelInfo.type === 'noise') {
        if (!step || !step.active || step.amplitude < 0.1) {
          char = ' ';
        } else if (step.amplitude > 0.65) {
          char = '▓';
        } else if (step.amplitude > 0.45) {
          char = '▒';
        } else {
          char = '░';
        }
      } else {
        if (!step || step.rest || step.midi == null) {
          char = ' ';
        } else {
          const interval = step?.interval ?? 0;
          const role = classifyHarmonyInterval(interval, scale || 'major');
          char = HARMONY_SYMBOLS[role] || HARMONY_SYMBOLS.other;
        }
      }
      const baseColor = highlight ? blend(grad[index], palette.paramActive, 0.4) : grad[index];
      const color = muted ? blend(baseColor, palette.inactive, 0.55) : baseColor;
      chars.push(colorize(color, char));
    }
    return chars.join('');
  }

  buildFlowLine(channel, width, grad) {
    const history = this.flowHistory[channel];
    const values = history.slice(Math.max(0, history.length - width));
    const paddedValues = values.length < width
      ? new Array(width - values.length).fill(0).concat(values)
      : values;
    const gradientColors = grad;
    const chars = paddedValues.map((value, index) => {
      const char = FLOW_CHARSETS[channel](value);
      const color = blend(gradientColors[index], '#ffffff', value * 0.25);
      return colorize(color, char);
    });
    return chars.join('');
  }

  renderBufferRows(status, width, variant) {
    const innerWidth = width - 2;
    const loops = status.loopHistory;
    const visibleCount = Math.min(variant === 'large' ? 10 : variant === 'medium' ? 8 : 6, loops.length || 1);
    const lines = [];
    if (loops.length === 0) {
      const message = colorize(palette.muted, centerText('No loops captured yet. Return to live mode to generate music.', innerWidth));
      lines.push(message);
      while (lines.length < 4) {
        lines.push(' '.repeat(innerWidth));
      }
      return lines;
    }
    for (let i = 0; i < visibleCount; i += 1) {
      const loop = loops[i];
      const isSelected = i === this.bufferSelection;
      const pointer = isSelected ? colorize(palette.paramActive, '➤ ') : '  ';
      const info = `${loop.state.genre.padEnd(6)} | ${loop.state.key} ${loop.state.scale} | ${String(loop.state.tempo).padStart(3)} BPM | ${loop.duration.toFixed(2)}s`;
      const coloredInfo = isSelected ? colorize(palette.paramValue, info) : colorize(palette.text, info);
      lines.push(padAnsi(`${pointer}${coloredInfo}`, innerWidth));
    }
    while (lines.length < 4) {
      lines.push(' '.repeat(innerWidth));
    }
    return lines;
  }

  renderStatusRows(status, width, variant) {
    const innerWidth = width - 2;
    const bufferDuration = this.bufferLength(status.loopHistory);
    const timestamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15);
    const session = colorize(palette.muted, `Session: ${timestamp}`);
    const buffer = colorize(palette.recording, `Buffer: ${bufferDuration}`);
    const message = this.bufferMessage ? colorize(palette.paramChanged, this.bufferMessage) : '';
    const firstLine = padAnsi(`${buffer}    ${session}`, innerWidth);
    const secondLine = padAnsi(message, innerWidth);
    const harmonyInfo = this.mode === 'harmony' && this.harmonyStatus?.isActive
      ? (() => {
        const selected = CHANNEL_NAMES[this.harmonyStatus.selectedChannel] || this.harmonyStatus.selectedChannel || 'Ch1';
        const notes = this.harmonyStatus.totalNotesAdded || 0;
        const complexity = this.harmonyStatus.complexity || 'low';
        const channelInfo = this.harmonyStatus.channels?.find((channel) => channel.id === this.harmonyStatus.selectedChannel);
        const muted = channelInfo ? channelInfo.muted : false;
        const statusText = muted ? 'MUTED' : `${complexity.toUpperCase()}`;
        return colorize(palette.paramValue, `Harmony: ${selected} • Notes ${notes} • ${statusText}`);
      })()
      : '';
    const lines = [firstLine, secondLine];
    if (harmonyInfo) {
      lines.push(padAnsi(harmonyInfo, innerWidth));
    }
    return lines;
  }

  renderControlRows(width, variant) {
    const innerWidth = width - 2;
    const layout = this.mode === 'harmony' ? HARMONY_CONTROL_LAYOUT : CONTROL_LAYOUT;
    const rows = layout.map((row) => {
      const segments = row.map((item) => this.renderControl(item.key, item.label));
      const joined = segments.join('  ');
      return padAnsi(joined, innerWidth, 'center');
    });
    return rows;
  }

  renderControl(key, label) {
    const open = colorize(palette.keyBracket, '[');
    const close = colorize(palette.keyBracket, ']');
    const keyText = colorize(palette.keyHighlight, key);
    const labelText = colorize(palette.keyDesc, ` ${label}`);
    return `${open}${keyText}${close}${labelText}`;
  }

  renderOverlay(status, width, height, variant) {
    if (['save', 'load', 'restore'].includes(this.mode)) {
      const titleMap = {
        save: 'Save Current Loop',
        load: 'Load Saved Loop',
        restore: 'Restore Previous Session',
      };
      const body = this.mode === 'save'
        ? this.renderSaveOverlay(width, variant)
        : this.mode === 'load'
          ? this.renderLoadOverlay(width, variant)
          : this.renderRestoreOverlay(width, variant);
      return this.renderPanel(titleMap[this.mode], body, width, height);
    }
    if (this.mode === 'buffer-preview') {
      const body = [colorize(palette.text, 'Previewing loop. [Space] stop, [Enter] load, [Esc] cancel')];
      return this.renderPanel('Previewing Loop', body, width, height);
    }
    return null;
  }

  renderPanel(title, contentLines, width, height) {
    const panelWidth = Math.min(width - 8, Math.max(60, Math.floor(width * 0.75)));
    const innerWidth = panelWidth - 2;
    const leftPad = Math.floor((width - panelWidth) / 2);
    const panel = [];

    const titleContent = colorize(palette.title, ` ${title} `);
    const titleLength = visibleLength(titleContent);
    const fillerLength = Math.max(0, innerWidth - titleLength);
    const leftFill = Math.floor(fillerLength / 2);
    const rightFill = fillerLength - leftFill;
    const header = `${colorize(palette.border, '┌')}${colorize(palette.border, '─'.repeat(leftFill))}${titleContent}${colorize(palette.border, '─'.repeat(rightFill))}${colorize(palette.border, '┐')}`;
    panel.push(header);

    contentLines.forEach((line) => {
      const content = padAnsi(line, innerWidth);
      panel.push(`${colorize(palette.border, '│')}${content}${colorize(palette.border, '│')}`);
    });

    panel.push(`${colorize(palette.border, '└')}${colorize(palette.border, '─'.repeat(innerWidth))}${colorize(palette.border, '┘')}`);

    const lines = new Array(height).fill(' '.repeat(width));
    const startRow = Math.floor((height - panel.length) / 2);
    for (let i = 0; i < panel.length; i += 1) {
      const raw = panel[i];
      const paddedLine = `${' '.repeat(leftPad)}${raw}${' '.repeat(Math.max(0, width - leftPad - panelWidth))}`;
      lines[startRow + i] = paddedLine;
    }
    return lines;
  }

  renderSaveOverlay(width, variant) {
    const defaultName = this.saveDialog?.name || '';
    const state = this.engine.getState();
    const lines = [
      colorize(palette.text, `Genre: ${state.genre} | Key: ${state.key} ${state.scale} | Tempo: ${state.tempo} BPM`),
      colorize(palette.text, `Loop: ${state.loopLength} bars | Swing: ${state.swing ? 'ON' : 'OFF'}`),
      '',
      colorize(palette.paramLabel, 'Loop Name:'),
      colorize(palette.paramValue, `[${defaultName || ' '} ]`),
      '',
      colorize(palette.muted, '[Enter] Save   [Esc] Cancel'),
    ];
    return lines;
  }

  renderLoadOverlay(width, variant) {
    const lines = [];
    if (!this.loopList.length) {
      lines.push(colorize(palette.muted, 'No saved loops found.'));
      lines.push(colorize(palette.muted, 'Press [Esc] to return.'));
      return lines;
    }
    this.loopList.forEach((loop, index) => {
      const pointer = index === this.loadDialog.index ? colorize(palette.paramActive, '➤ ') : '  ';
      const name = loop.name || loop.file;
      const info = `${loop.state?.genre || ''} | ${loop.state?.tempo || ''} BPM`;
      const line = `${pointer}${colorize(palette.text, name)} ${colorize(palette.muted, `(${info})`)}`;
      lines.push(line);
    });
    lines.push('');
    if (this.loadDialog.confirmDelete) {
      lines.push(colorize(palette.warning, 'Delete selected loop? [Y]es / [N]o'));
    } else if (this.loadDialog.rename) {
      lines.push(colorize(palette.paramLabel, 'Rename to:'));
      lines.push(colorize(palette.paramValue, this.loadDialog.rename.name || ' '));
      lines.push(colorize(palette.muted, '[Enter] Confirm   [Esc] Cancel'));
    } else {
      lines.push(colorize(palette.muted, '[Enter] Load   [D] Delete   [N] Rename   [Esc] Cancel'));
    }
    return lines;
  }

  renderRestoreOverlay(width, variant) {
    const info = this.restorePrompt?.state || {};
    const lines = [
      colorize(palette.text, `Genre: ${info.genre || 'unknown'} | Key: ${info.key || 'C'} ${info.scale || 'major'}`),
      colorize(palette.text, `Tempo: ${info.tempo || 120} BPM | Loop: ${info.loopLength || 8} bars`),
      colorize(palette.text, `Last Loop: ${this.restorePrompt?.loopName || 'last_session'}`),
      '',
      colorize(palette.muted, 'Restore last session? [Y]es / [N]o'),
    ];
    return lines;
  }

  handleKey(key, str) {
    switch (this.mode) {
      case 'save':
        this.handleSaveInput(key, str);
        return;
      case 'load':
        this.handleLoadInput(key, str);
        return;
      case 'buffer-preview':
        this.handlePreviewInput(key);
        return;
      case 'buffer':
        this.handleBufferInput(key);
        return;
      case 'restore':
        this.handleRestoreInput(key);
        return;
      case 'harmony':
        this.handleHarmonyInput(key);
        return;
      default:
        break;
    }
    this.handleLiveInput(key);
  }

  handleLiveInput(key) {
    const state = this.engine.getState();
    if (key.ctrl) {
      if (key.name === 's') {
        this.openSaveDialog();
      } else if (key.name === 'l') {
        this.openLoadDialog();
      }
      return;
    }
    switch (key.name) {
      case 't':
        this.adjustTempo(key.shift ? -1 : 1);
        break;
      case 'g':
        this.engine.setState({ genre: this.cycle(GENRES, state.genre, key.shift) });
        break;
      case 'k':
        this.engine.setState({ key: this.cycle(KEYS, state.key, key.shift) });
        break;
      case 's':
        this.engine.setState({ scale: this.cycle(SCALES, state.scale, key.shift) });
        break;
      case 'l':
        this.engine.setState({ loopLength: parseInt(this.cycle(LOOP_LENGTHS, state.loopLength, key.shift), 10) });
        break;
      case 'w':
        this.engine.setState({ swing: !state.swing });
        break;
      case 'h':
        this.enterHarmonyMode();
        break;
      case '3':
        this.engine.setState({ timeSignature: '3/4' });
        break;
      case '4':
        this.engine.setState({ timeSignature: '4/4' });
        break;
      case 'b':
        this.openBufferMode();
        break;
      case 'q':
        this.stop();
        break;
      default:
        break;
    }
  }

  handleHarmonyInput(key) {
    if (key.ctrl) {
      if (key.name === 's') {
        this.openSaveDialog();
      } else if (key.name === 'l') {
        this.openLoadDialog();
      }
      return;
    }
    const state = this.engine.getState();
    const name = key.name || '';
    const sequence = key.sequence || '';
    const target = (name || sequence || '').toLowerCase();
    const isPrevChannel = target === '[' || target === 'left bracket' || sequence === '[' || sequence === '{' || target === 'oem_4';
    const isNextChannel = target === ']' || target === 'right bracket' || sequence === ']' || sequence === '}' || target === 'oem_6';
    switch (target) {
      case 'p':
        this.addHarmonyNote();
        break;
      case '[':
        this.selectHarmonyChannel('prev');
        break;
      case ']':
        this.selectHarmonyChannel('next');
        break;
      case 'm':
        this.toggleHarmonyMute();
        break;
      case 'h':
        this.exitHarmonyMode();
        break;
      case 't':
        this.adjustTempo(key.shift ? -1 : 1);
        break;
      case 'g':
        this.engine.setState({ genre: this.cycle(GENRES, state.genre, key.shift) });
        break;
      case 'k':
        this.engine.setState({ key: this.cycle(KEYS, state.key, key.shift) });
        break;
      case 's':
        this.engine.setState({ scale: this.cycle(SCALES, state.scale, key.shift) });
        break;
      case 'l':
        this.engine.setState({ loopLength: parseInt(this.cycle(LOOP_LENGTHS, state.loopLength, key.shift), 10) });
        break;
      case 'w':
        this.engine.setState({ swing: !state.swing });
        break;
      case '3':
        this.engine.setState({ timeSignature: '3/4' });
        break;
      case '4':
        this.engine.setState({ timeSignature: '4/4' });
        break;
      case 'b':
        this.openBufferMode();
        break;
      case 'q':
        this.stop();
        break;
      default:
        if (isPrevChannel) {
          this.selectHarmonyChannel('prev');
        } else if (isNextChannel) {
          this.selectHarmonyChannel('next');
        }
        break;
    }
  }

  enterHarmonyMode() {
    if (this.engine.isHarmonyModeActive()) {
      this.mode = 'harmony';
      this.queueRender();
      return;
    }
    const status = this.engine.enterHarmonyMode();
    this.harmonyStatus = status;
    this.mode = 'harmony';
    this.queueRender();
  }

  exitHarmonyMode() {
    this.engine.exitHarmonyMode();
    this.harmonyStatus = this.engine.getHarmonyStatus();
    this.mode = 'live';
    this.queueRender();
  }

  addHarmonyNote() {
    const status = this.engine.addHarmonyNote();
    if (status) {
      this.harmonyStatus = status;
    }
    this.queueRender();
  }

  selectHarmonyChannel(direction) {
    const status = this.engine.selectHarmonyChannel(direction === 'prev' ? 'prev' : 'next');
    if (status) {
      this.harmonyStatus = status;
    }
    this.queueRender();
  }

  toggleHarmonyMute() {
    const status = this.engine.toggleHarmonyMute();
    if (status) {
      this.harmonyStatus = status;
    }
    this.queueRender();
  }

  openBufferMode() {
    this.returnMode = this.mode;
    this.mode = 'buffer';
    this.bufferSelection = 0;
    this.queueRender();
  }

  cycle(list, current, backwards = false) {
    const index = list.indexOf(current);
    if (index === -1) {
      return list[0];
    }
    const delta = backwards ? -1 : 1;
    return list[(index + delta + list.length) % list.length];
  }

  normalizeState(state) {
    if (!state) {
      return { harmonyMode: 'progression' };
    }
    if (state.harmonyMode) {
      return state;
    }
    return { ...state, harmonyMode: 'progression' };
  }

  handleBufferInput(key) {
    const loops = this.engine.getStatus().loopHistory;
    if (key.name === 'escape' || key.name === 'q') {
      const harmonyStatus = this.engine.getHarmonyStatus();
      this.harmonyStatus = harmonyStatus;
      this.mode = harmonyStatus.isActive && this.returnMode === 'harmony' ? 'harmony' : 'live';
      this.returnMode = 'live';
      this.queueRender();
      return;
    }
    if (key.name === 'up') {
      this.bufferSelection = Math.max(0, this.bufferSelection - 1);
      this.queueRender();
    } else if (key.name === 'down') {
      this.bufferSelection = Math.min(Math.max(loops.length - 1, 0), this.bufferSelection + 1);
      this.queueRender();
    } else if (key.name === 'return') {
      const selected = loops[this.bufferSelection];
      if (selected) {
        const nextState = this.normalizeState(selected.state);
        this.engine.setState(nextState, { seeds: selected.seeds, force: true });
        this.bufferMessage = `Loaded loop from buffer (${selected.state.genre})`;
        this.currentLoopName = `${selected.state.genre}_${Math.round(selected.duration)}s`;
        const harmonyStatus = this.engine.getHarmonyStatus();
        this.harmonyStatus = harmonyStatus;
        this.mode = harmonyStatus.isActive && this.returnMode === 'harmony' ? 'harmony' : 'live';
        this.returnMode = 'live';
        this.queueRender();
      }
    } else if (key.name === 'p') {
      this.previewLoop(loops[this.bufferSelection]);
    } else if (key.name === 'd') {
      if (loops.length > this.bufferSelection) {
        loops.splice(this.bufferSelection, 1);
        this.bufferMessage = 'Deleted loop from buffer history.';
        this.queueRender();
      }
    } else if (key.name === 'x') {
      const selected = loops[this.bufferSelection];
      if (selected) {
        try {
          const themeName = `${selected.state.genre}_${Date.now()}`;
          this.engine.exportTheme(selected.id, themeName);
          this.bufferMessage = `Exported theme ${themeName}`;
        } catch (err) {
          this.bufferMessage = `Export failed: ${err.message}`;
        }
        this.queueRender();
      }
    }
  }

  previewLoop(loop) {
    if (!loop) {
      return;
    }
    if (!Speaker) {
      const file = path.join(require('os').tmpdir(), `loop-preview-${Date.now()}.pcm`);
      const buffer = Buffer.alloc(loop.samples.length * 2);
      loop.samples.forEach((sample, index) => {
        buffer.writeInt16LE(sample, index * 2);
      });
      fs.writeFileSync(file, buffer);
      this.bufferMessage = `Speaker module missing. Raw PCM preview saved to ${file}`;
      this.queueRender();
      return;
    }
    this.stopPreview();
    const repeat = 3;
    const buffer = Buffer.alloc(loop.samples.length * repeat * 2);
    for (let r = 0; r < repeat; r += 1) {
      loop.samples.forEach((sample, index) => {
        buffer.writeInt16LE(sample, (r * loop.samples.length + index) * 2);
      });
    }
    const previewSpeaker = new Speaker({ channels: 1, bitDepth: 16, sampleRate: loop.sampleRate });
    previewSpeaker.on('close', () => {
      if (this.previewing) {
        this.stopPreview('Preview finished.');
        this.mode = 'buffer';
        this.queueRender();
      }
    });
    previewSpeaker.end(buffer);
    this.previewState = { speaker: previewSpeaker, loop };
    this.previewing = true;
    this.mode = 'buffer-preview';
    this.bufferMessage = `Previewing ${loop.state.genre} loop (${(loop.duration * repeat).toFixed(2)}s)`;
    this.previewTimeout = setTimeout(() => {
      this.stopPreview('Preview finished.');
      this.mode = 'buffer';
      this.queueRender();
    }, Math.max(1, Math.floor(loop.duration * repeat * 1000)));
    this.queueRender();
  }

  handleSaveInput(key, str) {
    if (!this.saveDialog) {
      this.saveDialog = { name: '' };
    }
    if (key.name === 'return') {
      const snapshot = this.engine.currentLoopSnapshot(this.saveDialog.name);
      const saved = saveLoop(snapshot);
      this.bufferMessage = `Loop saved as ${saved.name}`;
      this.currentLoopName = snapshot.name || snapshot.generatedName;
      this.mode = 'live';
      this.saveDialog = null;
      this.loopList = listLoops();
      this.queueRender();
      return;
    }
    if (key.name === 'escape') {
      this.mode = 'live';
      this.saveDialog = null;
      this.queueRender();
      return;
    }
    if (key.name === 'backspace') {
      this.saveDialog.name = this.saveDialog.name.slice(0, -1);
      this.queueRender();
      return;
    }
    if (str && str.length === 1) {
      this.saveDialog.name += str;
      this.queueRender();
    }
  }

  openSaveDialog() {
    this.mode = 'save';
    const defaultName = this.currentLoopName && this.currentLoopName !== 'live' ? this.currentLoopName : '';
    this.saveDialog = { name: defaultName };
    this.queueRender();
  }

  openLoadDialog() {
    this.mode = 'load';
    this.loopList = listLoops();
    this.loadDialog = { index: 0, rename: null, confirmDelete: false };
    this.queueRender();
  }

  handleLoadInput(key, str) {
    if (this.loadDialog.confirmDelete) {
      if (key.name === 'y' || key.name === 'return') {
        const selected = this.loopList[this.loadDialog.index];
        const loopName = selected ? (selected.name || selected.file) : '';
        if (selected) {
          deleteLoop(selected.file);
          this.loopList = listLoops();
          this.loadDialog.index = Math.max(0, Math.min(this.loadDialog.index, this.loopList.length - 1));
          this.bufferMessage = `Deleted ${loopName}`;
        }
        this.loadDialog.confirmDelete = false;
        this.queueRender();
      } else if (key.name === 'n' || key.name === 'escape') {
        this.loadDialog.confirmDelete = false;
        this.queueRender();
      }
      return;
    }

    if (this.loadDialog.rename) {
      if (key.name === 'return') {
        const selected = this.loopList[this.loadDialog.index];
        if (selected) {
          const newName = this.loadDialog.rename.name.trim();
          if (newName) {
            const renamed = renameLoop(selected.file, newName);
            this.bufferMessage = `Renamed to ${renamed.name}`;
            this.loopList = listLoops();
          }
        }
        this.loadDialog.rename = null;
        this.queueRender();
        return;
      }
      if (key.name === 'escape') {
        this.loadDialog.rename = null;
        this.queueRender();
        return;
      }
      if (key.name === 'backspace') {
        this.loadDialog.rename.name = this.loadDialog.rename.name.slice(0, -1);
        this.queueRender();
        return;
      }
      if (str && str.length === 1) {
        this.loadDialog.rename.name += str;
        this.queueRender();
      }
      return;
    }

    if (key.name === 'escape') {
      this.mode = 'live';
      this.queueRender();
      return;
    }
    if (key.name === 'up') {
      this.loadDialog.index = Math.max(0, this.loadDialog.index - 1);
      this.queueRender();
    } else if (key.name === 'down') {
      this.loadDialog.index = Math.min(Math.max(this.loopList.length - 1, 0), this.loadDialog.index + 1);
      this.queueRender();
    } else if (key.name === 'return') {
      const selected = this.loopList[this.loadDialog.index];
      if (selected) {
        const nextState = this.normalizeState(selected.state);
        this.engine.setState(nextState, { immediate: true, seeds: selected.seeds, force: true });
        this.mode = 'live';
        this.currentLoopName = selected.name || selected.file;
        this.bufferMessage = `Loaded loop ${this.currentLoopName}`;
        this.queueRender();
      }
    } else if (key.name === 'd') {
      if (this.loopList[this.loadDialog.index]) {
        this.loadDialog.confirmDelete = true;
        this.queueRender();
      }
    } else if (key.name === 'n') {
      const selected = this.loopList[this.loadDialog.index];
      if (selected) {
        this.loadDialog.rename = { name: selected.name || '' };
        this.queueRender();
      }
    }
  }

  handleRestoreInput(key) {
    if (!this.restorePrompt) {
      this.beginLiveMode();
      return;
    }
    if (key.name === 'y' || key.name === 'return') {
      const nextState = this.normalizeState(this.restorePrompt.state);
      this.engine.setState(nextState, {
        immediate: true,
        seeds: this.restorePrompt.seeds,
        force: true,
      });
      this.currentLoopName = this.restorePrompt.loopName || this.restorePrompt.state?.loadedLoop || 'last_session';
      this.restorePrompt = null;
      this.beginLiveMode();
    } else if (key.name === 'n' || key.name === 'escape') {
      this.restorePrompt = null;
      this.beginLiveMode();
    }
  }

  stopPreview(message) {
    if (this.previewState?.speaker) {
      try {
        this.previewState.speaker.end();
        if (this.previewState.speaker.close) {
          this.previewState.speaker.close();
        }
      } catch (err) {
        // ignore speaker shutdown errors
      }
    }
    if (this.previewTimeout) {
      clearTimeout(this.previewTimeout);
      this.previewTimeout = null;
    }
    this.previewState = null;
    this.previewing = false;
    if (message) {
      this.bufferMessage = message;
    }
  }

  handlePreviewInput(key) {
    if (!this.previewState) {
      this.mode = 'buffer';
      this.queueRender();
      return;
    }
    const loop = this.previewState.loop;
    if (key.name === 'space' || key.name === 'escape') {
      this.stopPreview('Preview stopped.');
      this.mode = 'buffer';
      this.queueRender();
    } else if (key.name === 'return') {
      this.stopPreview();
      if (loop) {
        const nextState = this.normalizeState(loop.state);
        this.engine.setState(nextState, { seeds: loop.seeds, force: true });
        this.currentLoopName = `${loop.state.genre}_${Math.round(loop.duration)}s`;
        this.bufferMessage = `Loaded loop from preview (${loop.state.genre})`;
        this.mode = 'live';
        this.queueRender();
      }
    }
  }

  bufferLength(loopHistory) {
    if (!loopHistory || loopHistory.length === 0) {
      return '0s';
    }
    const duration = loopHistory.reduce((sum, loop) => sum + loop.duration, 0);
    const minutes = Math.floor(duration / 60);
    const seconds = Math.floor(duration % 60);
    return `${minutes}m:${seconds.toString().padStart(2, '0')}s`;
  }

  adjustTempo(direction) {
    const current = this.engine.getState().tempo;
    const index = TEMPO_STEPS.indexOf(current);
    if (index === -1) {
      this.engine.setState({ tempo: TEMPO_STEPS[0] });
      return;
    }
    const next = TEMPO_STEPS[(index + direction + TEMPO_STEPS.length) % TEMPO_STEPS.length];
    this.engine.setState({ tempo: next });
  }
}

module.exports = { AppInterface };
