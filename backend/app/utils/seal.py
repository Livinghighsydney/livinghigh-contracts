"""Digitally seal a finished PDF with the "Living High Contracts" certificate (pyHanko, MIT).

After sealing, any change to the file shows the signature as invalid in PDF readers.
The certificate comes from SEAL_P12_BASE64 / SEAL_P12_PASSWORD (generate_seal_cert.py).
"""
import base64
import io
import logging

from pyhanko.pdf_utils.incremental_writer import IncrementalPdfFileWriter
from pyhanko.sign import signers

from app.config import settings

logger = logging.getLogger(__name__)
_signer = None


def is_configured() -> bool:
    return bool(settings.seal_p12_base64 and settings.seal_p12_password)


def _get_signer():
    global _signer
    if _signer is None:
        _signer = signers.SimpleSigner.load_pkcs12_data(
            base64.b64decode(settings.seal_p12_base64), other_certs=[],
            passphrase=settings.seal_p12_password.encode(),
        )
        if _signer is None:
            raise RuntimeError("The seal certificate could not be loaded — check SEAL_P12_BASE64 / SEAL_P12_PASSWORD.")
    return _signer


async def seal(pdf_bytes: bytes, reference: str) -> bytes:
    if not is_configured():
        logger.warning("No seal certificate configured — signed PDF is NOT sealed")
        return pdf_bytes
    writer = IncrementalPdfFileWriter(io.BytesIO(pdf_bytes), strict=False)
    meta = signers.PdfSignatureMetadata(
        field_name="LivingHighSeal",
        md_algorithm="sha256",
        reason=f"Signed by all parties – {reference}",
        location="Sydney, Australia",
        name="Living High Contracts",
    )
    out = await signers.async_sign_pdf(writer, meta, signer=_get_signer())
    return out.getvalue()
