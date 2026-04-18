# PPT Agent — Project Context for Claude

This file is for **you, future Claude**. Read it first before touching this repo.

---

## What this project does

Converts an RFP → a branded `.pptx` sales deck.

The upstream half (RFP → structured JSON matching `agent/schema.py :: SalesPPTOutput`) already exists in `agent/reserach_agent.py` (note: misspelled filename, do not "fix" it). Sample output lives at `agent/output/sales_ppt_output.json`.

**Your job is the downstream half**: content JSON → `.pptx`.

---

## Architecture — three LangGraph nodes + conditional edge

```
content_json
   │
   ▼
[expand_content]   deterministic pure function, called INSIDE visual_planner
   │ list[LogicalSlide] covering every JSON field
   ▼
[visual_planner]   Claude structured-output → DeckBlueprint
   │                (layout + image yes/no + icons + density — NO image prompts)
   │
   ├── total_images > 0?
   │       │            │
   │      YES          NO
   │       │            │
   │       ▼            │
   │  [image_generator] │
   │    1. Claude call   │
   │       (dedicated    │
   │        prompt for   │
   │        FLUX descs)  │
   │    2. parallel      │
   │       FLUX calls    │
   │    3. save PNGs     │
   │       │            │
   │       ▼            ▼
   │       └─────┬──────┘
   │             ▼
   │      [ppt_renderer]   pure: (content, blueprint, design) → .pptx
   │             │
   │             ▼
   │          .pptx
```

**Two LLM calls, separated by concern:**
- **visual_planner**: layout judgment (which of 6 layouts fits this content?)
- **image_generator**: visual description (write a FLUX prompt that generates a good image for this slide's content)

---

## The non-negotiable: complete content coverage

Previous session's bug: rendered only `slides[]` (11 entries), dropped `use_cases[]` and all Region A fields. **Do not regress.**

The deterministic expander in `agent/scripts/content/expand.py` guarantees every JSON field becomes its own slide. For the sample JSON (11 main slides + 3 use cases) the output is **20 LogicalSlides**, not 11 or 16:

| # | ContentSource              | Source                              | Count |
|---|----------------------------|-------------------------------------|-------|
| 1 | `deck_title`               | `deck_title`                        | 1     |
| 2 | `deck_theme`               | `proposed_solution_theme`           | 1     |
| 3 | `deck_executive_summary`   | `executive_summary`                 | 1     |
| 4 | `deck_why_aziro`           | `why_aziro`                         | 1     |
| 5 | `deck_differentiators`     | `differentiators`                   | 1     |
| 6 | `deck_agenda`              | `recommended_agenda`                | 1     |
| 7 | `main_slide`               | `slides[i]`                         | N=11  |
| 8 | `use_case`                 | `use_cases[i]`                      | M=3   |

**Total = 6 + N + M.** No Region A field is ever folded into another.

---

## Six layouts (from `agent/prompt.py:25 visual_planner()`)

| Layout         | Shape                                                      | Typical use                                |
|----------------|------------------------------------------------------------|--------------------------------------------|
| `title_card`   | Big centered title + subtitle, empty canvas                | Cover, theme, high-impact intro            |
| `hero_image`   | Text left 55%, generated image right 45%                   | High-impact content slides                 |
| `icon_grid`    | Title + bullets where each bullet has a FA icon prefix     | why_aziro, differentiators, capabilities   |
| `two_column`   | Title + two equal columns side by side                     | use_case (problem ↔ solution)              |
| `bullets_only` | Title + clean bullet list, no visuals                      | agenda, data-heavy, dense content          |
| `cta`          | Centered next-steps with emphasis                          | Closing slide                              |

**Layout selection is the visual_planner LLM's job.** Renderer is a pure dispatch via `LAYOUT_REGISTRY[blueprint.layout](prs, content, blueprint, design)`.

---

## Image budget — hard numeric counter

`image_budget = floor(total_logical_slides * 0.4)`. For 20 slides, budget = **8**.

- Computed deterministically in `visual_planner` and passed into the prompt as an integer.
- Planner decides `image_source=generated` vs `none` per slide (just a flag, no prompts).
- Post-validation asserts `count(generated) ≤ image_budget` AND `== DeckBlueprint.total_images`.
- On violation: retry once with tighter prompt. Second failure raises.
- FLUX prompts are written later by `image_generator`'s dedicated LLM call (separate system prompt).

---

## Module layout

```
agent/
├── schema.py                        Content + blueprint pydantic models (EXTEND, don't replace)
├── prompt.py                        LLM system prompts (EXISTING, reused verbatim)
├── ppt_agent.py                     LangGraph State TypedDict + compiled graph
├── reserach_agent.py                EXISTING upstream (typo is intentional)
├── tools.py                         EXISTING Tavily wrappers
├── DESIGN.md                        Human-readable workflow doc (user-facing)
│
├── nodes/
│   ├── visual_planner.py            Claude → DeckBlueprint
│   ├── image_generator.py           parallel FLUX calls
│   └── ppt_renderer.py              dispatch layouts → write .pptx
│
├── scripts/
│   ├── content/expand.py            deterministic JSON → list[LogicalSlide]
│   ├── layouts/{title_card,hero_image,icon_grid,two_column,bullets_only,cta}.py
│   ├── layouts/__init__.py          LAYOUT_REGISTRY dispatch table
│   ├── theme/
│   │   ├── __init__.py              get_design(name) entry point
│   │   ├── base_design.py           Design dataclass (colors, fonts, logo, footer)
│   │   └── design/
│   │       ├── __init__.py          DESIGN_REGISTRY
│   │       ├── corporate_blue.py    default Aziro palette
│   │       └── warm_earth.py        alternate
│   └── render/
│       ├── layout_helpers.py        EMU math, text-frame builders
│       ├── icon_helpers.py          FA SVG → PNG via cairosvg (cached)
│       └── image_helpers.py         fit/crop generated images
│
├── assets/
│   ├── icons/                       FA 6 Free solid SVGs
│   ├── logos/aziro-logo.png         brand logo (PNG — NOT AVIF, python-pptx rejects AVIF)
│   └── templates/                   reserved, empty for now
│
├── modal/flux_client.py             EXISTING — wrap with parallel helper
└── output/                          generated .pptx files land here
```

---

## Schema additions (in `agent/schema.py`, append after `SalesPPTEnvelope`)

4 enums, 3 BaseModels. **Do not replace existing content models.**

- `LayoutType(str, Enum)`: title_card, hero_image, icon_grid, two_column, bullets_only, cta
- `ImageSource(str, Enum)`: generated, none
- `DensityVerdict(str, Enum)`: ok, simplify
- `ContentSource(str, Enum)`: deck_title, deck_theme, deck_executive_summary, deck_why_aziro, deck_differentiators, deck_agenda, main_slide, use_case
- `LogicalSlide`: position (ge=1), content_source, content_index (optional, ge=0)
- `SlideBlueprint`: position, content_source, content_index, layout, image_source, image_prompt (None at plan time, filled by image_generator), icons, density_verdict, simplified_bullets (max_length=4), generated_image_path
- `DeckBlueprint`: total_images (ge=0), slide_blueprints (min_length=1), design_name (default="corporate_blue")

---

## Build order (incremental — one file at a time)

1. `agent/schema.py` — add enums + blueprint models ← **CURRENT TASK**
2. `agent/scripts/content/expand.py` — implement deterministic expansion
3. `agent/scripts/theme/base_design.py` + `corporate_blue.py` + `theme/__init__.py`
4. `agent/scripts/render/layout_helpers.py` — EMU math, text helpers
5. `agent/scripts/layouts/title_card.py` — simplest layout first
6. Minimal `agent/nodes/ppt_renderer.py` wired to title_card
7. **Vertical slice test**: hand-authored blueprint → `.pptx`, open in Keynote
8. Remaining layouts: `bullets_only`, `icon_grid`, `two_column`, `hero_image`, `cta`
9. `agent/nodes/visual_planner.py` — LLM call with structured output
10. `agent/nodes/image_generator.py` — parallel FLUX
11. `agent/ppt_agent.py` — wire the graph, State TypedDict

**Do not skip ahead.** The vertical slice (step 7) is what proves the architecture works.

---

## User preferences & gotchas

- **Global rule from `/Users/aayushmaanhooda/CLAUDE.md`**: always use Context7 MCP for library docs (pydantic, python-pptx, langgraph). Do NOT rely on training data for library syntax.
- **Typo**: `reserach_agent.py` (not `research_agent.py`) — do not "fix" it.
- **Design system vocabulary**: user says "design" (the color scheme), not "theme". Folder is `theme/design/` — `theme` is the engine, `design` is the preset data.
- **No AVIF logos** — python-pptx only supports PNG/JPG. User already converted to PNG.
- **Incremental, not big-bang**: user wants one file built, reviewed, then next. Don't scaffold + implement everything at once.
- **Plain `Presentation()` per render** — no master `.pptx` template. Branding comes from injected `Design` dataclass.
- **Icons are pre-committed FA 6 Free solid SVGs**, rasterised at render time via cairosvg (offline, deterministic).

---

## Verification checkpoints

1. `expand(sample_json)` returns exactly 20 `LogicalSlide`s in the right order.
2. Each layout renders stand-alone with a hand-authored blueprint.
3. Design swap (corporate_blue ↔ warm_earth) changes colors, not positioning.
4. Full end-to-end: all 20 slides in output deck, every JSON field visible.
5. Planner output: `total_images ≤ 8` for the sample.

---

## Pointers to read when resuming

- `agent/DESIGN.md` — full human-readable workflow doc
- `agent/prompt.py:25` — `visual_planner()` system prompt (6 layouts + image budget rules)
- `agent/schema.py` — current content models
- `agent/output/sales_ppt_output.json` — sample input
- `/Users/aayushmaanhooda/.claude/plans/swirling-nibbling-umbrella.md` — the approved plan
