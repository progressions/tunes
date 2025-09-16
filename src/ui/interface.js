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

const TEMPO_STEPS = [60, 72, 84, 96, 108, 120, 132, 144];
const KEYS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const LOOP_LENGTHS = [4, 8, 16];
const SCALES = ['major', 'minor', 'blues'];
const GENRES = ['soft', 'rock', 'bossa'];

function cycle(list, current, direction) {
  const index = list.indexOf(current);
  const nextIndex = (index + direction + list.length) % list.length;
  return list[nextIndex];
}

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
    this.engine.on('state', () => this.queueRender());
    this.engine.on('step', () => this.queueRender());
    this.engine.on('pattern', () => this.queueRender());
    this.engine.on('loopGenerated', () => this.queueRender());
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
    }, 100);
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

  render() {
    const state = this.engine.getStatus();
    const now = Date.now();
    if (now - this.lastRender < 50 && !this.needsRender) {
      return;
    }
    this.lastRender = now;
    process.stdout.write('\u001b[2J\u001b[0f');
    if (this.mode === 'live') {
      this.renderLive(state);
    } else if (this.mode === 'buffer' || this.mode === 'buffer-preview') {
      this.renderBuffer(state);
    } else if (this.mode === 'save') {
      this.renderSaveDialog(state);
    } else if (this.mode === 'load') {
      this.renderLoadDialog(state);
    } else if (this.mode === 'restore') {
      this.renderRestorePrompt();
    }
  }

  renderLive(status) {
    const { state, loopHistory } = status;
    const header = `┌─ LIVE GENERATION MODE ─ [Buffer: ${this.bufferLength(loopHistory)}] ─ [B] Buffer Mode ─┐`;
    const line1 = `│ Genre: ${state.genre} | Key: ${state.key} ${state.scale} | ${state.timeSignature}`.padEnd(78, ' ') + '│';
    const currentLoop = this.currentLoopName || 'live';
    const line2 = `│ Tempo: ${state.tempo} BPM | Loop: ${state.loopLength} bars | Swing: ${state.swing ? 'ON' : 'OFF'} | Current: ${currentLoop}`.padEnd(78, ' ') + '│';
    const line3 = '│ [Ctrl+S] Save Loop [Ctrl+L] Load Loop [Q] Quit'.padEnd(78, ' ') + '│';
    process.stdout.write(`${header}\n${line1}\n${line2}\n${line3}\n`);
    process.stdout.write('├────────────────────────────────────────────────────────────────────────────┤\n');
    process.stdout.write('│ Recent Captured Loops                                                      │\n');
    const lines = loopHistory.slice(0, 6);
    let rowsPrinted = 0;
    if (lines.length === 0) {
      process.stdout.write('│  No loops captured yet. Press [B] after generating to review.            │\n');
      rowsPrinted += 1;
    }
    lines.forEach((loop, index) => {
      const activeMarker = index === this.bufferSelection && this.mode === 'buffer' ? '>' : ' ';
      const name = loop.state?.genre || 'loop';
      const display = `${name} ${loop.duration.toFixed(1)}s ${loop.state?.tempo || ''} BPM`;
      process.stdout.write(`│  ${activeMarker} ${display.padEnd(68)}│\n`);
      rowsPrinted += 1;
    });
    for (let i = rowsPrinted; i < 6; i += 1) {
      process.stdout.write('│                                                                          │\n');
    }
    process.stdout.write('└────────────────────────────────────────────────────────────────────────────┘\n');
    if (this.bufferMessage) {
      process.stdout.write(`${this.bufferMessage}\n`);
    }
  }

  renderBuffer(status) {
    const loops = status.loopHistory;
    const header = '┌─ BUFFER PLAYBACK MODE ─ [Esc] Live ─ [Enter] Load ─ [P] Preview ─ [X] Export ─┐';
    process.stdout.write(`${header}\n`);
    const entries = loops.slice(0, 12);
    entries.forEach((loop, index) => {
      const pointer = index === this.bufferSelection ? '>' : ' ';
      const display = `${loop.state.genre} | ${loop.state.key} ${loop.state.scale} | ${loop.state.tempo} BPM | ${loop.duration.toFixed(2)}s`;
      process.stdout.write(`│ ${pointer} ${display.padEnd(70)}│\n`);
    });
    for (let i = entries.length; i < 12; i += 1) {
      process.stdout.write('│                                                                          │\n');
    }
    process.stdout.write('└────────────────────────────────────────────────────────────────────────────┘\n');
    if (loops.length === 0) {
      process.stdout.write('No loops captured yet. Return to live mode to generate music.\n');
    }
    if (this.mode === 'buffer-preview') {
      process.stdout.write('Preview: [Space] Stop [Enter] Load [Esc] Cancel\n');
    }
    if (this.bufferMessage) {
      process.stdout.write(`${this.bufferMessage}\n`);
    }
  }

  renderSaveDialog(status) {
    const { state } = status;
    const name = this.saveDialog?.name || '';
    process.stdout.write('┌─ SAVE CURRENT LOOP ───────────────────────────────────────────────────────┐\n');
    process.stdout.write((`│ Genre: ${state.genre} | Key: ${state.key} ${state.scale} | ${state.timeSignature}`).padEnd(78, ' ') + '│\n');
    process.stdout.write((`│ Tempo: ${state.tempo} BPM | Loop: ${state.loopLength} bars | Swing: ${state.swing ? 'ON' : 'OFF'}`).padEnd(78, ' ') + '│\n');
    process.stdout.write('├────────────────────────────────────────────────────────────────────────────┤\n');
    process.stdout.write((`│ Loop Name: [${name.padEnd(48)}]`).padEnd(78, ' ') + '│\n');
    process.stdout.write('│'.padEnd(78, ' ') + '│\n');
    process.stdout.write('│ [Enter] Save [Esc] Cancel'.padEnd(78, ' ') + '│\n');
    process.stdout.write('└────────────────────────────────────────────────────────────────────────────┘\n');
  }

  renderRestorePrompt() {
    process.stdout.write('┌─ RESTORE LAST SESSION ────────────────────────────────────────────────────┐\n');
    if (this.restorePrompt) {
      const info = this.restorePrompt.state || {};
      process.stdout.write((`│ Genre: ${info.genre || 'unknown'} | Key: ${info.key || 'C'} ${info.scale || 'major'} | ${info.timeSignature || '4/4'}`).padEnd(78, ' ') + '│\n');
      process.stdout.write((`│ Tempo: ${info.tempo || 120} BPM | Loop: ${info.loopLength || 8} bars | Swing: ${info.swing ? 'ON' : 'OFF'}`).padEnd(78, ' ') + '│\n');
      const loopLabel = this.restorePrompt.loopName || 'last_session';
      process.stdout.write((`│ Last Loop: ${loopLabel}`).padEnd(78, ' ') + '│\n');
    } else {
      process.stdout.write('│ No previous session data available.'.padEnd(78, ' ') + '│\n');
      process.stdout.write('│'.padEnd(78, ' ') + '│\n');
    }
    process.stdout.write('├────────────────────────────────────────────────────────────────────────────┤\n');
    process.stdout.write('│ Restore last session?                                                     │\n');
    process.stdout.write('│ [Y] Yes restore  [N] Start fresh  [Esc] Start fresh                      │\n');
    process.stdout.write('└────────────────────────────────────────────────────────────────────────────┘\n');
  }

  renderLoadDialog() {
    const loops = this.loopList;
    process.stdout.write('┌─ LOAD SAVED LOOP ─────────────────────────────────────────────────────────┐\n');
    loops.forEach((loop, index) => {
      const pointer = index === (this.loadDialog?.index || 0) ? '>' : ' ';
      const display = `${loop.name || loop.file} | ${loop.state?.genre} | ${loop.state?.tempo} BPM`;
      process.stdout.write(`│ ${pointer} ${display.padEnd(70)}│\n`);
    });
    if (loops.length === 0) {
      process.stdout.write('│  No saved loops found.'.padEnd(78, ' ') + '│\n');
    }
    process.stdout.write('└────────────────────────────────────────────────────────────────────────────┘\n');
    if (this.loadDialog?.confirmDelete && loops[this.loadDialog.index]) {
      const target = loops[this.loadDialog.index];
      process.stdout.write(`Delete ${target.name || target.file}? [Y]es/[N]o\n`);
    } else if (this.loadDialog?.rename) {
      const renameText = this.loadDialog.rename.name;
      process.stdout.write(`Rename to: [${renameText}]\n`);
      process.stdout.write('[Enter] Confirm [Esc] Cancel\n');
    } else {
      process.stdout.write('[Enter] Load [D] Delete [N] Rename [Esc] Cancel\n');
    }
  }

  handleKey(key, str) {
    if (this.mode === 'save') {
      this.handleSaveInput(key, str);
      return;
    }
    if (this.mode === 'load') {
      this.handleLoadInput(key, str);
      return;
    }
    if (this.mode === 'buffer-preview') {
      this.handlePreviewInput(key);
      return;
    }
    if (this.mode === 'buffer') {
      this.handleBufferInput(key);
      return;
    }
    if (this.mode === 'restore') {
      this.handleRestoreInput(key);
      return;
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
        if (key.shift) {
          this.adjustTempo(-1);
        } else {
          this.adjustTempo(1);
        }
        break;
      case 'k':
        this.engine.setState({ key: cycle(KEYS, state.key, key.shift ? -1 : 1) });
        break;
      case 's':
        this.engine.setState({ scale: cycle(SCALES, state.scale, key.shift ? -1 : 1) });
        break;
      case 'g':
        this.engine.setState({ genre: cycle(GENRES, state.genre, key.shift ? -1 : 1) });
        break;
      case 'l':
        this.engine.setState({ loopLength: parseInt(cycle(LOOP_LENGTHS, state.loopLength, key.shift ? -1 : 1), 10) });
        break;
      case 'w':
        this.engine.setState({ swing: !state.swing });
        break;
      case 'b':
        this.mode = 'buffer';
        this.bufferSelection = 0;
        this.queueRender();
        break;
      case 'q':
        this.stop();
        break;
      case '3':
        this.engine.setState({ timeSignature: '3/4' });
        break;
      case '4':
        this.engine.setState({ timeSignature: '4/4' });
        break;
      default:
        break;
    }
  }

  handleBufferInput(key) {
    const loops = this.engine.getStatus().loopHistory;
    if (key.name === 'escape' || key.name === 'q') {
      this.mode = 'live';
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
        this.engine.setState(selected.state, { seeds: selected.seeds, force: true });
        this.bufferMessage = `Loaded loop from buffer (${selected.state.genre})`;
        this.currentLoopName = `${selected.state.genre}_${Math.round(selected.duration)}s`;
        this.mode = 'live';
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

  handleRestoreInput(key) {
    if (!this.restorePrompt) {
      this.beginLiveMode();
      return;
    }
    if (key.name === 'y' || key.name === 'return') {
      this.engine.setState(this.restorePrompt.state || {}, {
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
        this.engine.setState(loop.state, { seeds: loop.seeds, force: true });
        this.currentLoopName = `${loop.state.genre}_${Math.round(loop.duration)}s`;
        this.bufferMessage = `Loaded loop from preview (${loop.state.genre})`;
        this.mode = 'live';
        this.queueRender();
      }
    }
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
        this.engine.setState(selected.state, { immediate: true, seeds: selected.seeds, force: true });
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
