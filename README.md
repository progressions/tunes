# Tunes - CLI Chiptune Procedural Music Generator

A Node.js command-line application that generates procedural chiptune music in real-time with an interactive terminal interface. Create, modify, and save custom 8-bit style musical compositions using simple keyboard controls.

## Features

- **Real-time Music Generation**: Procedural chiptune music generation with 4 channels (pulse1, pulse2, triangle, noise)
- **Interactive Controls**: Live parameter adjustment for tempo, key, scale, genre, and more
- **Harmony Building Mode**: Step-by-step note placement with visual pattern editor
- **Loop Management**: Save, load, and organize musical loops
- **Buffer Playback**: Review and replay generated loops from session history
- **Visual Interface**: Rich terminal-based UI with color-coded channel visualization

## Installation

### Prerequisites

- Node.js (version 12 or higher)
- npm (Node Package Manager)

### Setup

1. Clone the repository:
```bash
git clone https://github.com/progressions/tunes.git
cd tunes
```

2. Install dependencies:
```bash
npm install
```

3. Make the application executable:
```bash
chmod +x src/index.js
```

## Usage

### Starting the Application

Run the application with:
```bash
npm start
```

Or directly:
```bash
node src/index.js
```

### Basic Controls (Live Mode)

#### Music Parameters
- **T** - Adjust tempo (Shift+T for reverse)
- **G** - Cycle through genres (soft, rock, bossa)
- **K** - Change musical key (C, D, E, F, G, A, B)
- **S** - Switch scale (major, minor, blues)
- **L** - Loop length (4, 8, 16 bars)
- **W** - Toggle swing rhythm
- **3/4** - Set time signatures (3/4 or 4/4)

#### Modes and Features
- **H** - Enter Harmony Building Mode
- **B** - Open Buffer Mode (review generated loops)
- **Ctrl+S** - Save current loop
- **Ctrl+L** - Load saved loop
- **Q** - Quit application

### Harmony Building Mode

Enter Harmony Mode with **H** to manually place notes on each channel:

#### Channel Navigation
- **[ ]** - Switch between channels (Ch1/Lead, Ch2/Harmony, Ch3/Bass, Ch4/Percussion)
- **M** - Mute/unmute current channel

#### Note Placement
- **I** - Toggle note queue (browse available notes)
- **P** - Add queued note to current step (hold for different note lengths)
- **U** - Clear current step
- **C** - Clear entire harmony loop
- **N** - Cycle note length (sixteenth, quarter, half, whole)

#### Playback Control
- **Space** - Pause/resume playback
- **Left/Right** - Move edit cursor when paused (Shift for fine control)

#### Exit
- **H** - Exit Harmony Mode and return to live generation

### Buffer Mode

Review and manage generated loops:

- **↑/↓** - Navigate through buffer history
- **Enter** - Load selected loop
- **P** - Preview selected loop
- **D** - Delete loop from buffer
- **X** - Export loop as theme
- **Esc** - Return to previous mode

## Musical Concepts

### Genres
- **Soft**: Gentle, ambient chiptune style
- **Rock**: Energetic, driving rhythms
- **Bossa**: Smooth, syncopated patterns

### Scales
- **Major**: Traditional uplifting scale
- **Minor**: Darker, more emotional tone
- **Blues**: Characteristic blue notes and intervals

### Channels
1. **Pulse1 (Ch1)**: Lead melody with square wave
2. **Pulse2 (Ch2)**: Harmony and counter-melody
3. **Triangle (Ch3)**: Bass line with triangle wave
4. **Noise (Ch4)**: Percussion and rhythm effects

## File Structure

```
tunes/
├── src/
│   ├── index.js              # Main entry point
│   ├── ui/
│   │   ├── interface.js      # Terminal UI and user input
│   │   └── theme.js          # Color schemes and visual styling
│   ├── audio/
│   │   └── chiptuneEngine.js # Core audio generation engine
│   ├── data/
│   │   └── musicTheory.js    # Musical scales, chords, and theory
│   ├── storage/
│   │   └── loopManager.js    # File I/O for saving/loading loops
│   └── utils/
│       └── random.js         # Seeded random number generation
├── package.json
└── README.md
```

## Technical Details

### Audio Generation
- Sample rate: 44.1 kHz
- Bit depth: 16-bit
- Channels: Mono
- Wave types: Square (pulse), Triangle, Noise (LFSR)

### Dependencies
- **speaker**: Audio output (optional - falls back to silent mode if unavailable)

### Storage
Loops are stored as JSON files in a local directory with metadata including:
- Musical parameters (key, scale, tempo, genre)
- Pattern seeds for reproducible generation
- Audio samples for playback

## Troubleshooting

### No Audio Output
If you don't hear audio, the `speaker` module may not be installed or compatible with your system. The application will continue to work in silent mode with full visual feedback.

### Terminal Display Issues
- Ensure your terminal supports ANSI colors
- Use a terminal window of at least 80x24 characters for optimal display
- Larger terminals (120x38+) provide enhanced visual features

### Performance
The application generates audio in real-time. On slower systems:
- Reduce buffer sizes in the engine configuration
- Close other audio applications
- Use a smaller terminal window to reduce rendering overhead

## Contributing

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

## License

This project is open source. See the repository for license details.

## Related

This application generates procedural music similar to classic 8-bit video game soundtracks, using mathematical algorithms to create endless variations while maintaining musical coherence.