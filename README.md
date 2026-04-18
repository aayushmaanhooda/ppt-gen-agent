# PPT Agent

Turns an RFP into a branded `.pptx` sales deck.

The pipeline runs in two halves:

1. **Research (upstream)** — `agent/reserach_agent.py` reads an RFP and produces structured content JSON matching `SalesPPTOutput` in `agent/schema.py`. Uses Tavily for search and Claude for drafting.
2. **Deck generation (downstream)** — a LangGraph workflow expands that JSON into logical slides, plans layouts with Claude, generates images with FLUX (on Modal), and renders a branded `.pptx` via `python-pptx`.

## Architecture

```
content JSON
    │
    ▼
[visual_planner]   Claude → DeckBlueprint (layout + image yes/no per slide)
    │
    ├── total_images > 0 ? ── yes ──► [image_generator]   Claude writes FLUX prompts, parallel FLUX calls
    │                                       │
    └──────────── no ─────────────────► [ppt_renderer]    dispatch layouts → .pptx
                                            │
                                            ▼
                                         deck.pptx
```

Six layouts: `title_card`, `hero_image`, `icon_grid`, `two_column`, `bullets_only`, `cta`. Design presets (colors, fonts, logo, footer) live under `agent/scripts/theme/design/`.

## Layout

```
agent/
├── schema.py              pydantic content + blueprint models
├── prompt.py              LLM system prompts
├── ppt_agent.py           LangGraph State + compiled graph
├── reserach_agent.py      upstream RFP → JSON
├── nodes/                 visual_planner, image_generator, ppt_renderer
├── scripts/
│   ├── content/expand.py  JSON → list[LogicalSlide]
│   ├── layouts/           one file per layout + LAYOUT_REGISTRY
│   ├── theme/             Design dataclass + presets
│   └── render/            EMU math, icon/image helpers
├── modal/flux_client.py   FLUX image generation
└── output/                generated decks land here
main.py                    FastAPI server (/generate, /download, /preview)
frontend/                  React + Vite UI
```

## Requirements

- Python >= 3.13 (managed via `uv`)
- Node 20+ for the frontend
- Env vars: `ANTHROPIC_API_KEY`, `TAVILY_API_KEY`, Modal credentials for FLUX

## Setup

```bash
uv sync
cp .env.example .env   # fill in keys
```

Frontend:

```bash
cd frontend
npm install
```

## Run

Backend API:

```bash
uv run python main.py
# → http://localhost:8000
```

Frontend dev server:

```bash
cd frontend
npm run dev
```

Direct pipeline run (uses `agent/output/sales_ppt_output.json` as input):

```bash
uv run python -m agent.ppt_agent
```

## API

- `POST /generate` — body `{ sales_ppt: {...}, design_name: "corporate_blue" }` → returns output path
- `GET /download/{filename}` — download a generated `.pptx`
- `GET /preview/{filename}` — JSON slide preview for the browser

## Notes

- `reserach_agent.py` filename typo is intentional — do not rename.
- Logos must be PNG or JPG; `python-pptx` does not accept AVIF.
- Icons are FA 6 Free solid SVGs rasterised via `cairosvg` at render time.
