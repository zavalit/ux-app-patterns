---
name: UX Reference Apps
description: A quiet, exact working window shared by all reference apps
colors:
  ink: "#17181c"
  graphite: "#383b44"
  slate: "#595e6c"
  edge: "#7f8595"
  line: "#e2e4eb"
  mist: "#e8eaf0"
  ground: "#d8dae0"
  haze: "#f0f1f6"
  well: "#f5f6f9"
  white: "#ffffff"
  sky: "#3b94e4"
  focus: "#1f62e0"
  error: "#b42318"
  warn: "#fdf0cf"
typography:
  headline:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "26px"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "-0.02em"
  title:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "18px"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "-0.015em"
  body:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 500
    lineHeight: 1.5
rounded:
  radius: "10px"
  radiuslarge: "18px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "24px"
  xl: "40px"
  xxl: "64px"
components:
  button:
    backgroundColor: "{colors.white}"
    textColor: "{colors.ink}"
    rounded: "{rounded.radius}"
    padding: "6px 12px"
    height: "36px"
  button-hover:
    backgroundColor: "{colors.mist}"
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.white}"
    rounded: "{rounded.radius}"
    padding: "6px 12px"
    height: "36px"
  button-primary-hover:
    backgroundColor: "{colors.graphite}"
  button-danger:
    backgroundColor: "{colors.error}"
    textColor: "{colors.white}"
    rounded: "{rounded.radius}"
    padding: "6px 12px"
    height: "36px"
  field:
    backgroundColor: "{colors.white}"
    textColor: "{colors.ink}"
    rounded: "{rounded.radius}"
    padding: "6px 12px"
    height: "36px"
  row-selected:
    backgroundColor: "{colors.mist}"
    textColor: "{colors.ink}"
---

# Design System: UX Reference Apps

## Overview

Quiet and exact. Every app is one rounded window on a cool grey ground: a pale frame that carries the name and the navigation, and one white sheet on which the work happens. The content stands out and the controls recede.

The look follows a reference the user chose on 2026-12-26. It is a familiar kind of working interface on purpose: people should know where everything is and copy how it behaves.

The values live in `packages/design-system/src/tokens`. The shared styles, components and shell are in the same package. File Manager is the most complete application of the system.

**Key Characteristics:**

- One window, one white sheet, no boxes inside boxes
- Black for actions and ticks, blue only for folders and amounts
- One typeface, few sizes, weight for emphasis
- Soft shadows only on what is raised or floats
- Words on every control; icons accompany them

## Colors

Cool greys with a slight blue cast, near-black for action, and one clear blue.

### Primary

- **Ink**: text, the one main button of an area, ticked checkboxes and the notice.
- **Graphite**: the main button under the pointer.

### Secondary

- **Sky**: folders and the storage bar. It reaches 3:1 on white, so it is for graphics and never for text.

### Neutral

- **Ground**: the page behind the window.
- **Haze**: the window's frame and the sidebar on it.
- **White**: the sheet, buttons, fields, menus, dialogs and the current item of the sidebar.
- **Well**: quiet areas on the sheet, such as the selection bar, folder cards and empty states.
- **Mist**: hover on buttons, pressed controls and selected rows.
- **Line**: dividers and the outline of buttons.
- **Edge**: the outline of fields and checkboxes, at least 3:1 on white.
- **Slate**: secondary text and icons, at least 4.5:1 on every surface above.

### State

- **Focus**: the 2px ring around whatever has keyboard focus, and the text caret.
- **Error**: error text, the outline of an invalid field, and the button that deletes.
- **Warn**: background of a warning.

### Named Rules

**The Blue Means Folder Rule.** Sky marks folders and amounts. It is never a button, a link or a selection.

**The Two Signals Rule.** Colour never carries a state alone. A tick, weight, an outline or a word says it too.

## Typography

**Font:** Geist, self-hosted as a variable font, with system-ui as fallback

**Character:** One neutral grotesk for everything. Hierarchy comes from weight and a few fixed sizes.

### Hierarchy

- **Headline**: the name of the place, once per screen.
- **Title**: section and dialog headings.
- **Body**: names, text and controls.
- **Label**: field labels, counts, sizes and secondary controls.

Numbers that are compared use tabular figures.

## Layout

The window is at most 1440px wide with 24px of ground around it. The sheet has 24px of padding and sits 8px inside the frame.

File Manager puts a 256px sidebar on the frame, beside the sheet. At 900px and below it narrows to 200px and button labels shorten. At 600px and below the window fills the screen, the padding becomes 16px, and the sidebar folds behind a button.

Folders are cards of at least 176px (144px on a phone). Files are rows of 52px. Both belong to one list and share its left edge.

Controls are 36px high, and 44px on touch devices.

## Elevation & Depth

Tone comes first: ground, frame, sheet. Shadows are soft, offset downwards, and come in two strengths.

### Shadow Vocabulary

- **Raised** (`box-shadow: 0 1px 2px rgb(23 24 28 / 6%), 0 3px 8px rgb(23 24 28 / 6%)`): the sheet, the current sidebar item, the active half of a switch, a card under the pointer.
- **Overlay** (`box-shadow: 0 2px 6px rgb(23 24 28 / 8%), 0 16px 40px rgb(23 24 28 / 18%)`): the window, menus, dialogs and the notice.

## Shapes

Rounded, with one step per level: 10px for controls, 14px for cards and menus, 18px for the sheet and dialogs, 26px for the window. Rows are square and divided by 1px lines. Icons are drawn on a 16px grid with a 1.5px stroke and round ends.

## Components

### Buttons

- **Default:** white with a Line outline; Mist on hover.
- **Primary:** Ink with white text. One per area.
- **Danger:** Error with white text. Only as the confirming button of a dialog that removes something.
- **Disabled:** half opacity.

### Inputs / Fields

- **Style:** white with an Edge outline. In toolbars the label stands inside the same outline, so it stays visible while typing.
- **Focus:** the 2px Focus ring, 2px away from the control.
- **Error:** Error outline and a message below that says what to do.
- **Checkboxes:** 18px, Ink when ticked, with a dash when only some items are ticked.

### Navigation

- **View switch:** two buttons on one grey track. The shown view is white and raised.
- **Folder tree:** folder icon, name, and the number of items at the right. Guide lines connect subfolders. The current folder is white, raised and semibold.

### Cards / Containers

- **Folder card:** blue folder on a Well, with name and number of items below. The whole card opens the folder, and it is raised on hover.
- **Selection bar:** a Well directly above the list with select all, the count, and the actions.

### File Row

Checkbox, file icon, name, type, size, menu. A 1px line divides rows. Well on hover, Mist when selected.

### Menus and Dialogs

White, with an Overlay shadow. They fade in within 150ms and appear at once when reduced motion is requested. In dialogs, Cancel comes before the confirming button, and both are at the right.

### Notice

An Ink bar at the bottom of the sheet says what just happened and holds Undo while a delete can be undone.

## Do's and Don'ts

### Do:

- **Do** use the tokens and shared components in every app.
- **Do** keep the label of a field visible at all times.
- **Do** let long names wrap. A name is never cut off.
- **Do** keep the visual order the same as the tab order.

### Don't:

- **Don't** place a bordered box inside another one.
- **Don't** use Sky for text or actions.
- **Don't** use an icon as the only visible label. The row menu's three dots are the one exception, and they carry an accessible name.
- **Don't** add columns, dates, people or tags that the app has no data for.
