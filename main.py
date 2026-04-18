import re
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from agent.ppt_agent import run
from agent.schema import SalesPPTEnvelope

app = FastAPI(title="PPT Agent API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

_OUTPUT_DIR = Path(__file__).resolve().parent / "agent" / "output"


class GenerateRequest(BaseModel):
    sales_ppt: dict = Field(..., description="Raw sales_ppt JSON payload from the research agent.")
    design_name: str = Field(default="corporate_blue", description="Design preset name.")


class GenerateResponse(BaseModel):
    output_path: str
    filename: str
    message: str


class SlidePreview(BaseModel):
    position: int
    title: str
    texts: list[str]
    has_image: bool


@app.get("/")
def root():
    return {"message": "PPT Agent API — POST /generate with your sales_ppt JSON."}


@app.post("/generate", response_model=GenerateResponse)
def generate(request: GenerateRequest):
    """Generate a .pptx deck from research agent JSON."""
    envelope = SalesPPTEnvelope.model_validate({"sales_ppt": request.sales_ppt})
    output_path = run(envelope.sales_ppt, design_name=request.design_name)
    filename = Path(output_path).name
    return GenerateResponse(
        output_path=output_path,
        filename=filename,
        message="Deck generated successfully.",
    )


@app.get("/download/{filename}")
def download(filename: str):
    """Download a generated .pptx file."""
    safe = re.sub(r"[^\w\s\-.]", "", filename)
    path = _OUTPUT_DIR / safe
    if not path.exists():
        raise HTTPException(404, f"File not found: {safe}")
    return FileResponse(
        str(path),
        media_type="application/vnd.openxmlformats-officedocument.presentationml.presentation",
        filename=safe,
    )


@app.get("/preview/{filename}", response_model=list[SlidePreview])
def preview(filename: str):
    """Extract slide content from a generated .pptx for browser preview."""
    from pptx import Presentation

    safe = re.sub(r"[^\w\s\-.]", "", filename)
    path = _OUTPUT_DIR / safe
    if not path.exists():
        raise HTTPException(404, f"File not found: {safe}")

    prs = Presentation(str(path))
    slides = []
    for i, slide in enumerate(prs.slides, 1):
        title = ""
        texts = []
        has_image = False
        for shape in slide.shapes:
            if shape.has_text_frame:
                for para in shape.text_frame.paragraphs:
                    text = para.text.strip()
                    if not text:
                        continue
                    if not title:
                        title = text
                    else:
                        texts.append(text)
            if shape.shape_type == 13:  # Picture
                has_image = True
        slides.append(SlidePreview(
            position=i,
            title=title or f"Slide {i}",
            texts=texts,
            has_image=has_image,
        ))
    return slides


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="localhost", port=8000)
