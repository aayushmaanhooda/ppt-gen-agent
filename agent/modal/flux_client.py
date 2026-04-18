from __future__ import annotations

import argparse
from pathlib import Path

import modal


APP_NAME = "pptx-image-pipeline"
CLASS_NAME = "FluxModel"
DEFAULT_OUTPUT_DIR = Path(__file__).resolve().parent.parent / "output"


def generate_image(
    prompt: str,
    width: int = 1024,
    height: int = 768,
    steps: int = 20,
    seed: int = 42,
) -> bytes:
    flux_model = modal.Cls.from_name(APP_NAME, CLASS_NAME)
    return flux_model().generate.remote(
        prompt=prompt,
        width=width,
        height=height,
        steps=steps,
        seed=seed,
    )


def save_image(
    prompt: str,
    output_path: Path,
    width: int = 1024,
    height: int = 768,
    steps: int = 20,
    seed: int = 42,
) -> Path:
    image_bytes = generate_image(
        prompt=prompt,
        width=width,
        height=height,
        steps=steps,
        seed=seed,
    )
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_bytes(image_bytes)
    return output_path


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Generate a FLUX image via Modal.")
    parser.add_argument("prompt", help="Prompt to send to the deployed FLUX model.")
    parser.add_argument(
        "--output",
        type=Path,
        default=DEFAULT_OUTPUT_DIR / "flux_test.png",
        help="PNG file path to write.",
    )
    parser.add_argument("--width", type=int, default=1024, help="Image width in pixels.")
    parser.add_argument("--height", type=int, default=768, help="Image height in pixels.")
    parser.add_argument("--steps", type=int, default=20, help="Inference steps.")
    parser.add_argument("--seed", type=int, default=42, help="Random seed.")
    return parser


def main() -> None:
    args = build_parser().parse_args()
    output_path = save_image(
        prompt=args.prompt,
        output_path=args.output,
        width=args.width,
        height=args.height,
        steps=args.steps,
        seed=args.seed,
    )
    print(f"Saved image to {output_path}")


if __name__ == "__main__":
    main()


# python3 flux_client.py "clean SaaS hero illustration with charts and geometric shapes" --output ../output/saas_test.png --width 1280 --height 720