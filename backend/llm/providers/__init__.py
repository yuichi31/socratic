"""Provider adapters. Only modules in this package may import a vendor SDK.

GeminiProvider is imported lazily (see backend.llm.router) so offline code
paths never load google-genai.
"""

from backend.llm.providers.base import BaseLLMProvider, ProviderError
from backend.llm.providers.mock import MockProvider, RecordedRequest

__all__ = ["BaseLLMProvider", "MockProvider", "ProviderError", "RecordedRequest"]
