---
name: "Accomplish AI"
description: "An illustrated field journal for tracking internship hours and preparing weekly reports."
colors:
  canvas: "#fffcf5"
  surface: "#ffffff"
  inset: "#edf2f5"
  hover-surface: "#e2ebf2"
  foreground: "#102d46"
  secondary-ink: "#40576a"
  muted-ink: "#52687b"
  ink-hover: "#0a2a46"
  line: "#d3dfe4"
  control: "#8296a6"
  brand: "#1753ac"
  brand-strong: "#123f86"
  brand-soft: "#e6effc"
  brand-line: "#b6ceec"
  binding: "#103652"
  page: "#fffcf5"
  index: "#ffad64"
  sky: "#e1f1f6"
  positive: "#0a675e"
  positive-soft: "#e3f4ee"
  positive-line: "#acdcd1"
  warning: "#813a12"
  warning-soft: "#fff0e4"
  warning-line: "#efbd97"
  danger: "#9b2828"
  danger-soft: "#ffeded"
  danger-line: "#efbdbd"
typography:
  display:
    fontFamily: "Bricolage Grotesque, Manrope, system-ui, sans-serif"
    fontSize: "clamp(2rem, 1.4rem + 1.55vw, 2.95rem)"
    fontWeight: 675
    lineHeight: 1.08
    letterSpacing: "-0.035em"
  headline:
    fontFamily: "Bricolage Grotesque, Manrope, system-ui, sans-serif"
    fontSize: "clamp(1.375rem, 2vw, 1.625rem)"
    fontWeight: 650
    lineHeight: 1.15
  title:
    fontFamily: "Bricolage Grotesque, Manrope, system-ui, sans-serif"
    fontSize: "clamp(1.0625rem, 1rem + 0.3vw, 1.25rem)"
    fontWeight: 680
    lineHeight: 1.5
    letterSpacing: "-0.015em"
  body:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 500
    lineHeight: 1.5
  description:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 500
    lineHeight: 1.625
  label:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 650
    lineHeight: 1.3
  badge:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 600
    lineHeight: "1rem"
  clock:
    fontFamily: "IBM Plex Mono, ui-monospace, monospace"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: "1rem"
  accent:
    fontFamily: "Manrope, system-ui, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 650
    lineHeight: 1.3
rounded:
  md: "0.375rem"
  ui: "0.45rem"
  panel: "0.75rem"
spacing:
  xs: "0.25rem"
  sm: "0.5rem"
  md: "0.75rem"
  lg: "1rem"
  xl: "1.25rem"
  page-inline: "clamp(1rem, 3.15vw, 3.5rem)"
  page-gap: "clamp(1.25rem, 2.6vw, 2rem)"
components:
  button-primary:
    backgroundColor: "{colors.brand}"
    textColor: "{colors.surface}"
    rounded: "{rounded.ui}"
    padding: "0 1rem"
    typography: "{typography.label}"
  button-primary-hover:
    backgroundColor: "{colors.brand-strong}"
  button-accent:
    backgroundColor: "{colors.index}"
    rounded: "{rounded.ui}"
    padding: "0 1rem"
    typography: "{typography.accent}"
  button-outline:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.ui}"
    padding: "0 1rem"
    typography: "{typography.label}"
  button-outline-hover:
    backgroundColor: "{colors.inset}"
  button-secondary:
    backgroundColor: "{colors.inset}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.ui}"
    padding: "0 1rem"
    typography: "{typography.label}"
  button-secondary-hover:
    backgroundColor: "{colors.hover-surface}"
  button-ghost:
    textColor: "{colors.secondary-ink}"
    rounded: "{rounded.ui}"
    padding: "0 1rem"
    typography: "{typography.label}"
  button-ghost-hover:
    backgroundColor: "{colors.inset}"
    textColor: "{colors.foreground}"
  button-destructive:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.danger}"
    rounded: "{rounded.ui}"
    padding: "0 1rem"
    typography: "{typography.label}"
  button-destructive-hover:
    backgroundColor: "{colors.danger-soft}"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.ui}"
    padding: "0.5rem 0.75rem"
  nav-current:
    textColor: "{colors.surface}"
    rounded: "{rounded.md}"
    padding: "0 2rem 0 0.75rem"
  badge-success:
    backgroundColor: "{colors.positive-soft}"
    textColor: "{colors.positive}"
    rounded: "{rounded.md}"
    padding: "0.125rem 0.5rem"
    typography: "{typography.badge}"
  card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.panel}"
    padding: "1.25rem"
  hours-summary:
    backgroundColor: "{colors.sky}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.panel}"
    padding: "1.125rem 1.25rem"
---

# Accomplish AI Design System

## Overview

**Creative North Star** "The Internship Field Journal"

The marine blue sidebar gives the workspace a binding. Thin rules separate weeks on the light page. Reading down the dates reveals gaps in the record, while reading across a week connects its title to its hours, status and actions.

A window scene opens the journal at sign-in. The mountain ridge returns beside the hours total, with the summit clear of the figures. On a phone, the landscape moves to the edge so the numbers and next action stay together.

**Key characteristics**

- Blue actions on paper and an orange bookmark against the binding.
- Strong headings above rows of aligned dates and hours.
- Local illustrations with dedicated space for live text.

## Colors

### Primary

Marine blue anchors the sidebar and mobile header. Use the brighter brand blue for primary actions, selected filters and focus rings. Deep blue marks links and button hover states. Pale blue fills and outlines group related controls.

### Secondary

Index orange marks the sidebar’s New Report action, current location and sign-in bookmark. Sky blue holds the landscape, template example and assistant header.

### Tertiary

Teal marks ready work, amber marks drafts and red flags errors or missing work. The soft and line shades give each family a matching fill and border for badges and alerts.

**The Status Rule.** Pair each status color with a word that states what happened. A report marked Ready still needs a separate receipt to confirm submission.

### Neutral

The workspace and sticky profile save strip share an ivory background. White fields and dialogs stand out against the page. Use dark navy for primary text, slate for descriptions and muted ink for hints. Control borders are darker than row dividers.

## Typography

Local Bricolage Grotesque gives page and section headings a broad, distinct shape. Manrope carries instructions, report titles and controls. IBM Plex Mono sets the clock and compact technical values.

- **Display** scales with the page width. Balance wrapped titles and keep the lines tight. Sign-in uses a larger, heavier cut (700).
- **Headline** identifies a major group such as the weekly record. **Title** pairs a smaller section heading with a blue line icon.
- **Body** sets the default reading size. Use the smaller description style for supporting copy up to 65 characters wide.
- **Label** keeps button text legible at compact sizes. Use tabular figures for dates, time and hours, including figures set in Manrope.

## Layout

The workspace centers a route within 1360px. Standard pages narrow to 74rem. Page gutters and section gaps grow with the viewport. Use smaller spacing steps within controls and between related actions.

- At 64rem and above, a sticky sidebar (15rem expanded, 72px folded) sits beside the page. The utility bar aligns with the page gutters.
- Below 64rem, a marine header and a fixed white shortcut bar frame the page. Allow 6rem plus the device’s bottom safe area at the end of the content. Below 40rem, stack each shortcut icon above its label.
- At 52rem and above, place the reports heading beside the hours summary. Align week labels in a column at least 11.5rem wide. Below that breakpoint, move each label above its entries.
- Below 44rem, keep search visible and put extra filters behind a toggle. Below 37rem, let status and hours sit under the entry title with Details on the right.
- Sign-in pairs a full-height window print with a centered form up to 25rem wide. Below 800px, use the ridge above the form. Hide it when the screen is also 610px tall or shorter.

## Elevation & Depth

**The Ruled Page Rule.** Separate records with thin lines. Keep each run of weeks on one continuous surface.

White panels use a fine border. Dialogs cast a broad blue shadow (`0 18px 56px rgb(20 38 58 / 18%)`). Toasts use a softer shadow (`0 8px 24px rgba(31,27,22,0.08)`) above the working page.

## Shapes

Use the UI radius for fields and buttons, the smaller medium radius for badges and sidebar links, and the panel radius for framed groups and clipped illustrations. The sign-in and navigation bookmarks share a V-shaped notch. Small round dots sit beside status text. Line icons use rounded caps and joins on a 24-unit grid.

## Components

### Buttons

Default buttons have a minimum height of 2.75rem. Primary blue deepens on hover. The accent variant uses the same blue on the page and turns orange in the sidebar. Use outline beside a primary action, secondary for presets, ghost for quiet actions and destructive for removal. Disabled buttons dim to half opacity.

### Fields

Give inputs a white surface, a single solid border and a muted placeholder. Focus uses a blue outline (2px with 2px offset). Invalid fields use red. On coarse pointers, text fields have a minimum height of 2.75rem. Keep select options short, as in the admin routing choices “Automatic” and “Manual priority”.

### Navigation

The selected sidebar link has white type, an orange icon and an orange bookmark at the upper right. Folding the sidebar hides the bookmark. Unselected links lighten on hover. On mobile, use a blue top line and pale fill for the current destination. Keep a visible outline in forced colors.

### Badges and panels

Use compact, bordered badges for short states in settings and administration. Standard panel headers use 1.25rem padding. The body continues at the same inset without extra top padding.

### Hours and weekly records

Divide the progress track into ten segments and show the numeric percentage alongside it. Below 44rem, move the dashboard ridge beneath the figures and the reports ridge beside the title. Keep the hours total readable independently of the graphic.

For a gap in the schedule, pair “Earliest missing week” with its dates and a numbered action such as “Start Week 3”. Use a colored dot with Draft or Ready, tabular hours and a separate Details control. A pale wash highlights the week containing keyboard focus. Opening details takes 140ms. Honor reduced motion for reveals, route changes and progress fills.

## Do's and Don'ts

- **Do** keep dates, hours and actions aligned across adjacent weeks.
- **Do** leave space for the bottom bar and device safe area beneath active controls.
- **Do** keep the actual DOCX preview isolated from journal typography and decoration.
- **Don't** wrap each weekly entry in a separate card.
- **Don't** place report text over the mountain print.
- **Don't** use a colored dot alone to communicate a report’s status.
