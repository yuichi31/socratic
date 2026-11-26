"""PPTX -> PDF through headless LibreOffice."""

from __future__ import annotations

import os
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Optional

_WINDOWS_CANDIDATES = (
    r"C:\Program Files\LibreOffice\program\soffice.exe",
    r"C:\Program Files (x86)\LibreOffice\program\soffice.exe",
)
_MAC_CANDIDATE = "/Applications/LibreOffice.app/Contents/MacOS/soffice"


class LibreOfficeNotFound(RuntimeError):
    def __init__(self) -> None:
        super().__init__(
            "LibreOffice (soffice) was not found, so .pptx files can't be converted. "
            "Install it from https://www.libreoffice.org/download/ "
            "(Windows: winget install TheDocumentFoundation.LibreOffice; "
            "macOS: brew install --cask libreoffice; Debian/Ubuntu: apt install libreoffice-impress), "
            "or set SOFFICE_PATH to the soffice executable. Uploading a PDF works without it."
        )


class ConversionError(RuntimeError):
    pass


def find_soffice() -> Optional[str]:
    explicit = os.environ.get("SOFFICE_PATH")
    if explicit and Path(explicit).is_file():
        return explicit
    for name in ("soffice", "libreoffice"):
        found = shutil.which(name)
        if found:
            return found
    for candidate in (*_WINDOWS_CANDIDATES, _MAC_CANDIDATE):
        if Path(candidate).is_file():
            return candidate
    return None


def convert_pptx_to_pdf(
    pptx_path: str | Path, out_dir: str | Path | None = None, *, timeout: float = 180.0
) -> Path:
    """Convert ``pptx_path`` to PDF and return the PDF's path."""
    source = Path(pptx_path).resolve()
    if not source.is_file():
        raise FileNotFoundError(source)
    soffice = find_soffice()
    if soffice is None:
        raise LibreOfficeNotFound()
    target_dir = Path(out_dir) if out_dir else Path(tempfile.mkdtemp(prefix="pptx2pdf_"))
    target_dir.mkdir(parents=True, exist_ok=True)
    # A private profile dir lets conversions run while the user has LibreOffice open.
    with tempfile.TemporaryDirectory(prefix="soffice_profile_") as profile:
        cmd = [
            soffice,
            f"-env:UserInstallation={Path(profile).as_uri()}",
            "--headless",
            "--convert-to",
            "pdf",
            "--outdir",
            str(target_dir),
            str(source),
        ]
        try:
            proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
        except subprocess.TimeoutExpired as exc:
            raise ConversionError(f"LibreOffice timed out after {timeout}s on {source.name}") from exc
    pdf = target_dir / f"{source.stem}.pdf"
    if proc.returncode != 0 or not pdf.is_file():
        raise ConversionError(
            f"LibreOffice failed on {source.name} (exit {proc.returncode}): {proc.stderr.strip()[:500]}"
        )
    return pdf
