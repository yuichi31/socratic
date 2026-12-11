"""Run the server:  uv run python -m backend.api   (add --expensive for the models in .env)"""

import argparse
import logging

import uvicorn

from backend.api.app import create_app
from backend.config import get_settings
from backend.model_profile import add_profile_flags, apply_profile, describe_models, profile_from_args

log = logging.getLogger(__name__)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Run the AI Socratic voice tutor server.")
    add_profile_flags(parser)
    return parser


def resolve_profile(argv: list[str] | None = None) -> str:
    """Parse the launch flags and set MODEL_PROFILE, before any settings are read."""
    profile = profile_from_args(build_parser().parse_args(argv))
    apply_profile(profile)
    return profile


def main(argv: list[str] | None = None) -> None:
    resolve_profile(argv)
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
    settings = get_settings()
    log.info(describe_models(settings))
    uvicorn.run(create_app(settings=settings), host=settings.host, port=settings.port)


if __name__ == "__main__":
    main()
