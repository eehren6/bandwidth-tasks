# Bandwidth — Material 3 Household Tasks

A cross-platform **Android, Windows, and Web PWA** task list app built with **React, TypeScript, Material 3 (Material You)**, and **Firebase**, centered around daily **Bandwidth** capacity planning (Time × Complexity as % of your day).

## Features
- **Bandwidth Engine**: Auto-calculates % of daily capacity from estimated Time × Complexity (defaults to 10% if blank), with manual slider override, Used vs. Expected dual-segment daily meter, soft overload warnings + 1-tap *Push to tomorrow*, per-weekday capacity schedules, 1-tap *Low-Energy Day* override, and inline actual-% adjustment upon completion.
- **2-Account Shared Household + Private Mode**: Shared-by-default lists and tasks with strict owner-only Private lists & tasks, side-by-side partner daily Bandwidth meter, and assigned task push reminders.
- **Tasks, Lists, Tags, Subtasks & Recurrence**: Customizable lists (icons, colors, sort, grouping), custom tags, inline subtasks with progress bars, and both **Fixed Calendar** (intervals + specific weekdays) and **After Completion** recurrence modes.
- **Google Calendar 2-Way Sync & Gmail Integration**: Dedicated secondary *"Bandwidth Tasks"* Google Calendar sync + primary Google Calendar events feeding daily Bandwidth, plus both a **Gmail Add-on sidebar** (Web + Android Gmail app) and **`To-Task` label** auto-importer (`integrations/apps-script/`).
- **Material You Theme Studio**: Official `@material/material-color-utilities` HCT dynamic color palettes from any seed color, Light/Dark/System modes, Comfortable/Compact density, and customizable Dashboard widgets.

## Quick Start (Local Preview Mode)
```powershell
npm.cmd install
npm.cmd run dev
```
Open `http://localhost:5173`. In local preview mode, use the **You / Partner** pill in the top bar to test shared vs. private tasks and partner Bandwidth meters right away.

## Tests & Production Build
```powershell
npm.cmd test
npm.cmd run typecheck
npm.cmd run build
```

## Connecting Firebase, Push Reminders, Google Calendar & Gmail
Follow the step-by-step guide in [`integrations/apps-script/SETUP.md`](integrations/apps-script/SETUP.md).
