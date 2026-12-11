"""Launch-time model profile: the flags every entry point shares, and the one startup line.

The server, the live check, the deck suite and the live evals all take the same
``--expensive`` / ``--cheap`` flags through here. Each sets ``MODEL_PROFILE``
before ``get_settings()`` runs (settings are cached). The flags never read or
write .env, and the flag wins over anything in .env.
Which of the three profiles is in force (free, cheap, expensive) is decided by
``backend.config.Settings.profile``; this module only names it.
"""

from __future__ import annotations

import argparse
import os

from backend.config import Settings

PROFILE_ENV = "MODEL_PROFILE"


def add_profile_flags(parser: argparse.ArgumentParser) -> None:
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--expensive", action="store_true",
                       help="use the models configured in .env and the paid key (costs real money)")
    group.add_argument("--cheap", action="store_true",
                       help="cheapest Gemini model for every text role (the default; free-tier key if set)")


def profile_from_args(args: argparse.Namespace) -> str:
    return "expensive" if args.expensive else "cheap"


def apply_profile(profile: str) -> None:
    """Must run before get_settings(): the flag overrides MODEL_PROFILE in .env."""
    os.environ[PROFILE_ENV] = profile


def describe_models(settings: Settings) -> str:
    """The one line that says which mode is running and which models it uses."""
    if settings.profile == "expensive":
        listed = ", ".join(f"{role}={model}" for role, model in settings.expensive_models.items())
        return f"Models: expensive ({listed})"
    listed = ", ".join(f"{role}={settings.model_for(role)}" for role in settings.expensive_models)
    if settings.profile == "free":
        return (f"Models: free tier (free-tier key on every call, deck_parallel={settings.deck_parallel}, "
                f"model_max_retries={settings.model_max_retries}; {listed})")
    return (f"Models: cheap ({settings.cheap_model} for every role, GEMINI_API_KEY, no free-tier key set; "
            f"{listed})")
