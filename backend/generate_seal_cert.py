"""Create the seal certificate that digitally seals every signed PDF ("Living High Contracts").

    python generate_seal_cert.py            # adds SEAL_P12_BASE64 + SEAL_P12_PASSWORD to ../.env
    python generate_seal_cert.py --print    # print the two lines instead (for Railway) — careful, secret

Self-made certificate: PDF readers show the seal and flag any change after signing; they show the
signer as "not trusted" unless a paid trusted certificate is used later (same env vars, swap the file).
Never commit the values. Running it again does nothing if .env already has a seal.
"""
import base64
import secrets
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.hazmat.primitives.serialization import pkcs12
from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID

ENV = Path(__file__).resolve().parent.parent / ".env"


def make() -> tuple[str, str]:
    key = rsa.generate_private_key(public_exponent=65537, key_size=3072)
    name = x509.Name([
        x509.NameAttribute(NameOID.COMMON_NAME, "Living High Contracts"),
        x509.NameAttribute(NameOID.ORGANIZATION_NAME, "Living High"),
        x509.NameAttribute(NameOID.LOCALITY_NAME, "Sydney"),
        x509.NameAttribute(NameOID.STATE_OR_PROVINCE_NAME, "NSW"),
        x509.NameAttribute(NameOID.COUNTRY_NAME, "AU"),
    ])
    now = datetime.now(timezone.utc)
    cert = (
        x509.CertificateBuilder()
        .subject_name(name).issuer_name(name)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(minutes=5))
        .not_valid_after(now + timedelta(days=365 * 10))
        .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
        .add_extension(x509.KeyUsage(
            digital_signature=True, content_commitment=True, key_encipherment=False, data_encipherment=False,
            key_agreement=False, key_cert_sign=False, crl_sign=False, encipher_only=False, decipher_only=False,
        ), critical=True)
        .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.EMAIL_PROTECTION]), critical=False)
        .sign(key, hashes.SHA256())
    )
    password = secrets.token_urlsafe(24)
    p12 = pkcs12.serialize_key_and_certificates(
        b"living-high-seal", key, cert, None, serialization.BestAvailableEncryption(password.encode()),
    )
    return base64.b64encode(p12).decode(), password


def main() -> None:
    b64, password = make()
    lines = f"SEAL_P12_BASE64={b64}\nSEAL_P12_PASSWORD={password}\n"
    if "--print" in sys.argv:
        print(lines)
        return
    text = ENV.read_text(encoding="utf-8") if ENV.exists() else ""
    if "SEAL_P12_BASE64=" in text and "SEAL_P12_BASE64=\n" not in text:
        print("A seal certificate is already in .env — nothing changed.")
        return
    with ENV.open("a", encoding="utf-8") as f:
        f.write(("" if text.endswith("\n") or not text else "\n") + "# Seal certificate for signed PDFs (generate_seal_cert.py) — never commit\n" + lines)
    print("Seal certificate added to .env (values not shown).")


if __name__ == "__main__":
    main()
