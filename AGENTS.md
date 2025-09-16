# Repository Guidelines

## Project Structure & Module Organization
- `src/index.js` bootstraps `AppInterface` for the CLI entrypoint shipped via the `tunes` bin.
- `src/ui/` drives the interactive terminal flows, including themes, prompts, and navigation helpers.
- `src/audio/` contains the chiptune synthesis engine; `src/storage/` manages loop/theme persistence under `loops/`, `themes/`, and `sessions/`.
- `src/data/` and `src/utils/` hold reusable constants and helpers—consolidate shared logic here before duplicating it in feature modules.
- `specs/` documents desired behaviors; consult these markdown specs when refining UX flows or adding modes.

## Build, Test, and Development Commands
- `npm install` installs the minimal runtime dependencies (currently only `speaker`).
- `npm start` or `node src/index.js` launches the CLI; keep a session running for quick manual regression checks.
- Run the CLI from the repo root so persistence helpers resolve `loops/`, `themes/`, and `sessions/` correctly and write assets where expected.

## Coding Style & Naming Conventions
- Follow the existing Node CommonJS style: two-space indentation, single-quoted strings, trailing semicolons, and `module.exports` for sharing APIs.
- Favor concise yet descriptive method and variable names (e.g., `saveLoop`, `classifyHarmonyInterval`), and keep UI labels short to avoid terminal wrapping.
- When persisting user data, reuse the slug sanitizing helpers in `src/storage/loopManager.js` instead of hand-rolling string normalization.

## Testing Guidelines
- Automated tests are not yet in place; rely on targeted manual runs guided by `specs/*.md` scenarios.
- Before opening a PR, exercise harmony mode toggles, tempo/key adjustments, and save/load flows, confirming artifacts appear under `loops/` or `sessions/`.
- Document any new manual scenario you verify so the next agent can replay it during review.

## Commit & Pull Request Guidelines
- Match the existing concise, imperative commit style (e.g., "Revamp TUI with pastel theme"), keeping summaries under ~60 characters.
- PRs should explain the musical or UX impact, list manual validation steps, and link related spec updates or new assets.
- Avoid committing generated loop or theme JSON; keep the `.gitkeep` placeholders intact and mention sample assets in the PR description instead.

## State & Asset Handling
- Persistence directories are `.gitignore`d; if you introduce seed data, place it under `src/data/` and describe the loading path in docs.
- Coordinate changes that affect audio engine defaults (`src/audio/chiptuneEngine.js`) with the storage format so previously saved sessions remain compatible.
