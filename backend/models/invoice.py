from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator, model_validator

InvoiceKind = Literal["service", "voucher", "rectificative"]
InvoiceStatus = Literal["issued", "rectified"]

MAX_AMOUNT_CENTS = 10_000_000


def _strip(v: Optional[str]) -> Optional[str]:
    return v.strip() if isinstance(v, str) else v


class Invoice(BaseModel):
    id: str
    invoice_number: str
    kind: InvoiceKind
    rectification_type: Optional[Literal["substitution", "cancellation"]] = None
    status: InvoiceStatus
    issue_date: str
    owner_id: Optional[str] = None
    booking_id: Optional[str] = None
    voucher_id: Optional[str] = None
    rectifies_invoice_id: Optional[str] = None
    rectifies_invoice_number: Optional[str] = None
    rectification_reason: Optional[str] = None
    recipient_name: str
    recipient_tax_id: str
    recipient_address: str
    recipient_email: str
    concept: str
    detail: Optional[str] = None
    base_cents: int
    vat_rate: float
    vat_cents: int
    total_cents: int
    currency: str


class InvoicePage(BaseModel):
    items: list[Invoice]
    total: int


class PendingInvoice(BaseModel):
    """Something that should have an invoice and doesn't (yet)."""
    kind: Literal["service", "voucher"]
    booking_id: Optional[str] = None
    voucher_id: Optional[str] = None
    owner_id: Optional[str] = None
    owner_name: Optional[str] = None
    description: str
    date: str
    total_cents: int
    currency: str = "EUR"


class InvoiceIssue(BaseModel):
    booking_id: Optional[str] = None
    voucher_id: Optional[str] = None

    @model_validator(mode="after")
    def exactly_one(self) -> "InvoiceIssue":
        if bool(self.booking_id) == bool(self.voucher_id):
            raise ValueError("give either booking_id or voucher_id")
        return self


class InvoiceRectify(BaseModel):
    """Substitution: only the fields given change; the rest are kept."""
    reason: str = Field(min_length=3, max_length=500)
    recipient_name: Optional[str] = Field(default=None, max_length=200)
    recipient_tax_id: Optional[str] = Field(default=None, max_length=30)
    recipient_address: Optional[str] = Field(default=None, max_length=300)
    recipient_email: Optional[str] = Field(default=None, max_length=200)
    concept: Optional[str] = Field(default=None, max_length=200)
    detail: Optional[str] = Field(default=None, max_length=500)
    total_cents: Optional[int] = Field(default=None, ge=0, le=MAX_AMOUNT_CENTS)

    _strip_all = field_validator(
        "reason", "recipient_name", "recipient_tax_id", "recipient_address",
        "recipient_email", "concept", "detail", mode="before",
    )(_strip)


class InvoiceCancel(BaseModel):
    reason: str = Field(min_length=3, max_length=500)

    _strip_reason = field_validator("reason", mode="before")(_strip)


class BillingSettings(BaseModel):
    issuer_name: str = Field(min_length=1, max_length=200)
    issuer_tax_id: str = Field(min_length=1, max_length=30)
    issuer_address: str = Field(default="", max_length=300)
    issuer_postal_code: str = Field(default="", max_length=10)
    issuer_city: str = Field(default="", max_length=100)
    issuer_province: str = Field(default="", max_length=100)
    issuer_phone: str = Field(default="", max_length=30)
    issuer_email: str = Field(default="", max_length=200)
    vat_rate: float = Field(ge=0, lt=100)
    invoice_series: str = Field(pattern=r"^[A-Z0-9]{1,5}$")
    rectificative_series: str = Field(pattern=r"^[A-Z0-9]{1,5}$")

    _strip_all = field_validator(
        "issuer_name", "issuer_tax_id", "issuer_address", "issuer_postal_code", "issuer_city",
        "issuer_province", "issuer_phone", "issuer_email", "invoice_series", "rectificative_series",
        mode="before",
    )(_strip)

    @model_validator(mode="after")
    def series_differ(self) -> "BillingSettings":
        if self.invoice_series == self.rectificative_series:
            raise ValueError("invoice and rectificative series must be different")
        return self


class BillingProfile(BaseModel):
    owner_id: str
    legal_name: str = Field(min_length=1, max_length=200)
    tax_id: str = Field(default="", max_length=30)
    address: str = Field(default="", max_length=300)
    postal_code: str = Field(default="", max_length=10)
    city: str = Field(default="", max_length=100)
    province: str = Field(default="", max_length=100)
    country: str = Field(default="España", max_length=100)
    email: str = Field(default="", max_length=200)
    # False when nothing was saved yet and the values are suggestions from the profile.
    saved: bool = True


class BillingProfileUpdate(BaseModel):
    legal_name: str = Field(min_length=1, max_length=200)
    tax_id: str = Field(default="", max_length=30)
    address: str = Field(default="", max_length=300)
    postal_code: str = Field(default="", max_length=10)
    city: str = Field(default="", max_length=100)
    province: str = Field(default="", max_length=100)
    country: str = Field(default="España", max_length=100)
    email: str = Field(default="", max_length=200)

    _strip_all = field_validator(
        "legal_name", "tax_id", "address", "postal_code", "city", "province", "country", "email",
        mode="before",
    )(_strip)
