# PPT Agent — System Design

## Overview

The research agent (`agent/reserach_agent.py`) already converts an RFP into a structured JSON matching the `SalesPPTOutput` schema in `agent/schema.py`. A sample lives at `agent/output/sales_ppt_output.json`.

This document covers the other half of the pipeline: turning that JSON into a polished `.pptx` deck. Because the JSON keys are deterministic (only values change per client), rendering can be template-driven — but not every slide should look the same. Some deserve a generated image, some benefit from icons, some are best as plain bullets. That judgment belongs to an LLM; the pixel math belongs to code.

**Goal**: a LangGraph workflow that consumes the content JSON, decides visual treatment per slide, generates images where warranted, and renders a branded `.pptx` that a sales team can present as-is.

## Complete Content Coverage (non-negotiable)

The input JSON has three structural regions:

- **Region A — Deck metadata** (lines 1–31 of the sample): `deck_title`, `executive_summary`, `proposed_solution_theme`, `why_aziro`, `differentiators`, `recommended_agenda`.
- **Region B — Main slides**: the numbered `slides[]` list (11 in the sample, any N in general).
- **Region C — Use cases**: the `use_cases[]` list (3 in the sample, any M in general).

A deterministic content-expansion step guarantees every field is rendered as its own slide — **no Region A field is ever folded into another**. Given any valid `SalesPPTOutput`, the expander emits this ordered list of logical slides:

1. **Deck title (cover)** — `deck_title` as a hero title card.
2. **Theme** — `proposed_solution_theme` as a punchy one-liner slide.
3. **Executive summary** — `executive_summary` paragraph.
4. **Why Aziro** — bullets from `why_aziro`.
5. **Differentiators** — bullets from `differentiators`.
6. **Agenda** — bullets from `recommended_agenda`.
7. **Main slides 1..N** — one slide per entry in `slides[]`.
8. **Use cases 1..M** — one slide per entry in `use_cases[]`.

For the sample (11 main slides + 3 use cases) this produces **20 rendered slides** (6 + 11 + 3), not 11 or 16.

This is the primary safeguard against the prior regression where Region A fields and use cases were silently dropped.

## Architecture

Three-node LangGraph pipeline with a conditional edge, plus a deterministic content-expansion helper feeding the planner. Each node has a clean input/output contract so the render node stays unit-testable without LLM or FLUX calls.

```
content_json
   │
   ▼
[expand_content]  (deterministic, no LLM — called inside visual_planner)
   │  list[LogicalSlide] covering all 3 JSON regions
   ▼
[visual_planner]  (Claude structured output — layout & image decisions ONLY)
   │  DeckBlueprint — one SlideBlueprint per logical slide
   │  (image_source = generated/none per slide, but NO image prompts yet)
   │
   ├── any slides with image_source=generated?
   │         │                    │
   │        YES                  NO
   │         │                    │
   │         ▼                    │
   │  [image_generator]           │
   │    Step 1: Claude call       │
   │      (dedicated prompt-      │
   │       writing system         │
   │       prompt) → FLUX         │
   │       prompts for each       │
   │       image slide            │
   │    Step 2: parallel FLUX     │
   │      calls via Modal         │
   │    Step 3: save PNGs,        │
   │      attach paths to         │
   │      blueprints              │
   │         │                    │
   │         ▼                    ▼
   │         └────────┬───────────┘
   │                  │
   │                  ▼
   │           [ppt_renderer]
   │             (pure: content + blueprint + design → .pptx)
   │                  │
   │                  ▼
   │               .pptx
```

- **expand_content** — pure helper (called inside `visual_planner`, not a graph node). Produces the full list of logical slides per the coverage rule. Guarantees nothing is dropped.
- **visual_planner** — Claude structured-output call. Decides layout, image yes/no, icons, and density verdict for each slide. Does **not** write FLUX prompts — that is a separate concern requiring a different system prompt.
- **image_generator** — two-step node. First, a dedicated Claude call writes FLUX-optimised image prompts for the slides marked `image_source=generated` (separate system prompt focused on visual description). Then, fans out parallel FLUX calls via Modal, saves PNGs, attaches paths to blueprints. Skipped entirely (conditional edge) when no slides need images.
- **ppt_renderer** — pure function over (content + blueprint + design). Iterates blueprints and dispatches each to the matching layout function via a registry. Icon rendering (FA SVG → PNG via cairosvg) happens inside layout functions — fast, local, no separate node needed.

Two orthogonal axes of composition:

- **Layout** (how elements are arranged) — one module per layout type.
- **Design / Theme** (colors, fonts, logo, footer) — a single dataclass injected into every layout function.

New design = new dataclass instance. New layout = new module registered in the dispatch table.

## File Structure

```
agent/
├── schema.py                        (existing) Content + blueprint pydantic models
├── prompt.py                        (existing) LLM system prompts (research + visual_planner)
├── ppt_agent.py                     LangGraph wiring: State TypedDict + compiled graph
├── reserach_agent.py                (existing) Upstream — produces content JSON
├── tools.py                         (existing) Tavily wrappers
├── DESIGN.md                        This document
│
├── nodes/
│   ├── __init__.py
│   ├── visual_planner.py            Node: Claude call → DeckBlueprint
│   ├── image_generator.py           Node: parallel FLUX calls → attaches image paths
│   └── ppt_renderer.py              Node: dispatches layouts → writes .pptx
│
├── scripts/
│   ├── content/
│   │   ├── __init__.py
│   │   └── expand.py                SalesPPTOutput → ordered list[LogicalSlide]. Guarantees all 3 regions covered.
│   │
│   ├── layouts/
│   │   ├── __init__.py              LAYOUT_REGISTRY dispatch table
│   │   ├── title_card.py            Centered big title + subtitle
│   │   ├── hero_image.py            Text 55% left, generated image 45% right
│   │   ├── icon_grid.py             Title + bullets with Font Awesome icon per bullet
│   │   ├── two_column.py            Problem left / solution right (use_case slides)
│   │   ├── bullets_only.py          Title + clean bullet list, no visuals
│   │   └── cta.py                   Closing slide, centered next-steps
│   │
│   ├── theme/
│   │   ├── __init__.py              get_design(name) — resolves chosen design → Design instance
│   │   ├── base_design.py           Design dataclass (colors, fonts, logo, footer). The basedesign every design feeds into.
│   │   └── design/                  Pluggable design presets — user picks one by name
│   │       ├── __init__.py          DESIGN_REGISTRY mapping name → Design instance
│   │       ├── corporate_blue.py    Default Aziro design (blue + white corporate palette)
│   │       └── warm_earth.py        Alternate design (earthy neutrals) — example of dropping in a new style
│   │
│   └── render/
│       ├── __init__.py
│       ├── layout_helpers.py        EMU math, text-frame builders, shared positioning helpers
│       ├── icon_helpers.py          Font Awesome SVG → PNG via cairosvg, cached
│       └── image_helpers.py         Load generated image bytes, fit/crop for placeholders
│
├── assets/
│   ├── icons/                       Font Awesome 6 Free solid SVGs (pre-committed)
│   ├── logos/                       Brand logos referenced by themes
│   └── templates/                   Reserved for future .pptx master templates
│
├── modal/
│   ├── flux_client.py               (existing) FLUX.1-dev client
│   └── flux_deploy.py               (existing) Modal server
│
└── output/
    ├── sales_ppt_output.json        (existing) Sample content JSON for tests
    └── <generated .pptx files>      Rendered decks land here during dev
```

## Schemas to Add (in `agent/schema.py`)

Extend the existing file — do not replace. Current content models stay untouched.

- `LayoutType` (Enum): `title_card`, `hero_image`, `icon_grid`, `two_column`, `bullets_only`, `cta`. Mirrors the six layouts defined in `agent/prompt.py :: visual_planner()`.
- `ImageSource` (Enum): `generated`, `none`.
- `DensityVerdict` (Enum): `ok`, `simplify`.
- `ContentSource` (Enum): `deck_title`, `deck_theme`, `deck_executive_summary`, `deck_why_aziro`, `deck_differentiators`, `deck_agenda`, `main_slide`, `use_case`. Identifies exactly which JSON field a blueprint pulls its content from. Each Region A field gets its own enum value so none can be silently merged or dropped.
- `LogicalSlide` (BaseModel) — emitted by the content expander:
  - `position: int` — 1-indexed position in the rendered deck.
  - `content_source: ContentSource`
  - `content_index: int | None` — index into `slides[]` or `use_cases[]`; `None` for cover/agenda.
- `SlideBlueprint` (BaseModel) — emitted by the visual planner, one per `LogicalSlide`:
  - `position: int`
  - `content_source: ContentSource`
  - `content_index: int | None`
  - `layout: LayoutType`
  - `image_source: ImageSource`
  - `image_prompt: str | None` — FLUX prompt. `None` at planning time; filled by `image_generator`'s dedicated prompt-writing LLM call.
  - `icons: list[str] | None` — FA names, only when `layout=icon_grid`.
  - `density_verdict: DensityVerdict`
  - `simplified_bullets: list[str] | None` — present when verdict is `simplify`.
  - `generated_image_path: str | None` — populated by `image_generator` after FLUX, `None` at planning time.
- `DeckBlueprint` (BaseModel):
  - `total_images: int`
  - `slide_blueprints: list[SlideBlueprint]`
  - `design_name: str` — key into `DESIGN_REGISTRY`, default `corporate_blue`.

## LangGraph State (in `agent/ppt_agent.py`)

```
State = TypedDict:
  content: SalesPPTOutput                    # input
  logical_slides: list[LogicalSlide] | None  # filled by expand_content
  blueprint: DeckBlueprint | None            # filled by visual_planner
  image_paths: dict[int, str]                # position → tmp path, filled by image_generator
  output_path: str | None                    # filled by ppt_renderer
  design_name: str                           # input, default "corporate_blue"
```

## Data Flow

1. Client POSTs content JSON (+ optional `design_name`) to `main.py` `/generate`, or CLI invokes `agent.ppt_agent.run`.
2. State initialised with `content` and `design_name`.
3. `visual_planner` node:
   a. Calls `scripts/content/expand.py :: expand(content)` → deterministic `list[LogicalSlide]` covering cover + agenda + all main slides + all use cases.
   b. Computes `image_budget = floor(len(logical_slides) * 0.4)`. For the sample (20 logical slides) that's 8. Hard numeric ceiling — not a vague prompt hint.
   c. Claude call with `DeckBlueprint` as Pydantic structured output. System prompt = `agent/prompt.py :: visual_planner()` (extended to include the logical-slide list and the exact `image_budget` integer). The LLM decides: layout type, image yes/no, icons, density verdict per slide. It does **not** write FLUX prompts — `image_prompt` stays `None` at this stage.
   d. Post-validation: count `image_source=generated` blueprints, assert count ≤ `image_budget` and equals `DeckBlueprint.total_images`. If exceeded, retry once with a tighter prompt. Second failure raises.
   e. Writes `state.blueprint` — one `SlideBlueprint` per `LogicalSlide`, preserving order.
4. Conditional edge: if `blueprint.total_images == 0`, skip directly to `ppt_renderer`. Otherwise proceed to `image_generator`.
5. `image_generator` node (two steps):
   a. **Prompt writing**: Claude call with a dedicated system prompt optimised for writing FLUX image descriptions. Input = the slide content + layout context for each slide with `image_source=generated`. Output = one FLUX prompt per image slide. Fills `image_prompt` on each blueprint.
   b. **Parallel FLUX generation**: fans out all image prompts via `asyncio.gather` / `modal.map`, saves PNG bytes to `agent/output/tmp/`, writes paths into `state.image_paths` and fills each blueprint's `generated_image_path`.
5. `ppt_renderer` node — blank `Presentation()`, resolves `Design` via `scripts/theme/__init__.py :: get_design(blueprint.design_name)`, iterates `blueprint.slide_blueprints`, dispatches each to `LAYOUT_REGISTRY[blueprint.layout](prs, content, slide_blueprint, design)`. Each layout function pulls its content using `content_source` + `content_index`. Saves to `agent/output/<safe_deck_title>.pptx`, writes `state.output_path`.
6. Returns path (CLI) or streams bytes (API).

## Image Budget Counter

The image budget is a **hard numeric counter**, not a vague prompt hint.

- Formula: `image_budget = floor(total_slides * 0.4)`.
- Examples: 20 slides (sample) → budget 8. 22 slides → budget 8. 25 slides → budget 10.
- Passed into the planner prompt as an integer.
- The LLM decrements by 1 for every slide it marks `image_source=generated`.
- When the counter hits 0, remaining slides get non-image layouts (`bullets_only`, `icon_grid`, `two_column`, `cta`).
- Post-validation enforces the budget deterministically; one retry on violation, then raise.

Purpose: prevent runaway FLUX costs. Each image is ~5–10s compute + per-call cost.

## What Layouts Are and How They're Used

A **layout** is a visual template for a single slide — it defines where the title, bullets, image, and icons sit on the slide canvas. Think of it as a more opinionated version of PowerPoint's built-in layouts, purpose-built for the six recurring shapes a sales deck needs.

The six layouts come directly from `agent/prompt.py :: visual_planner()`:

| Layout         | Shape                                                          | Typical use                                                          |
|----------------|----------------------------------------------------------------|----------------------------------------------------------------------|
| `title_card`   | Big centered title + subtitle, empty canvas                    | Cover slide, opening slide                                           |
| `hero_image`   | Text 55% left, generated image 45% right                       | High-impact content slides (solution overview, key differentiator)   |
| `icon_grid`    | Title + bullets with a Font Awesome icon per bullet            | Why-us slides, capability lists                                      |
| `two_column`   | Title + two equal columns side by side                         | Use case slides (problem ↔ solution)                                 |
| `bullets_only` | Title + clean bullet list, no visuals                          | Agenda, risks, data-heavy slides, timeline                           |
| `cta`          | Centered next-steps with emphasis                              | Closing slide                                                        |

**How layouts fit the flow:**

1. For each logical slide, the **visual_planner LLM** reads the slide's content and picks ONE layout. It writes that choice into `SlideBlueprint.layout`.
2. The **ppt_renderer node** iterates blueprints. For each one it looks up `LAYOUT_REGISTRY[blueprint.layout]` — a dict mapping `LayoutType → render function`.
3. The render function receives `(prs, content, blueprint, design)`. It adds a new slide to the `Presentation`, places shape boxes at the right coordinates, writes the title/bullets, embeds any image or icons. Colors and fonts come from the `design` argument — never hard-coded.
4. Loop until every blueprint is drawn. Save `.pptx`.

**Why one file per layout** instead of a single `base.py`: each layout has its own positioning math (EMU coordinates, text-frame sizing, image anchors). Separating them means editing `hero_image.py` cannot break `bullets_only.py`. Adding a 7th layout = new file + one line in `LAYOUT_REGISTRY`.

**Example trace — slide 4 of the sample JSON** ("Aziro's Payment Orchestration Solution Architecture"):

- Content: title + 5 bullets, `slide_type=tailored_customer`.
- Planner picks `layout=hero_image`, `image_source=generated`, `image_prompt="Abstract flat illustration of payment orchestration flow, blue corporate palette..."`.
- Image generator calls FLUX in parallel with other slides' prompts → saves PNG → sets `generated_image_path`.
- Renderer calls `LAYOUT_REGISTRY[LayoutType.HERO_IMAGE](prs, content, blueprint, design)`.
- That function adds a blank slide, draws text on left 55% in `design.heading_font` + `design.primary_color`, embeds the PNG on right 45%, adds logo + footer from the Design. Done.

## Design System (the `theme/` folder)

Two concepts, deliberately separated:

- **Design dataclass** (`theme/base_design.py`) — the shape of a design: what fields exist (colors, fonts, logo, footer).
- **Design presets** (`theme/design/*.py`) — concrete instances. Each file exports a top-level `DESIGN = Design(...)` constant. The user picks a design by name; `theme.get_design(name)` looks it up in `DESIGN_REGISTRY` and returns the instance.

To add a new design:

1. Create `scripts/theme/design/<your_design>.py` with a top-level `DESIGN = Design(...)`.
2. Register it in `DESIGN_REGISTRY` in `scripts/theme/design/__init__.py`.

Every layout renderer receives the active `Design` as an argument — no color or font is ever hard-coded in a layout. That's what makes styles swappable without touching layout code.

## Key Design Decisions

1. **LLM plans, code renders.** Visual judgment is fuzzy; positioning is deterministic. Splitting these is the core architectural call.
2. **Complete content coverage is guaranteed by a deterministic expander**, not left up to the LLM's interpretation of "every slide". Guards against the prior bug where use cases and deck metadata were dropped.
3. **Per-layout module + registry dispatch**, not a god-file `base.py`. Scales cleanly when a seventh layout gets added.
4. **Design as a dataclass, not a module of layouts.** Prevents a `style1.py × 6 layouts × N designs` combinatorial mess.
5. **Three graph nodes with a conditional edge.** The image_generator node is skipped when no slides need images. Inside image_generator, a dedicated Claude call writes FLUX prompts (separate system prompt from the visual planner), then FLUX calls fan out in parallel — 8 images at ~7s each becomes ~7s total, not ~56s.
6. **Planner plans, prompt-writer describes, renderer renders.** Three separate LLM concerns: visual_planner decides layouts, image_generator's prompt-writer crafts visual descriptions for FLUX, renderer is pure code. Each LLM call has a focused system prompt.
7. **Renderer is a pure function of (content, blueprint, design).** Unit-testable with hand-authored blueprints — no LLM or FLUX required.
8. **Icons as pre-committed Font Awesome SVGs**, rasterised via `cairosvg` (already in deps). Deterministic, offline, no separate node needed — runs inside layout functions in milliseconds.
9. **Three separate axes: `slide_type` (content category), `content_source` (JSON region), `layout` (visual treatment).** The planner LLM maps across them.
10. **Blank `Presentation()` per render**, not a master template. Branding comes from the injected `Design`. No binary template to maintain.
11. **Image budget is a hard numeric counter.** `floor(total_slides * 0.4)`. LLM decrements per assignment. Post-validation enforces. Prevents runaway FLUX cost.

## Reused Existing Code and Dependencies

- `agent/prompt.py :: visual_planner()` — already defines the 6 layouts, image budget, icon rules, FLUX prompt style. Feeds the planner node verbatim.
- `agent/schema.py` — extended, not replaced.
- `agent/modal/flux_client.py` — wrapped in a parallel helper inside `image_generator.py`.
- `python-pptx>=1.0.2`, `langgraph>=1.1.6`, `langchain-anthropic>=1.4.0`, `cairosvg>=2.7.1`, `Pillow>=10.4.0`, `modal>=1.4.1` — all present in `pyproject.toml`.

## Verification Plan

Tested in this order:

1. **Content expander unit test** — feed `sales_ppt_output.json` into `expand()`, assert exactly `6 + len(slides) + len(use_cases) = 20` entries in the correct order (deck_title, deck_theme, executive_summary, why_aziro, differentiators, agenda, main slides 1–11, use cases 1–3). Primary guard against the "missing slides" regression.
2. **Layout unit tests** — for each of the 6 layouts, hand-author a minimal `SlideBlueprint` + matching content, render a single-slide deck, open in PowerPoint/Keynote, visually confirm.
3. **Design swap test** — same blueprint, render with `corporate_blue` then `warm_earth`, confirm colors/fonts change but layout stays pixel-identical.
4. **Renderer integration test** — feed sample JSON + hand-authored full blueprint (20 entries) → verify all 20 slides open cleanly end-to-end.
5. **Planner node test** — run `visual_planner` alone against the sample JSON, assert it produces a valid `DeckBlueprint` with 20 entries, `total_images` within budget (≤ 8).
6. **Image node test** — stub FLUX with fixture PNGs, confirm parallel dispatch and correct `generated_image_path` attachment per slide.
7. **End-to-end** — run the full graph from `main.py`, confirm every Region A field, every main slide, and every use case is present as its own slide in the output deck.

## Out of Scope (deferred)

- Slide transitions / animations
- Speaker notes styling beyond plain text
- PPT → PDF export
- Multi-language content
- Interactive slide reordering (order comes from input JSON)
- Custom `.pptx` master templates (revisit if pure-code branding hits a ceiling)

## Implementation Note

When implementing each file, fetch up-to-date library docs via the Context7 MCP server (per the project's `CLAUDE.md`). Relevant libraries to query: `python-pptx`, `langgraph`, `langchain-anthropic`, `cairosvg`, `modal`. Training-data snapshots can lag real APIs; Context7 is the source of truth.
